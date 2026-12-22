import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

export class ConfigError extends Schema.TaggedError<
  ConfigError,
  { readonly brand: unique symbol }
>()('ConfigError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    ConfigError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    ConfigError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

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

const UserConfigFromJsonString = Schema.fromJsonString(UserConfig, {
  space: 2,
})

const decodeUserConfigFromJsonString = Schema.decodeEffect(
  UserConfigFromJsonString,
)
const encodeUserConfigToJsonString = Schema.encodeEffect(
  UserConfigFromJsonString,
)

// Each path is its own service, so a function yields only the one(s) it
// actually needs instead of threading a bundled paths object through every
// signature.
export class ConfigFile extends Context.Service<ConfigFile, string>()(
  '@evadev/rpi-vpn/Config/ConfigFile',
) {}

export class StateDir extends Context.Service<StateDir, string>()(
  '@evadev/rpi-vpn/Config/StateDir',
) {}

export class ProjectDir extends Context.Service<ProjectDir, string>()(
  '@evadev/rpi-vpn/Config/ProjectDir',
) {}

// Path resolution reads the environment through `effect/Config` instead of
// `process.env`: bracket access (`env['HOME']`) is required by
// `noPropertyAccessFromIndexSignature`, but Biome's `useLiteralKeys`
// rejects it, and the two `next-line` suppressions cannot stack. Config
// sidesteps the conflict; it makes resolution Effectful, and the layer
// construction is where it runs (once per command invocation).
export const pathsLayer = (overrides: {
  readonly config?: string | undefined
  readonly stateDir?: string | undefined
}) =>
  Effect.gen(function* () {
    const isRoot = process.getuid?.() === 0
    const home = yield* Config.withDefault(Config.String('HOME'), '/root')
    const configEnv = yield* Config.option(Config.String('RPI_VPN_CONFIG'))
    const stateDirEnv = yield* Config.option(Config.String('RPI_VPN_STATE_DIR'))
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
    return Context.make(ConfigFile, configFile).pipe(
      Context.add(StateDir, stateDir),
      Context.add(ProjectDir, `${import.meta.dir}/..`),
    )
  }).pipe(Layer.effectContext)

export const loadConfig = Effect.gen(function* () {
  const configFile = yield* ConfigFile
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(configFile)
  return yield* Effect.mapError(
    decodeUserConfigFromJsonString(text),
    ConfigError.passthroughCause(
      `config ${configFile} is not valid JSON or does not match the schema`,
    ),
  )
})

export const saveConfig = Effect.fn(function* (config: UserConfig) {
  const configFile = yield* ConfigFile
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = path.dirname(configFile)
  yield* fs.makeDirectory(dir, { recursive: true })
  const encoded = yield* Effect.mapError(
    encodeUserConfigToJsonString(config),
    ConfigError.passthroughCause('could not encode the config to JSON'),
  )
  // Staging must stay in the destination directory: `rename` is only atomic
  // (and only works at all) on the same filesystem, unlike the OS tmpdir.
  const tmp = yield* fs.makeTempFileScoped({
    directory: dir,
    prefix: `${path.basename(configFile)}.`,
  })
  yield* fs.writeFileString(tmp, `${encoded}\n`)
  yield* fs.rename(tmp, configFile)
}, Effect.scoped)
