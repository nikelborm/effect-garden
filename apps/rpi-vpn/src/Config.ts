import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'
import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Schema from 'effect/Schema'

import { jsonStringCodec } from './common.ts'
import { Paths } from './Paths.ts'

const method = fn`Config`

export const loadConfig = Effect.gen(function* () {
  const { configFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const userConfigFileContent = yield* fs.readFileString(configFilePath)
  return yield* Effect.mapError(
    decodeUserConfigFromJsonString(userConfigFileContent),
    ConfigError.passthroughCause`config ${configFilePath} is not valid JSON or does not match the schema`,
  )
})

export const { saveConfig } = method('saveConfig')(function* (
  config: UserConfig,
) {
  const { configFilePath, configDirPath, configFileName } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(configDirPath, { recursive: true })
  const encodedUserConfigJsonString = yield* Effect.mapError(
    encodeUserConfigToJsonString(config),
    ConfigError.passthroughCause`could not encode the config to JSON`,
  )
  // Staging must stay in the destination directory: `rename` is only atomic
  // (and only works at all) on the same filesystem, unlike the OS tmpdir.
  const stagedConfigTempFilePath = yield* fs.makeTempFileScoped({
    directory: configDirPath,
    prefix: `${configFileName}.`,
  })
  yield* fs.writeFileString(
    stagedConfigTempFilePath,
    `${encodedUserConfigJsonString}\n`,
  )
  yield* fs.rename(stagedConfigTempFilePath, configFilePath)
}, Effect.scoped)

export class ConfigError extends TaggedMessageError<ConfigError>()(
  'ConfigError',
) {}

// User-facing configuration. One route rule here is intentionally *not* a
// sing-box rule: a rule may carry several matcher lists (domain suffixes AND
// IPs AND rule-sets, as in Throne's "Simple Address Bypass"), while sing-box
// ANDs the fields of a single rule. The renderer splits one of these into
// one sing-box rule per matcher list, which is the behaviour Throne users
// actually mean.
export const RouteRuleConfig = Schema.Struct({
  name: Schema.String,
  outbound: Schema.Literals(['direct', 'proxy']),
  // "" = any protocol. "dns" renders as a hijack-dns rule.
  protocol: Schema.String,
  domainSuffix: Schema.Array(Schema.String),
  // IpInterface, not IpNetwork: sing-box parses these lists as
  // netip.Prefix, which accepts bare IPs (the renderer adds the host
  // prefix) and host-bits prefixes like 127.0.0.1/8. IpNetworkFromString
  // is canonical-network-only and would reject both. Same for the
  // CIDR-ish UserConfig fields below.
  ipCidr: Schema.Array(Schema.IpInterfaceFromString),
  // Built-in rule-set tag (see `ruleSetUrls`) or an https .srs URL.
  ruleSet: Schema.Array(Schema.String),
  processName: Schema.Array(Schema.String),
  processPath: Schema.Array(Schema.String),
})

export interface RouteRuleConfig
  extends Identity<typeof RouteRuleConfig.Type> {}

export const UserConfig = Schema.Struct({
  selectedProfile: Schema.String,
  // The subscription endpoint is UA-sensitive (its SSH entries are only
  // served to Throne's UA); kept configurable for that reason.
  subscriptionUserAgent: Schema.String,
  // Cron expression (Effect Cron) for subscription refreshes.
  updateCron: Schema.String,
  tunInterface: Schema.String,
  tunAddress: Schema.Array(Schema.IpInterfaceFromString),
  tunMtu: Schema.Finite,
  mixedPort: Schema.Finite,
  // dns:// URLs understood by the renderer: "tls://8.8.8.8", "https://8.8.8.8/dns-query".
  dnsRemoteUrls: Schema.Array(Schema.String),
  dnsDisableCache: Schema.Boolean,
  // Ranges excluded from the TUN at kernel level (route_exclude_address).
  privateCidrs: Schema.Array(Schema.IpInterfaceFromString),
  // LAN ranges: also excluded from TUN and accepted in/out by the kill-switch.
  lanCidrs: Schema.Array(Schema.IpInterfaceFromString),
  killSwitchEnabled: Schema.Boolean,
  // System user the sing-box child runs as (created by the SagerNet package).
  // "" means root.
  singBoxUser: Schema.String,
  ruleSetUrls: Schema.Record(Schema.String, Schema.String),
  rules: Schema.Array(RouteRuleConfig),
})

export interface UserConfig extends Identity<typeof UserConfig.Type> {}

const UserConfigFromJsonString = jsonStringCodec(UserConfig)

const decodeUserConfigFromJsonString = Schema.decodeEffect(
  UserConfigFromJsonString,
)

const encodeUserConfigToJsonString = Schema.encodeEffect(
  UserConfigFromJsonString,
)
