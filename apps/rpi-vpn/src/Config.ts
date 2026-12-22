import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

import { RpiVpnError, toRpiVpnError } from './Errors.ts'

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
  ipCidr: Schema.Array(Schema.String),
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
  tunAddress: Schema.Array(Schema.String),
  tunMtu: Schema.Finite,
  mixedPort: Schema.Finite,
  // dns:// URLs understood by the renderer: "tls://8.8.8.8", "https://8.8.8.8/dns-query".
  dnsRemoteUrls: Schema.Array(Schema.String),
  dnsDisableCache: Schema.Boolean,
  // Ranges excluded from the TUN at kernel level (route_exclude_address).
  privateCidrs: Schema.Array(Schema.String),
  // LAN ranges: also excluded from TUN and accepted in/out by the kill-switch.
  lanCidrs: Schema.Array(Schema.String),
  killSwitchEnabled: Schema.Boolean,
  // System user the sing-box child runs as (created by the SagerNet package).
  // "" means root.
  singBoxUser: Schema.String,
  ruleSetUrls: Schema.Record(Schema.String, Schema.String),
  rules: Schema.Array(RouteRuleConfig),
})

export interface UserConfig extends Identity<typeof UserConfig.Type> {}

export interface Paths {
  readonly configFile: string
  readonly stateDir: string
  readonly projectDir: string
}

// Path resolution reads the environment through `effect/Config` instead of
// `process.env`: bracket access (`env['HOME']`) is required by
// `noPropertyAccessFromIndexSignature`, but Biome's `useLiteralKeys`
// rejects it, and the two `next-line` suppressions cannot stack. Config
// sidesteps the conflict; it makes resolution Effectful, and every caller
// already runs inside a gen/handler.
export const projectDir = (): string => `${import.meta.dir}/..`

export const resolvePaths = Effect.fn(function* (overrides: {
  readonly config?: string | undefined
  readonly stateDir?: string | undefined
}) {
  const isRoot = process.getuid?.() === 0
  const home = yield* Config.String('HOME').pipe(Config.withDefault('/root'))
  const configEnv = yield* Config.String('RPI_VPN_CONFIG').pipe(Config.option)
  const stateDirEnv = yield* Config.String('RPI_VPN_STATE_DIR').pipe(
    Config.option,
  )
  const configFile =
    overrides.config ??
    Option.getOrUndefined(configEnv) ??
    (isRoot
      ? '/etc/rpi-vpn/config.json'
      : `${home}/.config/rpi-vpn/config.json`)
  const stateDir =
    overrides.stateDir ??
    Option.getOrUndefined(stateDirEnv) ??
    (isRoot ? '/var/lib/rpi-vpn' : `${home}/.local/state/rpi-vpn`)
  return { configFile, stateDir, projectDir: projectDir() }
})

export const loadConfig = Effect.fn(function* (paths: Paths) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(paths.configFile)
  return yield* Schema.decodeEffect(Schema.fromJsonString(UserConfig))(
    text,
  ).pipe(
    Effect.mapError(
      cause =>
        new RpiVpnError({
          message: `config ${paths.configFile} is not valid JSON or does not match the schema: ${cause.message}`,
          cause,
        }),
    ),
  )
})

export const saveConfig = Effect.fn(function* (
  paths: Paths,
  config: UserConfig,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(paths.configFile), {
    recursive: true,
  })
  const tmp = `${paths.configFile}.tmp`
  const encoded = yield* Schema.encodeEffect(
    Schema.fromJsonString(UserConfig, { space: 2 }),
  )(config).pipe(Effect.mapError(cause => toRpiVpnError(cause)))
  yield* fs.writeFileString(tmp, `${encoded}\n`)
  yield* fs.rename(tmp, paths.configFile)
})

export const stateFile = (paths: Paths, name: string): string =>
  `${paths.stateDir}/${name}`
