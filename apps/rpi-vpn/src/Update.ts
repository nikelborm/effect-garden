import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Schema from 'effect/Schema'

import type { UserConfig } from './Config.ts'
import { StateDir } from './Config.ts'
import { RpiVpnError, toRpiVpnError } from './Errors.ts'
import { runCaptureOrEcho, sha256 } from './Process.ts'
import { renderSingBoxConfig, SingBoxConfig } from './SingBox.ts'
import { parseSubscription, type SubscriptionOutbound } from './Subscription.ts'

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
  Effect.tryPromise({
    try: (): Promise<string> => {
      const init: RequestInit & { readonly proxy?: string } = {
        headers: { 'User-Agent': userAgent },
        ...(useProxy ? { proxy: `http://127.0.0.1:${mixedPort}` } : {}),
      }
      // Raw fetch stays: Bun's per-request `proxy` option (through the
      // local mixed inbound while the kill-switch is up) has no
      // per-request equivalent in HttpClient's layer-wide options.
      // @effect-diagnostics-next-line globalFetchInEffect:off
      return fetch(url, init).then(response => {
        if (!response.ok)
          throw new RpiVpnError({
            message: `subscription fetch HTTP ${response.status}`,
          })
        return response.text()
      })
    },
    catch: cause => toRpiVpnError(cause),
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
  const url = (yield* fs.readFileString(urlFile).pipe(
    Effect.mapError(
      cause =>
        new RpiVpnError({
          message: `no subscription URL at ${urlFile} (create it with: printf '%s' 'URL' | sudo tee ${urlFile} >/dev/null && sudo chmod 600 ${urlFile})`,
          cause,
        }),
    ),
  )).trim()
  if (url === '')
    return yield* new RpiVpnError({
      message: `subscription URL file ${urlFile} is empty`,
    })
  const viaProxy = yield* fs.exists(`${stateDir}/killswitch.active`)
  const raw = yield* fetchOnce(
    url,
    viaProxy,
    config.mixedPort,
    config.subscriptionUserAgent,
  ).pipe(
    Effect.catch(cause =>
      viaProxy || !allowDirect
        ? Effect.fail(
            new RpiVpnError({
              message: `subscription fetch failed (through local proxy): ${cause.message}`,
            }),
          )
        : Effect.logWarning(
            `proxy fetch failed (${cause.message}), retrying direct`,
          ).pipe(
            Effect.andThen(
              fetchOnce(
                url,
                false,
                config.mixedPort,
                config.subscriptionUserAgent,
              ),
            ),
          ),
    ),
  )
  return raw
})

export const renderFromRaw = Effect.fn(function* (
  config: UserConfig,
  raw: string,
) {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const outbounds: Array<SubscriptionOutbound> = yield* Effect.try({
    try: () => parseSubscription(raw),
    catch: cause => toRpiVpnError(cause),
  })
  const rendered = yield* Effect.try({
    try: () => renderSingBoxConfig(config, outbounds, `${stateDir}/cache.db`),
    catch: cause => toRpiVpnError(cause),
  })
  const encodedConfig = yield* Schema.encodeEffect(
    Schema.fromJsonString(SingBoxConfig, { space: 2 }),
  )(rendered.config).pipe(Effect.mapError(cause => toRpiVpnError(cause)))
  const text = `${encodedConfig}\n`
  const hash = sha256(text)
  const hashFile = `${stateDir}/desired.hash`
  const previous = yield* fs
    .readFileString(hashFile)
    .pipe(Effect.orElseSucceed(() => ''))
  const changed = previous.trim() !== hash
  if (changed) {
    yield* writeSecretFile('sing-box.json', text)
    yield* fs.writeFileString(hashFile, `${hash}\n`)
  }
  const now = yield* DateTime.now
  const encodedLastUpdate = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown, { space: 2 }),
  )({
    at: DateTime.formatIso(now),
    hash,
    selected: config.selectedProfile,
    profiles: rendered.profileNames,
  }).pipe(Effect.mapError(cause => toRpiVpnError(cause)))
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
  return yield* fs.readFileString(file).pipe(
    Effect.mapError(
      cause =>
        new RpiVpnError({
          message: `no cached subscription at ${file} — run \`update\` first`,
          cause,
        }),
    ),
  )
})

const DesiredOutboundsFile = Schema.Struct({
  outbounds: Schema.Struct({
    server: Schema.optionalKey(Schema.String),
  }).pipe(Schema.Array, Schema.optionalKey),
})

export const desiredOutbounds = Effect.gen(function* () {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const file = `${stateDir}/sing-box.json`
  const text = yield* fs.readFileString(file)
  const parsed = yield* Schema.decodeEffect(
    Schema.fromJsonString(DesiredOutboundsFile),
  )(text)
  const servers = (parsed.outbounds ?? []).flatMap(outbound =>
    outbound.server !== undefined ? [outbound.server] : [],
  )
  // Minimal outbound views, enough for kill-switch endpoint extraction.
  return servers.map(server => ({ server }))
}).pipe(Effect.orElseSucceed((): Array<{ readonly server: string }> => []))
