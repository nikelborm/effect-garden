import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import { ChildProcess } from 'effect/process'
import * as Schedule from 'effect/Schedule'

import type { Paths, UserConfig } from './Config.ts'
import { loadConfig, stateFile } from './Config.ts'
import {
  applyKillSwitch,
  killSwitchIsActive,
  removeKillSwitch,
  singBoxUid,
} from './KillSwitch.ts'
import { findInPath, runCapture, runCaptureOrEcho } from './Process.ts'
import {
  desiredOutbounds,
  readCachedRaw,
  renderFromRaw,
  updateSubscription,
} from './Update.ts'

export const SING_BOX_UNIT = 'rpi-vpn-singbox.service'

// The sing-box child is a transient systemd service (systemd-run), not a
// child process of this manager: it lives in its own unit/cgroup, so
// restarting/updating this manager neither kills nor wedges it. The
// supervisor below adopts it when the running config hash already matches
// the desired one. (A plain detached spawn would survive this process but
// not the manager service's cgroup cleanup — that was the trap to avoid.)
export const isEnabled = (paths: Paths) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs
      .readFileString(stateFile(paths, 'enabled'))
      .pipe(Effect.orElseSucceed(() => '1'))
    return text.trim() !== '0'
  })

export const setEnabled = (paths: Paths, enabled: boolean) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(paths.stateDir, { recursive: true })
    yield* fs.writeFileString(
      stateFile(paths, 'enabled'),
      enabled ? '1\n' : '0\n',
    )
  })

const singBoxIsActive = () =>
  runCaptureOrEcho('systemctl', ['is-active', SING_BOX_UNIT]).pipe(
    Effect.map(result => result.stdout.trim() === 'active'),
  )

const readHash = (paths: Paths, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return (yield* fs
      .readFileString(stateFile(paths, name))
      .pipe(Effect.orElseSucceed(() => ''))).trim()
  })

export const stopSingBox = (paths: Paths) =>
  Effect.gen(function* () {
    const stopped = yield* runCaptureOrEcho('systemctl', [
      'stop',
      SING_BOX_UNIT,
    ])
    if (stopped.code !== 0) {
      const pid = yield* readHash(paths, 'sing-box.pid')
      if (pid !== '') yield* runCaptureOrEcho('kill', [pid])
    }
    yield* Effect.logInfo('sing-box stopped')
  })

const startSingBox = (paths: Paths, config: UserConfig, singBoxPath: string) =>
  Effect.gen(function* () {
    const configFile = stateFile(paths, 'sing-box.json')
    const caps =
      'CAP_NET_ADMIN CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_SYS_PTRACE CAP_DAC_READ_SEARCH'
    const uid = yield* singBoxUid(config)
    const properties: Array<string> = [
      '--property=Restart=on-failure',
      '--property=RestartSec=5s',
      `--property=WorkingDirectory=${paths.stateDir}`,
      `--property=AmbientCapabilities=${caps}`,
      `--property=CapabilityBoundingSet=${caps}`,
    ]
    if (config.singBoxUser !== '' && uid !== undefined)
      properties.push(`--property=User=${config.singBoxUser}`)
    // Mirror the SagerNet package unit's ExecStart shape: global flags, then `run`.
    const command = [singBoxPath, '-D', paths.stateDir, '-c', configFile, 'run']
    const started = yield* runCaptureOrEcho('systemd-run', [
      `--unit=${SING_BOX_UNIT}`,
      '--collect',
      '--no-block',
      ...properties.flatMap(property => [
        '--property',
        property.slice('--property='.length),
      ]),
      ...command,
    ])
    if (started.code === 0) return
    yield* Effect.logWarning(
      `systemd-run start failed (${started.stderr.trim()}); falling back to a detached spawn (development only)`,
    )
    yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* ChildProcess.make(
          singBoxPath,
          ['run', '-c', configFile],
          {
            detached: true,
            stdout: 'inherit',
            stderr: 'inherit',
            cwd: paths.stateDir,
          },
        )
        const fs = yield* FileSystem.FileSystem
        yield* fs.writeFileString(
          stateFile(paths, 'sing-box.pid'),
          `${handle.pid}\n`,
        )
        yield* Effect.logInfo(`sing-box detached pid ${handle.pid}`)
      }),
    )
  })

export const ensureSingBox = (paths: Paths, config: UserConfig) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const singBox = yield* findInPath('sing-box')
    if (singBox._tag === 'None') {
      yield* Effect.logWarning(
        'sing-box not found in PATH — run `rpi-vpn install sing-box`',
      )
      return
    }
    const desiredHash = yield* readHash(paths, 'desired.hash')
    const enabled = yield* isEnabled(paths)
    if (
      desiredHash === '' ||
      !(yield* fs.exists(stateFile(paths, 'sing-box.json')))
    ) {
      yield* Effect.logWarning('no rendered config yet — run `rpi-vpn update`')
      return
    }
    const checked = yield* runCapture(singBox.value, [
      'check',
      '-c',
      stateFile(paths, 'sing-box.json'),
    ])
    if (checked.code !== 0) {
      yield* Effect.logWarning(
        `sing-box check failed, keeping previous state: ${checked.stderr.trim()}`,
      )
      return
    }
    if (!enabled) {
      if (yield* singBoxIsActive()) yield* stopSingBox(paths)
      if (config.killSwitchEnabled && (yield* killSwitchIsActive(paths)))
        yield* removeKillSwitch(paths)
      return
    }
    if (config.killSwitchEnabled)
      yield* applyKillSwitch(paths, config, yield* desiredOutbounds(paths))
    const runningHash = yield* readHash(paths, 'running.hash')
    if ((yield* singBoxIsActive()) && runningHash === desiredHash) return
    if (yield* singBoxIsActive()) yield* stopSingBox(paths)
    yield* startSingBox(paths, config, singBox.value)
    yield* fs.writeFileString(
      stateFile(paths, 'running.hash'),
      `${desiredHash}\n`,
    )
    yield* Effect.logInfo(
      `sing-box started (config hash ${desiredHash.slice(0, 12)})`,
    )
  }).pipe(
    Effect.catch(cause =>
      Effect.logWarning(`supervision step failed: ${cause.message}`),
    ),
  )

const tickUpdate = (paths: Paths, config: UserConfig) =>
  Effect.gen(function* () {
    const killSwitchOn = yield* killSwitchIsActive(paths)
    const tunnelUp = yield* singBoxIsActive()
    // Fail-closed means no direct fetch while the kill-switch can drop it;
    // go through the local mixed inbound of the running tunnel instead.
    const allowDirect = !killSwitchOn || tunnelUp
    const result = yield* updateSubscription(paths, config, allowDirect)
    yield* Effect.logInfo(
      `subscription update: ${result.profiles.length} profiles, selected=${result.selected}, changed=${result.changed}`,
    )
  }).pipe(
    Effect.catch(cause =>
      Effect.logWarning(
        `subscription update failed, keeping last good config: ${cause.message}`,
      ),
    ),
  )

export const daemon = (paths: Paths) =>
  Effect.gen(function* () {
    const config = yield* loadConfig(paths)
    yield* Effect.logInfo(
      `rpi-vpn manager starting (state=${paths.stateDir}, config=${paths.configFile})`,
    )
    // Re-render from cache first so a leftover tunnel/config comes up fast,
    // then try a fresh fetch (through the tunnel if one is already running).
    const cached = yield* readCachedRaw(paths).pipe(Effect.option)
    if (cached._tag === 'Some')
      yield* renderFromRaw(paths, config, cached.value).pipe(Effect.ignore)
    yield* ensureSingBox(paths, config)
    const supervisor = Effect.repeat(
      ensureSingBox(paths, config),
      Schedule.spaced('5 seconds'),
    )
    const updater = Effect.repeat(
      tickUpdate(paths, config),
      Schedule.cron(config.updateCron),
    )
    const supervisorFiber = yield* Effect.forkChild(supervisor)
    const updaterFiber = yield* Effect.forkChild(updater)
    yield* Effect.all([
      Fiber.join(supervisorFiber),
      Fiber.join(updaterFiber),
    ]).pipe(
      Effect.onInterrupt(() =>
        Effect.logInfo(
          'manager stopping; sing-box transient service and kill-switch intentionally left running',
        ),
      ),
    )
  })
