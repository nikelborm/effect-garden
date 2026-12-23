import { fn } from '@evadev/effect-helpers/Effect.ts'
import { formatErrorChain } from '@evadev/effect-helpers/Errors.ts'

import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import { ChildProcess } from 'effect/process'
import * as Schedule from 'effect/Schedule'

import type { UserConfig } from './Config.ts'
import { loadConfig } from './Config.ts'
import {
  applyKillSwitch,
  getSingBoxUserUid,
  killSwitchIsActive,
  removeKillSwitch,
} from './KillSwitch.ts'
import { Paths, readTrimmedFileOr } from './Paths.ts'
import { findInPath, runCaptureOrEcho } from './Process.ts'
import {
  desiredOutbounds,
  readCachedSubscriptionTxtFileContent,
  renderFromRawSubscriptionDocumentText,
  updateSubscription,
} from './Update.ts'

const method = fn`Daemon`

export const { daemon } = method('daemon')(function* () {
  const config = yield* loadConfig
  const { stateDirPath, configFilePath } = yield* Paths
  yield* Effect.logInfo(
    `rpi-vpn manager starting (state=${stateDirPath}, config=${configFilePath})`,
  )
  // Re-render from cache first so a leftover tunnel/config comes up fast,
  // then try a fresh fetch (through the tunnel if one is already running).
  const cachedSubscriptionTxtFileContentOption = yield* Effect.option(
    readCachedSubscriptionTxtFileContent,
  )
  if (cachedSubscriptionTxtFileContentOption._tag === 'Some')
    yield* Effect.ignore(
      renderFromRawSubscriptionDocumentText(
        config,
        cachedSubscriptionTxtFileContentOption.value,
      ),
    )
  yield* ensureSingBox(config)
  const supervisor = Effect.repeat(
    ensureSingBox(config),
    Schedule.spaced('5 seconds'),
  )
  const updater = Effect.repeat(
    tickUpdate(config),
    Schedule.cron(config.updateCron),
  )
  const supervisorFiber = yield* Effect.forkChild(supervisor)
  const updaterFiber = yield* Effect.forkChild(updater)
  const { 'daemon.onInterrupt': onInterrupt } = method('daemon.onInterrupt')(
    function* () {
      yield* Effect.logInfo(
        'manager stopping; sing-box transient service and kill-switch intentionally left running',
      )
    },
  )
  yield* Effect.onInterrupt(
    Effect.all([Fiber.join(supervisorFiber), Fiber.join(updaterFiber)]),
    onInterrupt,
  )
})

export const { ensureSingBox } = method('ensureSingBox')(
  function* (config: UserConfig) {
    const {
      singBoxBinaryFileName,
      desiredHashFilePath,
      singBoxConfigFilePath,
      runningHashFilePath,
    } = yield* Paths
    const fs = yield* FileSystem.FileSystem
    const singBoxBinPathOption = yield* findInPath(singBoxBinaryFileName)
    if (singBoxBinPathOption._tag === 'None') {
      yield* Effect.logWarning(
        'sing-box not found in PATH — run `rpi-vpn install sing-box`',
      )
      return
    }
    const desiredSingBoxConfigHash =
      yield* readTrimmedFileOr(desiredHashFilePath)
    const singBoxIsDesiredEnabledNow = yield* singBoxIsDesiredEnabled
    if (
      desiredSingBoxConfigHash === '' ||
      !(yield* fs.exists(singBoxConfigFilePath))
    ) {
      yield* Effect.logWarning('no rendered config yet — run `rpi-vpn update`')
      return
    }
    const singBoxConfigCheckResult = yield* checkSingBox(
      singBoxBinPathOption.value,
      singBoxConfigFilePath,
    )
    if (singBoxConfigCheckResult.code !== 0) {
      yield* Effect.logWarning(
        `sing-box check failed, keeping previous state: ${singBoxConfigCheckResult.stderr.trim()}`,
      )
      return
    }
    if (!singBoxIsDesiredEnabledNow) {
      if (yield* singBoxIsActive) yield* stopSingBox
      if (config.killSwitchEnabled && (yield* killSwitchIsActive))
        yield* removeKillSwitch
      return
    }
    if (config.killSwitchEnabled)
      yield* applyKillSwitch(config, yield* desiredOutbounds)
    const runningSingBoxConfigHash =
      yield* readTrimmedFileOr(runningHashFilePath)
    if (
      (yield* singBoxIsActive) &&
      runningSingBoxConfigHash === desiredSingBoxConfigHash
    )
      return
    if (yield* singBoxIsActive) yield* stopSingBox
    yield* startSingBox(config, singBoxBinPathOption.value)
    yield* fs.writeFileString(
      runningHashFilePath,
      `${desiredSingBoxConfigHash}\n`,
    )
    yield* Effect.logInfo(
      `sing-box started (config hash ${desiredSingBoxConfigHash.slice(0, 12)})`,
    )
  },
  Effect.catch(cause =>
    Effect.logWarning(`supervision step failed: ${formatErrorChain(cause)}`),
  ),
)

export const stopSingBox = Effect.gen(function* () {
  const { singBoxUnitName, singBoxPidFilePath } = yield* Paths
  const singBoxStopCommandResult =
    yield* runCaptureOrEcho`systemctl stop ${singBoxUnitName}`
  if (singBoxStopCommandResult.code !== 0) {
    const singBoxPidFileContent = yield* readTrimmedFileOr(singBoxPidFilePath)
    if (singBoxPidFileContent !== '')
      yield* runCaptureOrEcho`kill ${singBoxPidFileContent}`
  }
  yield* Effect.logInfo('sing-box stopped')
})

// `sing-box check` against the rendered config, shared by the supervisor
// (warn and keep previous state) and the `check` command (fail loudly).
export const checkSingBox = (
  singBoxBinFilePath: string,
  singBoxConfigFilePath: string,
) =>
  runCaptureOrEcho`${singBoxBinFilePath} check --config ${singBoxConfigFilePath}`

export const singBoxIsDesiredEnabled = Effect.gen(function* () {
  const { enabledFilePath } = yield* Paths
  // A missing marker means enabled: `up` is the bootstrap path.
  return (yield* readTrimmedFileOr(enabledFilePath, '1')) !== '0'
})

export const { setSingBoxDesiredEnabled } = method('setSingBoxDesiredEnabled')(
  function* (singBoxIsDesiredEnabled: boolean) {
    const { stateDirPath, enabledFilePath } = yield* Paths
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(stateDirPath, { recursive: true })
    yield* fs.writeFileString(
      enabledFilePath,
      singBoxIsDesiredEnabled ? '1\n' : '0\n',
    )
  },
)

const { tickUpdate } = method('tickUpdate')(
  function* (config: UserConfig) {
    const killSwitchIsActiveMarkerPresent = yield* killSwitchIsActive
    const singBoxTunnelIsUp = yield* singBoxIsActive
    // Fail-closed means no direct fetch while the kill-switch can drop it;
    // go through the local mixed inbound of the running tunnel instead.
    const directSubscriptionFetchIsAllowed =
      !killSwitchIsActiveMarkerPresent || singBoxTunnelIsUp
    const subscriptionUpdateResult = yield* updateSubscription(
      config,
      directSubscriptionFetchIsAllowed,
    )
    yield* Effect.logInfo(
      `subscription update: ${subscriptionUpdateResult.profileNames.length} profiles, selected=${subscriptionUpdateResult.selectedProfileName}, changed=${subscriptionUpdateResult.desiredSingBoxConfigChanged}`,
    )
  },
  Effect.catch(cause =>
    Effect.logWarning(
      `subscription update failed, keeping last good config: ${formatErrorChain(cause)}`,
    ),
  ),
)

// The sing-box child is a transient systemd service (systemd-run), not a
// child process of this manager: it lives in its own unit/cgroup, so
// restarting/updating this manager neither kills nor wedges it. The
// supervisor below adopts it when the running config hash already matches
// the desired one. (A plain detached spawn would survive this process but
// not the manager service's cgroup cleanup — that was the trap to avoid.)
const { startSingBox } = method('startSingBox')(function* (
  config: UserConfig,
  singBoxBinFilePath: string,
) {
  const {
    singBoxConfigFilePath,
    stateDirPath,
    singBoxUnitName,
    singBoxPidFilePath,
  } = yield* Paths
  const singBoxRequiredCapabilities =
    'CAP_NET_ADMIN CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_SYS_PTRACE CAP_DAC_READ_SEARCH'
  const singBoxUserUid = yield* getSingBoxUserUid(config)
  const singBoxSystemdRunProperties: Array<string> = [
    'Restart=on-failure',
    'RestartSec=5s',
    `WorkingDirectory=${stateDirPath}`,
    `AmbientCapabilities=${singBoxRequiredCapabilities}`,
    `CapabilityBoundingSet=${singBoxRequiredCapabilities}`,
  ]
  if (config.singBoxUser !== '' && singBoxUserUid !== undefined)
    singBoxSystemdRunProperties.push(`User=${config.singBoxUser}`)
  const singBoxSystemdRunPropertyArgs = singBoxSystemdRunProperties.flatMap(
    systemdRunProperty => ['--property', systemdRunProperty],
  )
  // Mirror the SagerNet package unit's ExecStart shape: global flags, then `run`.
  const singBoxRunCommandArgs = [
    singBoxBinFilePath,
    '--directory',
    stateDirPath,
    '--config',
    singBoxConfigFilePath,
    'run',
  ]
  const systemdRunStartCommandResult =
    yield* runCaptureOrEcho`systemd-run --unit=${singBoxUnitName} --collect --no-block ${singBoxSystemdRunPropertyArgs} ${singBoxRunCommandArgs}`
  if (systemdRunStartCommandResult.code === 0) return
  yield* Effect.logWarning(
    `systemd-run start failed (${systemdRunStartCommandResult.stderr.trim()}); falling back to a detached spawn (development only)`,
  )
  yield* Effect.gen(function* () {
    const singBoxChildProcessHandle = yield* ChildProcess.make({
      detached: true,
      stdout: 'inherit',
      stderr: 'inherit',
      cwd: stateDirPath,
    })`${singBoxBinFilePath} run --config ${singBoxConfigFilePath}`
    const singBoxDetachedProcessPid = singBoxChildProcessHandle.pid
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(
      singBoxPidFilePath,
      `${singBoxDetachedProcessPid}\n`,
    )
    yield* Effect.logInfo(`sing-box detached pid ${singBoxDetachedProcessPid}`)
  }).pipe(Effect.scoped)
})

const singBoxIsActive = Effect.gen(function* () {
  const { singBoxUnitName } = yield* Paths
  const singBoxUnitIsActiveCommandResult =
    yield* runCaptureOrEcho`systemctl is-active ${singBoxUnitName}`
  return singBoxUnitIsActiveCommandResult.stdout.trim() === 'active'
})
