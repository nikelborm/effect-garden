import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import { ConfigFile, ProjectDir, StateDir } from './Config.ts'
import { findInPath, runCaptureOrEcho, runInheritChecked } from './Process.ts'

export class InstallError extends Schema.TaggedError<
  InstallError,
  { readonly brand: unique symbol }
>()('InstallError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    InstallError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    InstallError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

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
  const sourcesTmp = yield* fs.makeTempFileScoped({
    prefix: 'rpi-vpn-sagernet-',
    suffix: '.sources',
  })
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
    return yield* InstallError.make({
      message: 'sing-box still not in PATH after install',
    })
  const version = yield* runCaptureOrEcho(found.value, ['version'])
  yield* Effect.logInfo(`sing-box installed: ${version.stdout.split('\n')[0]}`)
}).pipe(Effect.scoped)

const managerUnit = Effect.gen(function* () {
  const configFile = yield* ConfigFile
  const stateDir = yield* StateDir
  const projectDir = yield* ProjectDir
  return `[Unit]
Description=rpi-vpn manager (subscription updates + sing-box supervision)
After=network-online.target rpi-vpn-killswitch.service
Wants=network-online.target
Requires=rpi-vpn-killswitch.service

[Service]
Type=simple
Environment=RPI_VPN_CONFIG=${configFile}
Environment=RPI_VPN_STATE_DIR=${stateDir}
WorkingDirectory=${projectDir}
ExecStart=${process.execPath} run ${projectDir}/src/main.ts daemon
Restart=on-failure
RestartSec=5s
KillMode=process

[Install]
WantedBy=multi-user.target
`
})

const killSwitchUnit = Effect.gen(function* () {
  const configFile = yield* ConfigFile
  const stateDir = yield* StateDir
  const projectDir = yield* ProjectDir
  return `[Unit]
Description=rpi-vpn fail-closed kill-switch (boot application)
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=RPI_VPN_CONFIG=${configFile}
Environment=RPI_VPN_STATE_DIR=${stateDir}
WorkingDirectory=${projectDir}
ExecStart=${process.execPath} run ${projectDir}/src/main.ts killswitch apply-boot

[Install]
WantedBy=multi-user.target
`
})

export const installSystemd = Effect.gen(function* () {
  const configFile = yield* ConfigFile
  const stateDir = yield* StateDir
  const projectDir = yield* ProjectDir
  const fs = yield* FileSystem.FileSystem
  const singBox = yield* findInPath('sing-box')
  if (Option.isNone(singBox))
    return yield* InstallError.make({
      message:
        'sing-box not in PATH yet — run `rpi-vpn install sing-box` first',
    })
  yield* Effect.logInfo('installing systemd units (sudo, interactive)')
  yield* runInheritChecked('sudo', ['mkdir', '-p', '/etc/rpi-vpn', stateDir])
  if (configFile === '/etc/rpi-vpn/config.json') {
    if (!(yield* fs.exists(configFile))) {
      const example = yield* fs.readFileString(
        `${projectDir}/config.example.json`,
      )
      const configTmp = yield* fs.makeTempFileScoped({
        prefix: 'rpi-vpn-config-',
        suffix: '.json',
      })
      yield* fs.writeFileString(configTmp, example)
      yield* runInheritChecked('sudo', ['cp', configTmp, configFile])
      yield* Effect.logInfo(
        `installed default config to ${configFile} — review it before first start`,
      )
    } else yield* Effect.logInfo(`keeping existing config ${configFile}`)
  }
  const uid = yield* runCaptureOrEcho('id', ['-u', 'sing-box'])
  if (uid.code === 0)
    yield* runInheritChecked('sudo', ['chown', 'sing-box:sing-box', stateDir])
  const managerTmp = yield* fs.makeTempFileScoped({
    prefix: 'rpi-vpn-manager-',
    suffix: '.service',
  })
  const killSwitchTmp = yield* fs.makeTempFileScoped({
    prefix: 'rpi-vpn-killswitch-',
    suffix: '.service',
  })
  yield* fs.writeFileString(managerTmp, yield* managerUnit)
  yield* fs.writeFileString(killSwitchTmp, yield* killSwitchUnit)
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
  const urlFile = `${stateDir}/subscription.url`
  if (yield* fs.exists(urlFile))
    yield* Effect.logInfo(
      'units installed and kill-switch enabled. Start the manager with: sudo systemctl enable --now rpi-vpn',
    )
  else
    yield* Effect.logInfo(
      `units installed, but no subscription URL yet. Create it (never commit it):\n` +
        `  printf '%s' 'YOUR_SUBSCRIPTION_URL' | sudo tee ${urlFile} >/dev/null\n` +
        `  sudo chmod 600 ${urlFile}\n` +
        `then: sudo ${process.execPath} run ${projectDir}/src/main.ts update\n` +
        `then: sudo systemctl enable --now rpi-vpn`,
    )
}).pipe(Effect.scoped)
