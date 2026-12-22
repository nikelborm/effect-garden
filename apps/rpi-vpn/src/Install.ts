import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'

import type { Paths } from './Config.ts'
import { RpiVpnError } from './Errors.ts'
import { findInPath, runCaptureOrEcho, runInheritChecked } from './Process.ts'

// Install helpers: these only *navigate* the one-time system setup (apt repo,
// systemd units). Ongoing sing-box upgrades stay external (apt), and the
// manager only ever looks the binary up in PATH.

const SAGERNET_SOURCES = `Types: deb
URIs: https://deb.sagernet.org/
Suites: *
Components: *
Enabled: yes
Signed-By: /etc/apt/keyrings/sagernet.asc
`

export const installSingBox = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  yield* Effect.logInfo(
    'installing sing-box from the official SagerNet APT repository (sudo, interactive)',
  )
  yield* runInheritChecked('sudo', ['mkdir', '-p', '/etc/apt/keyrings'])
  yield* runInheritChecked('sudo', [
    'curl',
    '-fsSL',
    'https://sing-box.app/gpg.key',
    '-o',
    '/etc/apt/keyrings/sagernet.asc',
  ])
  yield* runInheritChecked('sudo', [
    'chmod',
    'a+r',
    '/etc/apt/keyrings/sagernet.asc',
  ])
  const sourcesTmp = '/tmp/rpi-vpn-sagernet.sources'
  yield* fs.writeFileString(sourcesTmp, SAGERNET_SOURCES)
  yield* runInheritChecked('sudo', [
    'cp',
    sourcesTmp,
    '/etc/apt/sources.list.d/sagernet.sources',
  ])
  yield* runInheritChecked('sudo', ['apt-get', 'update'])
  yield* runInheritChecked('sudo', [
    'apt-get',
    'install',
    '-y',
    'sing-box',
    'nftables',
  ])
  // The stock unit reads /etc/sing-box/config.json; ours is manager-owned.
  yield* runCaptureOrEcho('sudo', [
    'systemctl',
    'disable',
    '--now',
    'sing-box.service',
  ])
  const found = yield* findInPath('sing-box')
  if (Option.isNone(found))
    return yield* new RpiVpnError({
      message: 'sing-box still not in PATH after install',
    })
  const version = yield* runCaptureOrEcho(found.value, ['version'])
  yield* Effect.logInfo(`sing-box installed: ${version.stdout.split('\n')[0]}`)
})

const managerUnit = (paths: Paths): string => `[Unit]
Description=rpi-vpn manager (subscription updates + sing-box supervision)
After=network-online.target rpi-vpn-killswitch.service
Wants=network-online.target
Requires=rpi-vpn-killswitch.service

[Service]
Type=simple
Environment=RPI_VPN_CONFIG=${paths.configFile}
Environment=RPI_VPN_STATE_DIR=${paths.stateDir}
WorkingDirectory=${paths.projectDir}
ExecStart=${process.execPath} run ${paths.projectDir}/src/main.ts daemon
Restart=on-failure
RestartSec=5s
KillMode=process

[Install]
WantedBy=multi-user.target
`

const killSwitchUnit = (paths: Paths): string => `[Unit]
Description=rpi-vpn fail-closed kill-switch (boot application)
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=RPI_VPN_CONFIG=${paths.configFile}
Environment=RPI_VPN_STATE_DIR=${paths.stateDir}
WorkingDirectory=${paths.projectDir}
ExecStart=${process.execPath} run ${paths.projectDir}/src/main.ts killswitch apply-boot

[Install]
WantedBy=multi-user.target
`

export const installSystemd = (paths: Paths) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const singBox = yield* findInPath('sing-box')
    if (Option.isNone(singBox))
      return yield* new RpiVpnError({
        message:
          'sing-box not in PATH yet — run `rpi-vpn install sing-box` first',
      })
    yield* Effect.logInfo('installing systemd units (sudo, interactive)')
    yield* runInheritChecked('sudo', [
      'mkdir',
      '-p',
      '/etc/rpi-vpn',
      paths.stateDir,
    ])
    if (paths.configFile === '/etc/rpi-vpn/config.json') {
      if (!(yield* fs.exists(paths.configFile))) {
        const example = yield* fs.readFileString(
          `${paths.projectDir}/config.example.json`,
        )
        yield* fs.writeFileString('/tmp/rpi-vpn-config.json', example)
        yield* runInheritChecked('sudo', [
          'cp',
          '/tmp/rpi-vpn-config.json',
          paths.configFile,
        ])
        yield* Effect.logInfo(
          `installed default config to ${paths.configFile} — review it before first start`,
        )
      } else
        yield* Effect.logInfo(`keeping existing config ${paths.configFile}`)
    }
    const uid = yield* runCaptureOrEcho('id', ['-u', 'sing-box'])
    if (uid.code === 0)
      yield* runInheritChecked('sudo', [
        'chown',
        'sing-box:sing-box',
        paths.stateDir,
      ])
    const managerTmp = '/tmp/rpi-vpn.service'
    const killSwitchTmp = '/tmp/rpi-vpn-killswitch.service'
    yield* fs.writeFileString(managerTmp, managerUnit(paths))
    yield* fs.writeFileString(killSwitchTmp, killSwitchUnit(paths))
    yield* runInheritChecked('sudo', [
      'cp',
      managerTmp,
      '/etc/systemd/system/rpi-vpn.service',
    ])
    yield* runInheritChecked('sudo', [
      'cp',
      killSwitchTmp,
      '/etc/systemd/system/rpi-vpn-killswitch.service',
    ])
    yield* runInheritChecked('sudo', ['systemctl', 'daemon-reload'])
    yield* runInheritChecked('sudo', [
      'systemctl',
      'enable',
      'rpi-vpn-killswitch.service',
    ])
    const urlFile = `${paths.stateDir}/subscription.url`
    if (yield* fs.exists(urlFile))
      yield* Effect.logInfo(
        'units installed and kill-switch enabled. Start the manager with: sudo systemctl enable --now rpi-vpn',
      )
    else
      yield* Effect.logInfo(
        `units installed, but no subscription URL yet. Create it (never commit it):\n` +
          `  printf '%s' 'YOUR_SUBSCRIPTION_URL' | sudo tee ${urlFile} >/dev/null\n` +
          `  sudo chmod 600 ${urlFile}\n` +
          `then: sudo ${process.execPath} run ${paths.projectDir}/src/main.ts update\n` +
          `then: sudo systemctl enable --now rpi-vpn`,
      )
  })
