import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { pipe } from 'effect/Function'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as HttpClient from 'effect/http/HttpClient'
import type * as HttpClientError from 'effect/http/HttpClientError'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

import type { UserConfig } from './Config.ts'
import { sha256Hex } from './Hash.ts'
import { Paths } from './Paths.ts'
import { runCaptureOrEcho } from './Process.ts'
import { renderSingBoxConfig, SingBoxConfig } from './SingBox.ts'
import {
  decodeSubscriptionDocument,
  SubscriptionError,
  type SubscriptionOutbound,
} from './Subscription.ts'

const method = fn`Update`

export class UpdateError extends TaggedMessageError<UpdateError>()(
  'UpdateError',
) {}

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

const { writeSecretFile } = method('writeSecretFile')(function* (
  secretFilePath: string,
  content: string,
) {
  const { singBoxUserName } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(secretFilePath), { recursive: true })
  // Rendered config and cached subscription contain credentials. `mode`
  // applies on creation only, so the file is never briefly world-readable.
  yield* fs.writeFileString(secretFilePath, content, { mode: 0o640 })
  // The sing-box child runs as the `sing-box` user; hand it the config.
  yield* runCaptureOrEcho`chown ${singBoxUserName}:${singBoxUserName} ${secretFilePath}`
})

// HttpClientError messages embed the full subscription URL, whose path
// carries the credential, and formatErrorChain prints whole cause chains —
// so drop the HttpClientError wrapper and keep only the underlying errors
// (Bun's fetch errors carry no URL), preserving the old messages.
const toUpdateError = (cause: HttpClientError.HttpClientError): UpdateError => {
  if (cause.reason._tag === 'StatusCodeError')
    return UpdateError.fromMessage`subscription fetch HTTP ${cause.reason.response.status}`
  if (cause.reason._tag === 'InvalidUrlError')
    return UpdateError.fromMessage`subscription fetch failed (InvalidUrl)`
  const underlying: unknown = cause.reason.cause
  return underlying instanceof Error
    ? UpdateError.fromUnknownCause(underlying)
    : UpdateError.fromMessage`subscription fetch failed (${cause.reason._tag})`
}

// TODO: check whether we need proxies at all? won't it succeed regardless of
// kill-switch presence since it uses tun mode??
const { fetchOnce } = method('fetchOnce')(function* (
  url: string,
  useProxy: boolean,
  mixedPort: number,
  userAgent: string,
) {
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  // Bun's per-request `proxy` option (through the local mixed inbound
  // while the kill-switch is up) rides along as a per-request
  // FetchHttpClient.RequestInit: FetchHttpClient reads it from the
  // fiber context and spreads it into the fetch init of this request.
  const init: RequestInit & { readonly proxy?: string } = useProxy
    ? { proxy: `http://127.0.0.1:${mixedPort}` }
    : {}
  const response = yield* pipe(
    client.get(url, { headers: { 'User-Agent': userAgent } }),
    Effect.provideService(FetchHttpClient.RequestInit, init),
    Effect.mapError(toUpdateError),
  )
  return yield* Effect.mapError(response.text, toUpdateError)
})

// When the kill-switch is active, fetching direct would be dropped anyway
// (and must stay dropped), so updates go through sing-box's local mixed
// inbound. Before the first `up` (no kill-switch yet) a direct fetch is the
// bootstrap path.
export const { fetchSubscription } = method('fetchSubscription')(function* (
  config: UserConfig,
  allowDirect: boolean,
) {
  const { subscriptionUrlFilePath, killSwitchActiveFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const subscriptionUrlFileContent = (yield* Effect.mapError(
    fs.readFileString(subscriptionUrlFilePath),
    UpdateError.passthroughCause`no subscription URL at ${subscriptionUrlFilePath} (create it with: printf '%s' 'URL' | sudo tee ${subscriptionUrlFilePath} >/dev/null && sudo chmod 600 ${subscriptionUrlFilePath})`,
  )).trim()
  if (subscriptionUrlFileContent === '')
    return yield* UpdateError.fromMessage`subscription URL file ${subscriptionUrlFilePath} is empty`
  const viaProxy = yield* fs.exists(killSwitchActiveFilePath)
  const firstFetch = fetchOnce(
    subscriptionUrlFileContent,
    viaProxy,
    config.mixedPort,
    config.subscriptionUserAgent,
  )
  return yield* viaProxy || !allowDirect
    ? Effect.mapError(
        firstFetch,
        UpdateError.passthroughCause`subscription fetch failed (through local proxy)`,
      )
    : Effect.catch(firstFetch, cause =>
        Effect.andThen(
          Effect.logWarning(
            `proxy fetch failed (${cause.message}), retrying direct`,
          ),
          fetchOnce(
            subscriptionUrlFileContent,
            false,
            config.mixedPort,
            config.subscriptionUserAgent,
          ),
        ),
      )
})

export const { renderFromRaw } = method('renderFromRaw')(function* (
  config: UserConfig,
  raw: string,
) {
  const {
    cacheDbFilePath,
    desiredHashFilePath,
    singBoxConfigFilePath,
    lastUpdateFilePath,
  } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const outbounds: ReadonlyArray<SubscriptionOutbound> = yield* Effect.mapError(
    decodeSubscriptionDocument(raw),
    SubscriptionError.passthroughCause`subscription is neither a valid link list nor base64 of one`,
  )
  const rendered = yield* renderSingBoxConfig(
    config,
    outbounds,
    cacheDbFilePath,
  )
  const encodedConfig = yield* Effect.mapError(
    encodeSingBoxConfigToJsonString(rendered.config),
    UpdateError.passthroughCause`could not encode the rendered sing-box config to JSON`,
  )
  const text = `${encodedConfig}\n`
  const hash = yield* sha256Hex(text)
  const desiredHashFileContent = yield* Effect.orElseSucceed(
    fs.readFileString(desiredHashFilePath),
    () => '',
  )
  const changed = desiredHashFileContent.trim() !== hash
  if (changed) {
    yield* writeSecretFile(singBoxConfigFilePath, text)
    yield* fs.writeFileString(desiredHashFilePath, `${hash}\n`)
  }
  const now = yield* DateTime.now
  const encodedLastUpdate = yield* Effect.mapError(
    encodeLastUpdateToJsonString({
      at: DateTime.formatIso(now),
      hash,
      selected: config.selectedProfile,
      profiles: rendered.profileNames,
    }),
    UpdateError.passthroughCause`could not encode the last-update record to JSON`,
  )
  yield* fs.writeFileString(lastUpdateFilePath, `${encodedLastUpdate}\n`)
  return {
    changed,
    hash,
    profiles: rendered.profileNames,
    selected: config.selectedProfile,
  } satisfies UpdateResult
})

export const { updateSubscription } = method('updateSubscription')(function* (
  config: UserConfig,
  allowDirect: boolean,
) {
  const { subscriptionTxtFilePath } = yield* Paths
  const raw = yield* fetchSubscription(config, allowDirect)
  yield* writeSecretFile(
    subscriptionTxtFilePath,
    raw.endsWith('\n') ? raw : `${raw}\n`,
  )
  return yield* renderFromRaw(config, raw)
})

export const readCachedRaw = Effect.gen(function* () {
  const { subscriptionTxtFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const subscriptionTxtFileContent = yield* Effect.mapError(
    fs.readFileString(subscriptionTxtFilePath),
    UpdateError.passthroughCause`no cached subscription at ${subscriptionTxtFilePath} — run \`update\` first`,
  )
  return subscriptionTxtFileContent
})

export const desiredOutbounds = Effect.gen(function* () {
  const { singBoxConfigFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const singBoxConfigFileContent = yield* fs.readFileString(
    singBoxConfigFilePath,
  )
  const parsed = yield* decodeDesiredOutboundsFileFromJsonString(
    singBoxConfigFileContent,
  )
  const servers = (parsed.outbounds ?? []).flatMap(outbound =>
    outbound.server !== undefined ? [outbound.server] : [],
  )
  // Minimal outbound views, enough for kill-switch endpoint extraction.
  return servers.map(server => ({ server }))
}).pipe(Effect.orElseSucceed((): Array<{ readonly server: string }> => []))
