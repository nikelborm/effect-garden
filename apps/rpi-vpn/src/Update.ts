import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Schema from 'effect/Schema'

import type { UserConfig } from './Config.ts'
import { StateDir } from './Config.ts'
import { sha256Hex } from './Hash.ts'
import { runCaptureOrEcho } from './Process.ts'
import { renderSingBoxConfig, SingBoxConfig } from './SingBox.ts'
import { parseSubscription, type SubscriptionOutbound } from './Subscription.ts'

export class UpdateError extends Schema.TaggedError<
  UpdateError,
  { readonly brand: unique symbol }
>()('UpdateError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    UpdateError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    UpdateError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

const SingBoxConfigFromJsonString = Schema.fromJsonString(SingBoxConfig, {
  space: 2,
})
const encodeSingBoxConfigToJsonString = Schema.encodeEffect(
  SingBoxConfigFromJsonString,
)

const LastUpdate = Schema.Struct({
  at: Schema.String,
  hash: Schema.String,
  selected: Schema.String,
  profiles: Schema.Array(Schema.String),
})
const LastUpdateFromJsonString = Schema.fromJsonString(LastUpdate, {
  space: 2,
})
const encodeLastUpdateToJsonString = Schema.encodeEffect(
  LastUpdateFromJsonString,
)

const DesiredOutboundsFile = Schema.Struct({
  outbounds: Schema.Struct({
    server: Schema.optionalKey(Schema.String),
  }).pipe(Schema.Array, Schema.optionalKey),
})
const DesiredOutboundsFileFromJsonString =
  Schema.fromJsonString(DesiredOutboundsFile)
const decodeDesiredOutboundsFileFromJsonString = Schema.decodeEffect(
  DesiredOutboundsFileFromJsonString,
)

export interface UpdateResult {
  readonly changed: boolean
  readonly hash: string
  readonly profiles: ReadonlyArray<string>
  readonly selected: string
}

const writeSecretFile = Effect.fn(function* (name: string, content: string) {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(stateDir, { recursive: true })
  const file = `${stateDir}/${name}`
  yield* fs.writeFileString(file, content)
  // Rendered config and cached subscription contain credentials: owner-only.
  yield* runCaptureOrEcho('chmod', ['600', file])
  // The sing-box child runs as the `sing-box` user; hand it the config.
  yield* runCaptureOrEcho('chown', ['sing-box:sing-box', file])
  yield* runCaptureOrEcho('chmod', ['640', file])
})

const fetchOnce = (
  url: string,
  useProxy: boolean,
  mixedPort: number,
  userAgent: string,
) =>
  Effect.gen(function* () {
    const init: RequestInit & { readonly proxy?: string } = {
      headers: { 'User-Agent': userAgent },
      ...(useProxy ? { proxy: `http://127.0.0.1:${mixedPort}` } : {}),
    }
    // Raw fetch stays: Bun's per-request `proxy` option (through the
    // local mixed inbound while the kill-switch is up) has no
    // per-request equivalent in HttpClient's layer-wide options.
    const response = yield* Effect.tryPromise({
      // @effect-diagnostics-next-line globalFetchInEffect:off
      try: () => fetch(url, init),
      catch: UpdateError.fromUnknownCause,
    })
    if (!response.ok)
      return yield* UpdateError.make({
        message: `subscription fetch HTTP ${response.status}`,
      })
    return yield* Effect.tryPromise({
      try: () => response.text(),
      catch: UpdateError.fromUnknownCause,
    })
  })

// When the kill-switch is active, fetching direct would be dropped anyway
// (and must stay dropped), so updates go through sing-box's local mixed
// inbound. Before the first `up` (no kill-switch yet) a direct fetch is the
// bootstrap path.
export const fetchSubscription = Effect.fn(function* (
  config: UserConfig,
  allowDirect: boolean,
) {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const urlFile = `${stateDir}/subscription.url`
  const url = (yield* Effect.mapError(
    fs.readFileString(urlFile),
    UpdateError.passthroughCause(
      `no subscription URL at ${urlFile} (create it with: printf '%s' 'URL' | sudo tee ${urlFile} >/dev/null && sudo chmod 600 ${urlFile})`,
    ),
  )).trim()
  if (url === '')
    return yield* UpdateError.make({
      message: `subscription URL file ${urlFile} is empty`,
    })
  const viaProxy = yield* fs.exists(`${stateDir}/killswitch.active`)
  const firstFetch = fetchOnce(
    url,
    viaProxy,
    config.mixedPort,
    config.subscriptionUserAgent,
  )
  return yield* viaProxy || !allowDirect
    ? Effect.mapError(
        firstFetch,
        UpdateError.passthroughCause(
          'subscription fetch failed (through local proxy)',
        ),
      )
    : Effect.catch(firstFetch, cause =>
        Effect.andThen(
          Effect.logWarning(
            `proxy fetch failed (${cause.message}), retrying direct`,
          ),
          fetchOnce(url, false, config.mixedPort, config.subscriptionUserAgent),
        ),
      )
})

export const renderFromRaw = Effect.fn(function* (
  config: UserConfig,
  raw: string,
) {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const outbounds: Array<SubscriptionOutbound> = yield* Effect.fromResult(
    parseSubscription(raw),
  )
  const rendered = yield* renderSingBoxConfig(
    config,
    outbounds,
    `${stateDir}/cache.db`,
  )
  const encodedConfig = yield* Effect.mapError(
    encodeSingBoxConfigToJsonString(rendered.config),
    UpdateError.passthroughCause(
      'could not encode the rendered sing-box config to JSON',
    ),
  )
  const text = `${encodedConfig}\n`
  const hash = yield* sha256Hex(text)
  const hashFile = `${stateDir}/desired.hash`
  const previous = yield* Effect.orElseSucceed(
    fs.readFileString(hashFile),
    () => '',
  )
  const changed = previous.trim() !== hash
  if (changed) {
    yield* writeSecretFile('sing-box.json', text)
    yield* fs.writeFileString(hashFile, `${hash}\n`)
  }
  const now = yield* DateTime.now
  const encodedLastUpdate = yield* Effect.mapError(
    encodeLastUpdateToJsonString({
      at: DateTime.formatIso(now),
      hash,
      selected: config.selectedProfile,
      profiles: rendered.profileNames,
    }),
    UpdateError.passthroughCause(
      'could not encode the last-update record to JSON',
    ),
  )
  yield* fs.writeFileString(
    `${stateDir}/last-update.json`,
    `${encodedLastUpdate}\n`,
  )
  return {
    changed,
    hash,
    profiles: rendered.profileNames,
    selected: config.selectedProfile,
  } satisfies UpdateResult
})

export const updateSubscription = Effect.fn(function* (
  config: UserConfig,
  allowDirect: boolean,
) {
  const raw = yield* fetchSubscription(config, allowDirect)
  yield* writeSecretFile(
    'subscription.txt',
    raw.endsWith('\n') ? raw : `${raw}\n`,
  )
  return yield* renderFromRaw(config, raw)
})

export const readCachedRaw = Effect.gen(function* () {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const file = `${stateDir}/subscription.txt`
  return yield* Effect.mapError(
    fs.readFileString(file),
    UpdateError.passthroughCause(
      `no cached subscription at ${file} — run \`update\` first`,
    ),
  )
})

export const desiredOutbounds = Effect.gen(function* () {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const file = `${stateDir}/sing-box.json`
  const text = yield* fs.readFileString(file)
  const parsed = yield* decodeDesiredOutboundsFileFromJsonString(text)
  const servers = (parsed.outbounds ?? []).flatMap(outbound =>
    outbound.server !== undefined ? [outbound.server] : [],
  )
  // Minimal outbound views, enough for kill-switch endpoint extraction.
  return servers.map(server => ({ server }))
}).pipe(Effect.orElseSucceed((): Array<{ readonly server: string }> => []))
