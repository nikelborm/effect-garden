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
  killSwitchIsActive,
  removeKillSwitch,
  singBoxUid,
} from './KillSwitch.ts'
import { Paths } from './Paths.ts'
import { findInPath, runCapture, runCaptureOrEcho } from './Process.ts'
import {
  desiredOutbounds,
  readCachedRaw,
  renderFromRaw,
  updateSubscription,
} from './Update.ts'

const method = fn`Daemon`

// The sing-box child is a transient systemd service (systemd-run), not a
// child process of this manager: it lives in its own unit/cgroup, so
// restarting/updating this manager neither kills nor wedges it. The
// supervisor below adopts it when the running config hash already matches
// the desired one. (A plain detached spawn would survive this process but
// not the manager service's cgroup cleanup — that was the trap to avoid.)
export const isEnabled = Effect.gen(function* () {
  const { enabledFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const enabledFileContent = yield* Effect.orElseSucceed(
    fs.readFileString(enabledFilePath),
    () => '1',
  )
  return enabledFileContent.trim() !== '0'
})

export const { setEnabled } = method('setEnabled')(function* (
  enabled: boolean,
) {
  const { stateDirPath, enabledFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(stateDirPath, { recursive: true })
  yield* fs.writeFileString(enabledFilePath, enabled ? '1\n' : '0\n')
})

const singBoxIsActive = Effect.gen(function* () {
  const { singBoxUnitName } = yield* Paths
  const result = yield* runCaptureOrEcho`systemctl is-active ${singBoxUnitName}`
  return result.stdout.trim() === 'active'
})

const { readHash } = method('readHash')(function* (hashFilePath: string) {
  const fs = yield* FileSystem.FileSystem
  const fileContent = yield* Effect.orElseSucceed(
    fs.readFileString(hashFilePath),
    () => '',
  )
  return fileContent.trim()
})

export const stopSingBox = Effect.gen(function* () {
  const { singBoxUnitName, singBoxPidFilePath } = yield* Paths
  const stopped = yield* runCaptureOrEcho`systemctl stop ${singBoxUnitName}`
  if (stopped.code !== 0) {
    const pid = yield* readHash(singBoxPidFilePath)
    if (pid !== '') yield* runCaptureOrEcho`kill ${pid}`
  }
  yield* Effect.logInfo('sing-box stopped')
})

const { startSingBox } = method('startSingBox')(function* (
  config: UserConfig,
  singBoxPath: string,
) {
  const {
    singBoxConfigFilePath,
    stateDirPath,
    singBoxUnitName,
    singBoxPidFilePath,
  } = yield* Paths
  const caps =
    'CAP_NET_ADMIN CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_SYS_PTRACE CAP_DAC_READ_SEARCH'
  const uid = yield* singBoxUid(config)
  const properties: Array<string> = [
    'Restart=on-failure',
    'RestartSec=5s',
    `WorkingDirectory=${stateDirPath}`,
    `AmbientCapabilities=${caps}`,
    `CapabilityBoundingSet=${caps}`,
  ]
  if (config.singBoxUser !== '' && uid !== undefined)
    properties.push(`User=${config.singBoxUser}`)
  const propertyArgs = properties.flatMap(property => ['--property', property])
  // Mirror the SagerNet package unit's ExecStart shape: global flags, then `run`.
  const command = [
    singBoxPath,
    '--directory',
    stateDirPath,
    '--config',
    singBoxConfigFilePath,
    'run',
  ]
  const started =
    yield* runCaptureOrEcho`systemd-run --unit=${singBoxUnitName} --collect --no-block ${propertyArgs} ${command}`
  if (started.code === 0) return
  yield* Effect.logWarning(
    `systemd-run start failed (${started.stderr.trim()}); falling back to a detached spawn (development only)`,
  )
  yield* Effect.gen(function* () {
    const handle = yield* ChildProcess.make({
      detached: true,
      stdout: 'inherit',
      stderr: 'inherit',
      cwd: stateDirPath,
    })`${singBoxPath} run --config ${singBoxConfigFilePath}`
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(singBoxPidFilePath, `${handle.pid}\n`)
    yield* Effect.logInfo(`sing-box detached pid ${handle.pid}`)
  }).pipe(Effect.scoped)
})

export const { ensureSingBox } = method('ensureSingBox')(
  function* (config: UserConfig) {
    const {
      singBoxBinaryName,
      desiredHashFilePath,
      singBoxConfigFilePath,
      runningHashFilePath,
    } = yield* Paths
    const fs = yield* FileSystem.FileSystem
    const singBoxBinPathOption = yield* findInPath(singBoxBinaryName)
    if (singBoxBinPathOption._tag === 'None') {
      yield* Effect.logWarning(
        'sing-box not found in PATH — run `rpi-vpn install sing-box`',
      )
      return
    }
    const desiredHash = yield* readHash(desiredHashFilePath)
    const enabled = yield* isEnabled
    if (desiredHash === '' || !(yield* fs.exists(singBoxConfigFilePath))) {
      yield* Effect.logWarning('no rendered config yet — run `rpi-vpn update`')
      return
    }
    const checked =
      yield* runCapture`${singBoxBinPathOption.value} check --config ${singBoxConfigFilePath}`
    if (checked.code !== 0) {
      yield* Effect.logWarning(
        `sing-box check failed, keeping previous state: ${checked.stderr.trim()}`,
      )
      return
    }
    if (!enabled) {
      if (yield* singBoxIsActive) yield* stopSingBox
      if (config.killSwitchEnabled && (yield* killSwitchIsActive))
        yield* removeKillSwitch
      return
    }
    if (config.killSwitchEnabled)
      yield* applyKillSwitch(config, yield* desiredOutbounds)
    const runningHash = yield* readHash(runningHashFilePath)
    if ((yield* singBoxIsActive) && runningHash === desiredHash) return
    if (yield* singBoxIsActive) yield* stopSingBox
    yield* startSingBox(config, singBoxBinPathOption.value)
    yield* fs.writeFileString(runningHashFilePath, `${desiredHash}\n`)
    yield* Effect.logInfo(
      `sing-box started (config hash ${desiredHash.slice(0, 12)})`,
    )
  },
  Effect.catch(cause =>
    Effect.logWarning(`supervision step failed: ${formatErrorChain(cause)}`),
  ),
)

const { tickUpdate } = method('tickUpdate')(
  function* (config: UserConfig) {
    const killSwitchOn = yield* killSwitchIsActive
    const tunnelUp = yield* singBoxIsActive
    // Fail-closed means no direct fetch while the kill-switch can drop it;
    // go through the local mixed inbound of the running tunnel instead.
    const allowDirect = !killSwitchOn || tunnelUp
    const result = yield* updateSubscription(config, allowDirect)
    yield* Effect.logInfo(
      `subscription update: ${result.profiles.length} profiles, selected=${result.selected}, changed=${result.changed}`,
    )
  },
  Effect.catch(cause =>
    Effect.logWarning(
      `subscription update failed, keeping last good config: ${formatErrorChain(cause)}`,
    ),
  ),
)

export const { daemon } = method('daemon')(function* () {
  const config = yield* loadConfig
  const { stateDirPath, configFilePath } = yield* Paths
  yield* Effect.logInfo(
    `rpi-vpn manager starting (state=${stateDirPath}, config=${configFilePath})`,
  )
  // Re-render from cache first so a leftover tunnel/config comes up fast,
  // then try a fresh fetch (through the tunnel if one is already running).
  const cached = yield* Effect.option(readCachedRaw)
  if (cached._tag === 'Some')
    yield* Effect.ignore(renderFromRaw(config, cached.value))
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
