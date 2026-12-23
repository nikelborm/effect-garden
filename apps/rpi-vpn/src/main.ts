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
import { daemon, ensureSingBox, setEnabled, stopSingBox } from './Daemon.ts'
import { installSingBox, installSystemd } from './Install.ts'
import {
  applyKillSwitch,
  killSwitchIsActive,
  removeKillSwitch,
} from './KillSwitch.ts'
import { Paths } from './Paths.ts'
import { findInPath, runCaptureOrEcho } from './Process.ts'
import {
  decodeSubscriptionDocument,
  SubscriptionError,
} from './Subscription.ts'
import {
  desiredOutbounds,
  readCachedRaw,
  renderFromRaw,
  updateSubscription,
} from './Update.ts'

const method = fn`main`

export class CliError extends TaggedMessageError<CliError>()('CliError') {}

const pathFlags = {
  config: Flag.String('config').pipe(
    Flag.withDescription(
      `User config file (default: $${RPI_VPN_CONFIG_ENV_NAME} or $${HOME_ENV_NAME}/.config/rpi-vpn/config.json, /etc/rpi-vpn/config.json as root)`,
    ),
    Flag.optional,
  ),
  stateDir: Flag.String('state-dir').pipe(
    Flag.withDescription(
      `State directory (default: $${RPI_VPN_STATE_DIR_ENV_NAME} or ~/.local/state/rpi-vpn, /var/lib/rpi-vpn as root)`,
    ),
    Flag.optional,
  ),
}

const pathsLayerOf = (flags: {
  readonly config: Option.Option<string>
  readonly stateDir: Option.Option<string>
}) =>
  Paths.layer({
    configFilePath: Option.getOrUndefined(flags.config),
    stateDirPath: Option.getOrUndefined(flags.stateDir),
  })

const daemonCommand = Command.make('daemon', {}, daemon).pipe(
  Command.withDescription(
    'Run the manager daemon (systemd entrypoint; supervises sing-box, daily cron updates)',
  ),
  Command.provide(Paths.layer()),
)

const { updateCommand: updateCommandFn } = method('updateCommand')(
  function* () {
    const config = yield* loadConfig
    const result = yield* updateSubscription(config, true)
    yield* Console.log(
      `updated: ${result.profiles.length} profiles (${result.profiles.join(', ')}), selected=${result.selected}, ` +
        `config ${result.changed ? 'changed (daemon will restart sing-box)' : 'unchanged'}`,
    )
  },
)

const updateCommand = Command.make('update', pathFlags, updateCommandFn).pipe(
  Command.withDescription(
    'Fetch the subscription, re-render sing-box config if it changed',
  ),
  // TODO: PR to effect to add NoInfer to layer's creator
  Command.provide(pathsLayerOf),
)

const { renderCommand: renderCommandFn } = method('renderCommand')(
  function* () {
    const config = yield* loadConfig
    const result = yield* renderFromRaw(config, yield* readCachedRaw)
    yield* Console.log(
      `rendered from cache: selected=${result.selected}, changed=${result.changed}`,
    )
  },
)

const renderCommand = Command.make('render', pathFlags, renderCommandFn).pipe(
  Command.withDescription(
    'Re-render sing-box config from the cached subscription (no network)',
  ),
  Command.provide(pathsLayerOf),
)

const { checkCommand: checkCommandFn } = method('checkCommand')(function* () {
  const { singBoxBinaryName, singBoxConfigFilePath } = yield* Paths
  const singBox = yield* findInPath(singBoxBinaryName)
  if (Option.isNone(singBox))
    return yield* CliError.fromMessage`sing-box not found in PATH — run \`rpi-vpn install sing-box\``
  const result =
    yield* runCaptureOrEcho`${singBox.value} check --config ${singBoxConfigFilePath}`
  if (result.code !== 0)
    return yield* CliError.fromMessage`sing-box check failed: ${result.stderr.trim() || result.stdout.trim()}`
  yield* Console.log(`sing-box check ok (${singBox.value})`)
})

const checkCommand = Command.make('check', pathFlags, checkCommandFn).pipe(
  Command.withDescription(
    'Validate the rendered config with the sing-box found in PATH',
  ),
  Command.provide(pathsLayerOf),
)

const { statusCommand: statusCommandFn } = method('statusCommand')(
  function* () {
    const {
      configFilePath,
      stateDirPath,
      singBoxBinaryName,
      singBoxUnitName,
      tunInterfacePath,
      enabledFilePath,
      lastUpdateFilePath,
    } = yield* Paths
    const fs = yield* FileSystem.FileSystem
    const print = (line: string) => Console.log(line)
    const config = yield* Effect.orElseSucceed(loadConfig, () => undefined)
    yield* print(
      `config: ${configFilePath} ${config !== undefined ? `(selected=${config.selectedProfile}, cron=${config.updateCron})` : '(missing/invalid)'}`,
    )
    yield* print(`state: ${stateDirPath}`)
    const singBox = yield* findInPath(singBoxBinaryName)
    if (Option.isNone(singBox)) yield* print('sing-box: NOT FOUND in PATH')
    else {
      const version = yield* runCaptureOrEcho`${singBox.value} version`
      yield* print(
        `sing-box: ${singBox.value} — ${version.stdout.split('\n')[0] ?? ''}`,
      )
    }
    const unit = yield* runCaptureOrEcho`systemctl is-active ${singBoxUnitName}`
    yield* print(
      `sing-box unit (${singBoxUnitName}): ${unit.stdout.trim() || 'unknown'}`,
    )
    if (config !== undefined)
      yield* print(
        `tun iface ${config.tunInterface}: ${yield* Effect.map(fs.exists(tunInterfacePath(config.tunInterface)), exists => (exists ? 'present' : 'absent'))}`,
      )
    yield* print(
      `kill-switch: ${yield* Effect.map(killSwitchIsActive, active => (active ? 'active marker present' : 'not marked active'))}`,
    )
    const enabledFileContent = yield* Effect.orElseSucceed(
      fs.readFileString(enabledFilePath),
      () => '1',
    )
    yield* print(`desired enabled: ${enabledFileContent.trim() !== '0'}`)
    const lastUpdateFileContent = yield* Effect.orElseSucceed(
      fs.readFileString(lastUpdateFilePath),
      () => '',
    )
    if (lastUpdateFileContent.trim() !== '')
      yield* print(`last update: ${lastUpdateFileContent.trim()}`)
  },
)

const statusCommand = Command.make('status', pathFlags, statusCommandFn).pipe(
  Command.withDescription(
    'Show config, sing-box, unit, TUN and kill-switch status',
  ),
  Command.provide(pathsLayerOf),
)

const selectConfig = {
  ...pathFlags,
  profile: Argument.withDescription(
    Argument.String('profile'),
    'Profile name exactly as in the subscription',
  ),
}

const { selectCommand: selectCommandFn } = method('selectCommand')(function* (
  flags: Command.Command.Config.Infer<typeof selectConfig>,
) {
  const config = yield* loadConfig
  const names = (yield* Effect.mapError(
    decodeSubscriptionDocument(yield* readCachedRaw),
    SubscriptionError.passthroughCause`subscription is neither a valid link list nor base64 of one`,
  )).map(outbound => outbound.tag)
  if (!names.includes(flags.profile))
    return yield* CliError.fromMessage`profile "${flags.profile}" not in cached subscription (available: ${names.join(', ')})`
  const updated = { ...config, selectedProfile: flags.profile }
  yield* saveConfig(updated)
  yield* renderFromRaw(updated, yield* readCachedRaw)
  yield* Console.log(
    `selected profile: ${flags.profile} (daemon will restart sing-box with the new config)`,
  )
})

const selectCommand = Command.make(
  'select',
  selectConfig,
  selectCommandFn,
).pipe(
  Command.withDescription('Choose the default proxy profile and re-render'),
  Command.provide(pathsLayerOf),
)

const { upCommand: upCommandFn } = method('upCommand')(function* () {
  const config = yield* loadConfig
  yield* setEnabled(true)
  yield* ensureSingBox(config)
  yield* Console.log('vpn desired state: up')
})

const upCommand = Command.make('up', pathFlags, upCommandFn).pipe(
  Command.withDescription(
    'Mark VPN desired and ensure sing-box + kill-switch are running',
  ),
  Command.provide(pathsLayerOf),
)

const { downCommand: downCommandFn } = method('downCommand')(function* () {
  const { runningHashFilePath } = yield* Paths
  yield* setEnabled(false)
  yield* stopSingBox
  yield* removeKillSwitch
  const fs = yield* FileSystem.FileSystem
  yield* Effect.ignore(fs.remove(runningHashFilePath))
  yield* Console.log(
    'vpn desired state: down (sing-box stopped, kill-switch removed)',
  )
})

const downCommand = Command.make('down', pathFlags, downCommandFn).pipe(
  Command.withDescription(
    'Stop sing-box and remove the kill-switch (explicit fail-open)',
  ),
  Command.provide(pathsLayerOf),
)

const { killSwitchApply: killSwitchApplyFn } = method('killSwitchApply')(
  function* () {
    const config = yield* loadConfig
    yield* applyKillSwitch(config, yield* desiredOutbounds)
    yield* Console.log('kill-switch applied')
  },
)

const killSwitchApply = Command.make(
  'apply',
  pathFlags,
  killSwitchApplyFn,
).pipe(
  Command.withDescription(
    'Apply the nftables kill-switch from the current rendered config',
  ),
  Command.provide(pathsLayerOf),
)

const { killSwitchApplyBoot: killSwitchApplyBootFn } = method(
  'killSwitchApplyBoot',
)(function* () {
  const config = yield* loadConfig
  yield* applyKillSwitch(config, yield* desiredOutbounds)
})

const killSwitchApplyBoot = Command.make(
  'apply-boot',
  pathFlags,
  killSwitchApplyBootFn,
).pipe(
  Command.withDescription(
    'Boot-time kill-switch application (systemd oneshot entrypoint)',
  ),
  Command.provide(pathsLayerOf),
)

const { killSwitchRemove: killSwitchRemoveFn } = method('killSwitchRemove')(
  function* () {
    yield* removeKillSwitch
    yield* Console.log('kill-switch removed')
  },
)

const killSwitchRemove = Command.make(
  'remove',
  pathFlags,
  killSwitchRemoveFn,
).pipe(
  Command.withDescription('Remove the nftables kill-switch table'),
  Command.provide(pathsLayerOf),
)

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
  Command.withDescription(
    'Install manager + boot kill-switch systemd units (sudo, interactive)',
  ),
  Command.provide(pathsLayerOf),
)

const installCommand = Command.make('install').pipe(
  Command.withDescription(
    'One-time installation helpers (ongoing upgrades stay with apt)',
  ),
  Command.withSubcommands([installSingBoxCommand, installSystemdCommand]),
)

const root = Command.make('rpi-vpn').pipe(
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
  Command.runWith(root, { version: '0.1.0' })(process.argv.slice(2)),
  Layer.mergeAll(BunServices.layer, BunCrypto.layerDigest, BunHttpClient.layer),
)

Effect.runPromise(program).catch((cause: unknown) => {
  Effect.runSync(Console.error(`rpi-vpn: ${formatErrorChain(cause)}`))
  process.exit(1)
})
