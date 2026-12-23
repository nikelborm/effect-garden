import { fn } from '@evadev/effect-helpers/Effect.ts'
import {
  formatErrorChain,
  TaggedMessageError,
} from '@evadev/effect-helpers/Errors.ts'

import * as BunCrypto from '@effect/platform-bun/BunCrypto'
import * as BunHttpClient from '@effect/platform-bun/BunHttpClient'
import * as BunServices from '@effect/platform-bun/BunServices'
import * as Console from 'effect/Console'
import { Argument, Command, Flag } from 'effect/cli'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'

import { loadConfig, saveConfig } from './Config.ts'
import {
  HOME_ENV_NAME,
  RPI_VPN_CONFIG_ENV_NAME,
  RPI_VPN_STATE_DIR_ENV_NAME,
} from './constants.ts'
import {
  checkSingBox,
  daemon,
  ensureSingBox,
  setSingBoxDesiredEnabled,
  singBoxIsDesiredEnabled,
  stopSingBox,
} from './Daemon.ts'
import { installSingBox, installSystemd } from './Install.ts'
import {
  applyKillSwitch,
  killSwitchIsActive,
  removeKillSwitch,
} from './KillSwitch.ts'
import { Paths, readTrimmedFileOr } from './Paths.ts'
import { findInPath, runCaptureOrEcho } from './Process.ts'
import {
  decodeSubscriptionDocument,
  SubscriptionError,
} from './Subscription.ts'
import {
  desiredOutbounds,
  readCachedSubscriptionTxtFileContent,
  renderFromRawSubscriptionDocumentText,
  updateSubscription,
} from './Update.ts'

const method = fn`main`

const pathFlags = {
  configFilePath: Flag.String('config').pipe(
    Flag.withDescription(
      `User config file (default: $${RPI_VPN_CONFIG_ENV_NAME} or $${HOME_ENV_NAME}/.config/rpi-vpn/config.json, /etc/rpi-vpn/config.json as root)`,
    ),
    Flag.optional,
  ),
  stateDirPath: Flag.String('state-dir').pipe(
    Flag.withDescription(
      `State directory (default: $${RPI_VPN_STATE_DIR_ENV_NAME} or ~/.local/state/rpi-vpn, /var/lib/rpi-vpn as root)`,
    ),
    Flag.optional,
  ),
}

const pathsLayerOf = (flags: {
  readonly configFilePath: Option.Option<string>
  readonly stateDirPath: Option.Option<string>
}) =>
  Paths.layer({
    configFilePath: Option.getOrUndefined(flags.configFilePath),
    stateDirPath: Option.getOrUndefined(flags.stateDirPath),
  })

// Every command below takes `pathFlags` (or `selectConfig`, which extends
// it) and gets its Paths layer from those flags.
// TODO: PR to effect to add NoInfer to layer's creator
const withPathsCommand =
  (description: string) =>
  <
    Name extends string,
    Input extends {
      readonly configFilePath: Option.Option<string>
      readonly stateDirPath: Option.Option<string>
    },
    ContextInput,
    E,
    R,
  >(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ) =>
    command.pipe(
      Command.withDescription(description),
      Command.provide(pathsLayerOf),
    )

const daemonCommand = Command.make('daemon', {}, daemon).pipe(
  Command.withDescription(
    'Run the manager daemon (systemd entrypoint; supervises sing-box, daily cron updates)',
  ),
  Command.provide(Paths.layer()),
)

const { updateCommand: updateCommandFn } = method('updateCommand')(
  function* () {
    const config = yield* loadConfig
    const subscriptionUpdateResult = yield* updateSubscription(config, true)
    yield* Effect.log(
      `updated: ${subscriptionUpdateResult.profileNames.length} profiles (${subscriptionUpdateResult.profileNames.join(', ')}), selected=${subscriptionUpdateResult.selectedProfileName}, ` +
        `config ${subscriptionUpdateResult.desiredSingBoxConfigChanged ? 'changed (daemon will restart sing-box)' : 'unchanged'}`,
    )
  },
)

const updateCommand = Command.make('update', pathFlags, updateCommandFn).pipe(
  withPathsCommand(
    'Fetch the subscription, re-render sing-box config if it changed',
  ),
)

const { renderCommand: renderCommandFn } = method('renderCommand')(
  function* () {
    const config = yield* loadConfig
    const subscriptionRenderResult =
      yield* renderFromRawSubscriptionDocumentText(
        config,
        yield* readCachedSubscriptionTxtFileContent,
      )
    yield* Effect.log(
      `rendered from cache: selected=${subscriptionRenderResult.selectedProfileName}, changed=${subscriptionRenderResult.desiredSingBoxConfigChanged}`,
    )
  },
)

const renderCommand = Command.make('render', pathFlags, renderCommandFn).pipe(
  withPathsCommand(
    'Re-render sing-box config from the cached subscription (no network)',
  ),
)

const { checkCommand: checkCommandFn } = method('checkCommand')(function* () {
  const { singBoxBinaryFileName, singBoxConfigFilePath } = yield* Paths
  const singBoxBinPathOption = yield* findInPath(singBoxBinaryFileName)
  if (Option.isNone(singBoxBinPathOption))
    return yield* CliError.fromMessage`sing-box not found in PATH — run \`rpi-vpn install sing-box\``
  const singBoxConfigCheckResult = yield* checkSingBox(
    singBoxBinPathOption.value,
    singBoxConfigFilePath,
  )
  if (singBoxConfigCheckResult.code !== 0)
    return yield* CliError.fromMessage`sing-box check failed: ${singBoxConfigCheckResult.stderr.trim() || singBoxConfigCheckResult.stdout.trim()}`
  yield* Effect.log(`sing-box check ok (${singBoxBinPathOption.value})`)
})

const checkCommand = Command.make('check', pathFlags, checkCommandFn).pipe(
  withPathsCommand(
    'Validate the rendered config with the sing-box found in PATH',
  ),
)

const { statusCommand: statusCommandFn } = method('statusCommand')(
  function* () {
    const {
      configFilePath,
      stateDirPath,
      singBoxBinaryFileName,
      singBoxUnitName,
      tunInterfacePath,
      lastUpdateFilePath,
    } = yield* Paths
    const fs = yield* FileSystem.FileSystem
    const config = yield* Effect.orElseSucceed(loadConfig, () => undefined)
    yield* Effect.log(
      `config: ${configFilePath} ${config !== undefined ? `(selected=${config.selectedProfile}, cron=${config.updateCron})` : '(missing/invalid)'}`,
    )
    yield* Effect.log(`state: ${stateDirPath}`)
    const singBoxBinPathOption = yield* findInPath(singBoxBinaryFileName)
    if (Option.isNone(singBoxBinPathOption))
      yield* Effect.log('sing-box: NOT FOUND in PATH')
    else {
      const singBoxVersionCommandResult =
        yield* runCaptureOrEcho`${singBoxBinPathOption.value} version`
      yield* Effect.log(
        `sing-box: ${singBoxBinPathOption.value} — ${singBoxVersionCommandResult.stdout.split('\n')[0] ?? ''}`,
      )
    }
    const singBoxUnitIsActiveCommandResult =
      yield* runCaptureOrEcho`systemctl is-active ${singBoxUnitName}`
    yield* Effect.log(
      `sing-box unit (${singBoxUnitName}): ${singBoxUnitIsActiveCommandResult.stdout.trim() || 'unknown'}`,
    )
    if (config !== undefined)
      yield* Effect.log(
        `tun iface ${config.tunInterface}: ${yield* Effect.map(fs.exists(tunInterfacePath(config.tunInterface)), tunInterfaceExists => (tunInterfaceExists ? 'present' : 'absent'))}`,
      )
    yield* Effect.log(
      `kill-switch: ${yield* Effect.map(killSwitchIsActive, killSwitchActiveMarkerExists => (killSwitchActiveMarkerExists ? 'active marker present' : 'not marked active'))}`,
    )
    yield* Effect.log(`desired enabled: ${yield* singBoxIsDesiredEnabled}`)
    const lastUpdateFileContent = yield* readTrimmedFileOr(lastUpdateFilePath)
    if (lastUpdateFileContent !== '')
      yield* Effect.log(`last update: ${lastUpdateFileContent}`)
  },
)

const statusCommand = Command.make('status', pathFlags, statusCommandFn).pipe(
  withPathsCommand('Show config, sing-box, unit, TUN and kill-switch status'),
)

const selectConfig = {
  ...pathFlags,
  profileName: Argument.withDescription(
    Argument.String('profile'),
    'Profile name exactly as in the subscription',
  ),
}

const { selectCommand: selectCommandFn } = method('selectCommand')(function* (
  flags: Command.Command.Config.Infer<typeof selectConfig>,
) {
  const config = yield* loadConfig
  const cachedSubscriptionProfileNames = (yield* Effect.mapError(
    decodeSubscriptionDocument(yield* readCachedSubscriptionTxtFileContent),
    SubscriptionError.passthroughCause`subscription is neither a valid link list nor base64 of one`,
  )).map(outbound => outbound.tag)
  if (!cachedSubscriptionProfileNames.includes(flags.profileName))
    return yield* CliError.fromMessage`profile "${flags.profileName}" not in cached subscription (available: ${cachedSubscriptionProfileNames.join(', ')})`
  const updatedUserConfig = {
    ...config,
    selectedProfile: flags.profileName,
  }
  yield* saveConfig(updatedUserConfig)
  yield* renderFromRawSubscriptionDocumentText(
    updatedUserConfig,
    yield* readCachedSubscriptionTxtFileContent,
  )
  yield* Effect.log(
    `selected profile: ${flags.profileName} (daemon will restart sing-box with the new config)`,
  )
})

const selectCommand = Command.make(
  'select',
  selectConfig,
  selectCommandFn,
).pipe(withPathsCommand('Choose the default proxy profile and re-render'))

const { upCommand: upCommandFn } = method('upCommand')(function* () {
  const config = yield* loadConfig
  yield* setSingBoxDesiredEnabled(true)
  yield* ensureSingBox(config)
  yield* Effect.log('vpn desired state: up')
})

const upCommand = Command.make('up', pathFlags, upCommandFn).pipe(
  withPathsCommand(
    'Mark VPN desired and ensure sing-box + kill-switch are running',
  ),
)

const { downCommand: downCommandFn } = method('downCommand')(function* () {
  const { runningHashFilePath } = yield* Paths
  yield* setSingBoxDesiredEnabled(false)
  yield* stopSingBox
  yield* removeKillSwitch
  const fs = yield* FileSystem.FileSystem
  yield* Effect.ignore(fs.remove(runningHashFilePath))
  yield* Effect.log(
    'vpn desired state: down (sing-box stopped, kill-switch removed)',
  )
})

const downCommand = Command.make('down', pathFlags, downCommandFn).pipe(
  withPathsCommand(
    'Stop sing-box and remove the kill-switch (explicit fail-open)',
  ),
)

// `apply-boot` is the same application without the announcement: the boot
// unit runs it oneshot, where a log line is just noise.
const { killSwitchApply: killSwitchApplyFn } = method('killSwitchApply')(
  function* (shouldLogAppliedMessage: boolean) {
    const config = yield* loadConfig
    yield* applyKillSwitch(config, yield* desiredOutbounds)
    if (shouldLogAppliedMessage) yield* Effect.log('kill-switch applied')
  },
)

const killSwitchApply = Command.make('apply', pathFlags, () =>
  killSwitchApplyFn(true),
).pipe(
  withPathsCommand(
    'Apply the nftables kill-switch from the current rendered config',
  ),
)

const killSwitchApplyBoot = Command.make('apply-boot', pathFlags, () =>
  killSwitchApplyFn(false),
).pipe(
  withPathsCommand(
    'Boot-time kill-switch application (systemd oneshot entrypoint)',
  ),
)

const { killSwitchRemove: killSwitchRemoveFn } = method('killSwitchRemove')(
  function* () {
    yield* removeKillSwitch
    yield* Effect.log('kill-switch removed')
  },
)

const killSwitchRemove = Command.make(
  'remove',
  pathFlags,
  killSwitchRemoveFn,
).pipe(withPathsCommand('Remove the nftables kill-switch table'))

const killSwitchCommand = Command.make('killswitch').pipe(
  Command.withDescription('Manage the fail-closed nftables kill-switch'),
  Command.withSubcommands([
    killSwitchApply,
    killSwitchApplyBoot,
    killSwitchRemove,
  ]),
)

const installSingBoxCommand = Command.withDescription(
  Command.make('sing-box', {}, installSingBox).pipe(
    Command.provide(Paths.layer()),
  ),
  'Install sing-box + nftables from the official SagerNet APT repository (sudo, interactive)',
)

const installSystemdCommand = Command.make(
  'systemd',
  pathFlags,
  installSystemd,
).pipe(
  withPathsCommand(
    'Install manager + boot kill-switch systemd units (sudo, interactive)',
  ),
)

const installCommand = Command.make('install').pipe(
  Command.withDescription(
    'One-time installation helpers (ongoing upgrades stay with apt)',
  ),
  Command.withSubcommands([installSingBoxCommand, installSystemdCommand]),
)

export class CliError extends TaggedMessageError<CliError>()('CliError') {}

const rootCommand = Command.make('rpi-vpn').pipe(
  Command.withDescription(
    'Raspberry Pi VPN manager: subscription updates, sing-box supervision, kill-switch',
  ),
  Command.withSubcommands([
    daemonCommand,
    updateCommand,
    renderCommand,
    checkCommand,
    statusCommand,
    selectCommand,
    upCommand,
    downCommand,
    killSwitchCommand,
    installCommand,
  ]),
)

/** @effect-diagnostics strictEffectProvide:off */
const program = Effect.provide(
  Command.runWith(rootCommand, { version: '0.1.0' })(process.argv.slice(2)),
  Layer.mergeAll(BunServices.layer, BunCrypto.layerDigest, BunHttpClient.layer),
)

Effect.runPromise(program).catch((cause: unknown) => {
  Effect.runSync(Console.error(`rpi-vpn: ${formatErrorChain(cause)}`))
  process.exit(1)
})
