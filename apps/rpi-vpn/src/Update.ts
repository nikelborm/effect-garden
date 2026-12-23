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
import { jsonStringCodec } from './common.ts'
import { sha256Hex } from './Hash.ts'
import { Paths, readTrimmedFileOr } from './Paths.ts'
import { runCaptureOrEcho } from './Process.ts'
import { renderSingBoxConfig, SingBoxConfig } from './SingBox.ts'
import {
  decodeSubscriptionDocument,
  SubscriptionError,
  type SubscriptionOutbound,
} from './Subscription.ts'

const method = fn`Update`

export const { updateSubscription } = method('updateSubscription')(function* (
  config: UserConfig,
  allowDirectFetch: boolean,
) {
  const { subscriptionTxtFilePath } = yield* Paths
  const fetchedSubscriptionDocumentText = yield* fetchSubscription(
    config,
    allowDirectFetch,
  )
  yield* writeSecretFile(
    subscriptionTxtFilePath,
    fetchedSubscriptionDocumentText.endsWith('\n')
      ? fetchedSubscriptionDocumentText
      : `${fetchedSubscriptionDocumentText}\n`,
  )
  return yield* renderFromRawSubscriptionDocumentText(
    config,
    fetchedSubscriptionDocumentText,
  )
})

export const { renderFromRawSubscriptionDocumentText } = method(
  'renderFromRawSubscriptionDocumentText',
)(function* (config: UserConfig, rawSubscriptionDocumentText: string) {
  const {
    cacheDbFilePath,
    desiredHashFilePath,
    singBoxConfigFilePath,
    lastUpdateFilePath,
  } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const outbounds: ReadonlyArray<SubscriptionOutbound> = yield* Effect.mapError(
    decodeSubscriptionDocument(rawSubscriptionDocumentText),
    SubscriptionError.passthroughCause`subscription is neither a valid link list nor base64 of one`,
  )
  const renderedSingBoxConfig = yield* renderSingBoxConfig(
    config,
    outbounds,
    cacheDbFilePath,
  )
  const encodedSingBoxConfigJsonString = yield* Effect.mapError(
    encodeSingBoxConfigToJsonString(renderedSingBoxConfig.config),
    UpdateError.passthroughCause`could not encode the rendered sing-box config to JSON`,
  )
  const renderedSingBoxConfigFileContent = `${encodedSingBoxConfigJsonString}\n`
  const desiredSingBoxConfigHash = yield* sha256Hex(
    renderedSingBoxConfigFileContent,
  )
  const desiredSingBoxConfigChanged =
    (yield* readTrimmedFileOr(desiredHashFilePath)) !== desiredSingBoxConfigHash
  if (desiredSingBoxConfigChanged) {
    yield* writeSecretFile(
      singBoxConfigFilePath,
      renderedSingBoxConfigFileContent,
    )
    yield* fs.writeFileString(
      desiredHashFilePath,
      `${desiredSingBoxConfigHash}\n`,
    )
  }
  const currentTimestamp = yield* DateTime.now
  const encodedLastUpdate = yield* Effect.mapError(
    encodeLastUpdateToJsonString({
      at: DateTime.formatIso(currentTimestamp),
      hash: desiredSingBoxConfigHash,
      selected: config.selectedProfile,
      profiles: renderedSingBoxConfig.profileNames,
    }),
    UpdateError.passthroughCause`could not encode the last-update record to JSON`,
  )
  yield* fs.writeFileString(lastUpdateFilePath, `${encodedLastUpdate}\n`)
  return {
    desiredSingBoxConfigChanged,
    singBoxConfigHash: desiredSingBoxConfigHash,
    profileNames: renderedSingBoxConfig.profileNames,
    selectedProfileName: config.selectedProfile,
  } satisfies UpdateResult
})

// When the kill-switch is active, fetching direct would be dropped anyway
// (and must stay dropped), so updates go through sing-box's local mixed
// inbound. Before the first `up` (no kill-switch yet) a direct fetch is the
// bootstrap path.
export const { fetchSubscription } = method('fetchSubscription')(function* (
  config: UserConfig,
  allowDirectFetch: boolean,
) {
  const { subscriptionUrlFilePath, killSwitchActiveFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const subscriptionUrlFileContent = (yield* Effect.mapError(
    fs.readFileString(subscriptionUrlFilePath),
    UpdateError.passthroughCause`no subscription URL at ${subscriptionUrlFilePath} (create it with: printf '%s' 'URL' | sudo tee ${subscriptionUrlFilePath} >/dev/null && sudo chmod 600 ${subscriptionUrlFilePath})`,
  )).trim()
  if (subscriptionUrlFileContent === '')
    return yield* UpdateError.fromMessage`subscription URL file ${subscriptionUrlFilePath} is empty`
  const killSwitchActiveMarkerPresent = yield* fs.exists(
    killSwitchActiveFilePath,
  )
  const initialSubscriptionFetch = fetchSubscriptionOnce(
    subscriptionUrlFileContent,
    killSwitchActiveMarkerPresent,
    config.mixedPort,
    config.subscriptionUserAgent,
  )
  return yield* killSwitchActiveMarkerPresent || !allowDirectFetch
    ? Effect.mapError(
        initialSubscriptionFetch,
        UpdateError.passthroughCause`subscription fetch failed (through local proxy)`,
      )
    : Effect.catch(initialSubscriptionFetch, cause =>
        Effect.andThen(
          Effect.logWarning(
            `proxy fetch failed (${cause.message}), retrying direct`,
          ),
          fetchSubscriptionOnce(
            subscriptionUrlFileContent,
            false,
            config.mixedPort,
            config.subscriptionUserAgent,
          ),
        ),
      )
})

export const readCachedSubscriptionTxtFileContent = Effect.gen(function* () {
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
  const decodedSingBoxConfig = yield* decodeDesiredOutboundsFileFromJsonString(
    singBoxConfigFileContent,
  )
  const proxyServerAddresses = (decodedSingBoxConfig.outbounds ?? []).flatMap(
    outbound => (outbound.server !== undefined ? [outbound.server] : []),
  )
  // Minimal outbound views, enough for kill-switch endpoint extraction.
  return proxyServerAddresses.map(proxyServerAddress => ({
    server: proxyServerAddress,
  }))
}).pipe(Effect.orElseSucceed((): Array<{ readonly server: string }> => []))

export interface UpdateResult {
  readonly desiredSingBoxConfigChanged: boolean
  readonly singBoxConfigHash: string
  readonly profileNames: ReadonlyArray<string>
  readonly selectedProfileName: string
}

export class UpdateError extends TaggedMessageError<UpdateError>()(
  'UpdateError',
) {}

const { writeSecretFile } = method('writeSecretFile')(function* (
  secretFilePath: string,
  secretFileContent: string,
) {
  const { singBoxUserName } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const pathService = yield* Path.Path
  yield* fs.makeDirectory(pathService.dirname(secretFilePath), {
    recursive: true,
  })
  // Rendered config and cached subscription contain credentials. `mode`
  // applies on creation only, so the file is never briefly world-readable.
  yield* fs.writeFileString(secretFilePath, secretFileContent, { mode: 0o640 })
  // The sing-box child runs as the `sing-box` user; hand it the config.
  yield* runCaptureOrEcho`chown ${singBoxUserName}:${singBoxUserName} ${secretFilePath}`
})

// TODO: check whether we need proxies at all? won't it succeed regardless of
// kill-switch presence since it uses tun mode??
const { fetchSubscriptionOnce } = method('fetchSubscriptionOnce')(function* (
  subscriptionUrl: string,
  fetchViaLocalProxy: boolean,
  localMixedInboundPort: number,
  subscriptionUserAgent: string,
) {
  const httpClient = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  // Bun's per-request `proxy` option (through the local mixed inbound
  // while the kill-switch is up) rides along as a per-request
  // FetchHttpClient.RequestInit: FetchHttpClient reads it from the
  // fiber context and spreads it into the fetch init of this request.
  const fetchRequestInit: RequestInit & { readonly proxy?: string } =
    fetchViaLocalProxy
      ? { proxy: `http://127.0.0.1:${localMixedInboundPort}` }
      : {}
  const subscriptionFetchResponse = yield* pipe(
    httpClient.get(subscriptionUrl, {
      headers: { 'User-Agent': subscriptionUserAgent },
    }),
    Effect.provideService(FetchHttpClient.RequestInit, fetchRequestInit),
    Effect.mapError(toUpdateError),
  )
  return yield* Effect.mapError(subscriptionFetchResponse.text, toUpdateError)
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

const SingBoxConfigFromJsonString = jsonStringCodec(SingBoxConfig)
const encodeSingBoxConfigToJsonString = Schema.encodeEffect(
  SingBoxConfigFromJsonString,
)

const LastUpdate = Schema.Struct({
  at: Schema.String,
  hash: Schema.String,
  selected: Schema.String,
  profiles: Schema.Array(Schema.String),
})
const LastUpdateFromJsonString = jsonStringCodec(LastUpdate)
const encodeLastUpdateToJsonString = Schema.encodeEffect(
  LastUpdateFromJsonString,
)

const DesiredOutboundsFile = Schema.Struct({
  outbounds: Schema.Struct({
    server: Schema.optionalKey(Schema.String),
  }).pipe(Schema.Array, Schema.optionalKey),
})
const DesiredOutboundsFileFromJsonString = jsonStringCodec(DesiredOutboundsFile)
const decodeDesiredOutboundsFileFromJsonString = Schema.decodeEffect(
  DesiredOutboundsFileFromJsonString,
)
