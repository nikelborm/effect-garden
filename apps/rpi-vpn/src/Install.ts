import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'

import {
  RPI_VPN_CONFIG_ENV_NAME,
  RPI_VPN_STATE_DIR_ENV_NAME,
} from './constants.ts'
import { Paths } from './Paths.ts'
import { findInPath, runCaptureOrEcho, runInheritChecked } from './Process.ts'

const method = fn`Install`

export class InstallError extends TaggedMessageError<InstallError>()(
  'InstallError',
) {}

// Install helpers: these only *navigate* the one-time system setup (apt repo,
// systemd units). Ongoing sing-box upgrades stay external (apt), and the
// manager only ever looks the binary up in PATH.

export const { installSingBox } = method('installSingBox')(function* () {
  const paths = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const sagernetSources = `Types: deb
URIs: https://deb.sagernet.org/
Suites: *
Components: *
Enabled: yes
Signed-By: ${paths.sagernetKeyFilePath}
`
  yield* Effect.logInfo(
    'installing sing-box from the official SagerNet APT repository (sudo, interactive)',
  )
  yield* runInheritChecked`sudo mkdir --parents ${paths.aptKeyringsDirPath}`
  yield* runInheritChecked`sudo curl --fail --silent --show-error --location https://sing-box.app/gpg.key --output ${paths.sagernetKeyFilePath}`
  yield* runInheritChecked`sudo chmod a+r ${paths.sagernetKeyFilePath}`
  const sourcesTmp = yield* fs.makeTempFileScoped({
    prefix: paths.sagernetSourcesTmpPrefix,
    suffix: paths.sagernetSourcesTmpSuffix,
  })
  yield* fs.writeFileString(sourcesTmp, sagernetSources)
  yield* runInheritChecked`sudo cp ${sourcesTmp} ${paths.sagernetSourcesFilePath}`
  yield* runInheritChecked`sudo apt-get update`
  yield* runInheritChecked`sudo apt-get install --yes ${paths.singBoxBinaryName} nftables`
  // The stock unit reads /etc/sing-box/config.json; ours is manager-owned.
  yield* runCaptureOrEcho`sudo systemctl disable --now ${paths.stockSingBoxUnitName}`
  const found = yield* findInPath(paths.singBoxBinaryName)
  if (Option.isNone(found))
    return yield* InstallError.fromMessage`sing-box still not in PATH after install`
  const version = yield* runCaptureOrEcho`${found.value} version`
  yield* Effect.logInfo(`sing-box installed: ${version.stdout.split('\n')[0]}`)
}, Effect.scoped)

const managerUnit = Effect.gen(function* () {
  const paths = yield* Paths
  return `[Unit]
Description=rpi-vpn manager (subscription updates + sing-box supervision)
After=${paths.networkOnlineTargetName} ${paths.killSwitchUnitName}
Wants=${paths.networkOnlineTargetName}
Requires=${paths.killSwitchUnitName}

[Service]
Type=simple
Environment=${RPI_VPN_CONFIG_ENV_NAME}=${paths.configFilePath}
Environment=${RPI_VPN_STATE_DIR_ENV_NAME}=${paths.stateDirPath}
WorkingDirectory=${paths.projectDirPath}
ExecStart=${process.execPath} run ${paths.mainTsPath} daemon
Restart=on-failure
RestartSec=5s
KillMode=process

[Install]
WantedBy=${paths.multiUserTargetName}
`
})

const killSwitchUnit = Effect.gen(function* () {
  const paths = yield* Paths
  return `[Unit]
Description=rpi-vpn fail-closed kill-switch (boot application)
Before=${paths.networkPreTargetName}
Wants=${paths.networkPreTargetName}

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=${RPI_VPN_CONFIG_ENV_NAME}=${paths.configFilePath}
Environment=${RPI_VPN_STATE_DIR_ENV_NAME}=${paths.stateDirPath}
WorkingDirectory=${paths.projectDirPath}
ExecStart=${process.execPath} run ${paths.mainTsPath} killswitch apply-boot

[Install]
WantedBy=${paths.multiUserTargetName}
`
})

export const { installSystemd } = method('installSystemd')(function* () {
  const paths = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const singBox = yield* findInPath(paths.singBoxBinaryName)
  if (Option.isNone(singBox))
    return yield* InstallError.fromMessage`sing-box not in PATH yet — run \`rpi-vpn install sing-box\` first`
  yield* Effect.logInfo('installing systemd units (sudo, interactive)')
  yield* runInheritChecked`sudo mkdir --parents ${paths.systemConfigDirPath} ${paths.stateDirPath}`
  if (paths.configFilePath === paths.rootConfigFilePath) {
    if (!(yield* fs.exists(paths.configFilePath))) {
      const exampleConfigFileContent = yield* fs.readFileString(
        paths.exampleConfigFilePath,
      )
      const configTmp = yield* fs.makeTempFileScoped({
        prefix: paths.configTmpPrefix,
        suffix: paths.configTmpSuffix,
      })
      yield* fs.writeFileString(configTmp, exampleConfigFileContent)
      yield* runInheritChecked`sudo cp ${configTmp} ${paths.configFilePath}`
      yield* Effect.logInfo(
        `installed default config to ${paths.configFilePath} — review it before first start`,
      )
    } else
      yield* Effect.logInfo(`keeping existing config ${paths.configFilePath}`)
  }
  const uid = yield* runCaptureOrEcho`id --user ${paths.singBoxUserName}`
  if (uid.code === 0)
    yield* runInheritChecked`sudo chown ${paths.singBoxUserName}:${paths.singBoxUserName} ${paths.stateDirPath}`
  const managerTmp = yield* fs.makeTempFileScoped({
    prefix: paths.managerUnitTmpPrefix,
    suffix: paths.serviceTmpSuffix,
  })
  const killSwitchTmp = yield* fs.makeTempFileScoped({
    prefix: paths.killSwitchUnitTmpPrefix,
    suffix: paths.serviceTmpSuffix,
  })
  yield* fs.writeFileString(managerTmp, yield* managerUnit)
  yield* fs.writeFileString(killSwitchTmp, yield* killSwitchUnit)
  yield* runInheritChecked`sudo cp ${managerTmp} ${paths.managerUnitFilePath}`
  yield* runInheritChecked`sudo cp ${killSwitchTmp} ${paths.killSwitchUnitFilePath}`
  yield* runInheritChecked`sudo systemctl daemon-reload`
  yield* runInheritChecked`sudo systemctl enable ${paths.killSwitchUnitName}`
  const urlFile = paths.subscriptionUrlFilePath
  if (yield* fs.exists(urlFile))
    yield* Effect.logInfo(
      `units installed and kill-switch enabled. Start the manager with: sudo systemctl enable --now ${paths.managerUnitName}`,
    )
  else
    yield* Effect.logInfo(
      `units installed, but no subscription URL yet. Create it (never commit it):\n` +
        `  printf '%s' 'YOUR_SUBSCRIPTION_URL' | sudo tee ${urlFile} >/dev/null\n` +
        `  sudo chmod 600 ${urlFile}\n` +
        `then: sudo ${process.execPath} run ${paths.mainTsPath} update\n` +
        `then: sudo systemctl enable --now ${paths.managerUnitName}`,
    )
}, Effect.scoped)
