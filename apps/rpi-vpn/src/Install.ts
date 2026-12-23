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
  const {
    sagernetKeyFilePath,
    aptKeyringsDirPath,
    sagernetSourcesTmpPrefix,
    sagernetSourcesTmpSuffix,
    sagernetSourcesFilePath,
    singBoxBinaryName,
    stockSingBoxUnitName,
  } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const sagernetSources = `Types: deb
URIs: https://deb.sagernet.org/
Suites: *
Components: *
Enabled: yes
Signed-By: ${sagernetKeyFilePath}
`
  yield* Effect.logInfo(
    'installing sing-box from the official SagerNet APT repository (sudo, interactive)',
  )
  yield* runInheritChecked`sudo mkdir --parents ${aptKeyringsDirPath}`
  yield* runInheritChecked`sudo curl --fail --silent --show-error --location https://sing-box.app/gpg.key --output ${sagernetKeyFilePath}`
  yield* runInheritChecked`sudo chmod a+r ${sagernetKeyFilePath}`
  const sourcesTmp = yield* fs.makeTempFileScoped({
    prefix: sagernetSourcesTmpPrefix,
    suffix: sagernetSourcesTmpSuffix,
  })
  yield* fs.writeFileString(sourcesTmp, sagernetSources)
  yield* runInheritChecked`sudo cp ${sourcesTmp} ${sagernetSourcesFilePath}`
  yield* runInheritChecked`sudo apt-get update`
  yield* runInheritChecked`sudo apt-get install --yes ${singBoxBinaryName} nftables`
  // The stock unit reads /etc/sing-box/config.json; ours is manager-owned.
  yield* runCaptureOrEcho`sudo systemctl disable --now ${stockSingBoxUnitName}`
  const found = yield* findInPath(singBoxBinaryName)
  if (Option.isNone(found))
    return yield* InstallError.fromMessage`sing-box still not in PATH after install`
  const version = yield* runCaptureOrEcho`${found.value} version`
  yield* Effect.logInfo(`sing-box installed: ${version.stdout.split('\n')[0]}`)
}, Effect.scoped)

const managerUnit = Effect.gen(function* () {
  const {
    networkOnlineTargetName,
    killSwitchUnitName,
    configFilePath,
    stateDirPath,
    projectDirPath,
    mainTsPath,
    multiUserTargetName,
  } = yield* Paths
  return `[Unit]
Description=rpi-vpn manager (subscription updates + sing-box supervision)
After=${networkOnlineTargetName} ${killSwitchUnitName}
Wants=${networkOnlineTargetName}
Requires=${killSwitchUnitName}

[Service]
Type=simple
Environment=${RPI_VPN_CONFIG_ENV_NAME}=${configFilePath}
Environment=${RPI_VPN_STATE_DIR_ENV_NAME}=${stateDirPath}
WorkingDirectory=${projectDirPath}
ExecStart=${process.execPath} run ${mainTsPath} daemon
Restart=on-failure
RestartSec=5s
KillMode=process

[Install]
WantedBy=${multiUserTargetName}
`
})

const killSwitchUnit = Effect.gen(function* () {
  const {
    networkPreTargetName,
    configFilePath,
    stateDirPath,
    projectDirPath,
    mainTsPath,
    multiUserTargetName,
  } = yield* Paths
  return `[Unit]
Description=rpi-vpn fail-closed kill-switch (boot application)
Before=${networkPreTargetName}
Wants=${networkPreTargetName}

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=${RPI_VPN_CONFIG_ENV_NAME}=${configFilePath}
Environment=${RPI_VPN_STATE_DIR_ENV_NAME}=${stateDirPath}
WorkingDirectory=${projectDirPath}
ExecStart=${process.execPath} run ${mainTsPath} killswitch apply-boot

[Install]
WantedBy=${multiUserTargetName}
`
})

export const { installSystemd } = method('installSystemd')(function* () {
  const {
    singBoxBinaryName,
    systemConfigDirPath,
    stateDirPath,
    configFilePath,
    rootConfigFilePath,
    exampleConfigFilePath,
    configTmpPrefix,
    configTmpSuffix,
    singBoxUserName,
    managerUnitTmpPrefix,
    serviceTmpSuffix,
    killSwitchUnitTmpPrefix,
    managerUnitFilePath,
    killSwitchUnitFilePath,
    killSwitchUnitName,
    subscriptionUrlFilePath,
    managerUnitName,
    mainTsPath,
  } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const singBox = yield* findInPath(singBoxBinaryName)
  if (Option.isNone(singBox))
    return yield* InstallError.fromMessage`sing-box not in PATH yet — run \`rpi-vpn install sing-box\` first`
  yield* Effect.logInfo('installing systemd units (sudo, interactive)')
  yield* runInheritChecked`sudo mkdir --parents ${systemConfigDirPath} ${stateDirPath}`
  if (configFilePath === rootConfigFilePath) {
    if (!(yield* fs.exists(configFilePath))) {
      const exampleConfigFileContent = yield* fs.readFileString(
        exampleConfigFilePath,
      )
      const configTmp = yield* fs.makeTempFileScoped({
        prefix: configTmpPrefix,
        suffix: configTmpSuffix,
      })
      yield* fs.writeFileString(configTmp, exampleConfigFileContent)
      yield* runInheritChecked`sudo cp ${configTmp} ${configFilePath}`
      yield* Effect.logInfo(
        `installed default config to ${configFilePath} — review it before first start`,
      )
    } else yield* Effect.logInfo(`keeping existing config ${configFilePath}`)
  }
  const uid = yield* runCaptureOrEcho`id --user ${singBoxUserName}`
  if (uid.code === 0)
    yield* runInheritChecked`sudo chown ${singBoxUserName}:${singBoxUserName} ${stateDirPath}`
  const managerTmp = yield* fs.makeTempFileScoped({
    prefix: managerUnitTmpPrefix,
    suffix: serviceTmpSuffix,
  })
  const killSwitchTmp = yield* fs.makeTempFileScoped({
    prefix: killSwitchUnitTmpPrefix,
    suffix: serviceTmpSuffix,
  })
  yield* fs.writeFileString(managerTmp, yield* managerUnit)
  yield* fs.writeFileString(killSwitchTmp, yield* killSwitchUnit)
  yield* runInheritChecked`sudo cp ${managerTmp} ${managerUnitFilePath}`
  yield* runInheritChecked`sudo cp ${killSwitchTmp} ${killSwitchUnitFilePath}`
  yield* runInheritChecked`sudo systemctl daemon-reload`
  yield* runInheritChecked`sudo systemctl enable ${killSwitchUnitName}`
  if (yield* fs.exists(subscriptionUrlFilePath))
    yield* Effect.logInfo(
      `units installed and kill-switch enabled. Start the manager with: sudo systemctl enable --now ${managerUnitName}`,
    )
  else
    yield* Effect.logInfo(
      `units installed, but no subscription URL yet. Create it (never commit it):\n` +
        `  printf '%s' 'YOUR_SUBSCRIPTION_URL' | sudo tee ${subscriptionUrlFilePath} >/dev/null\n` +
        `  sudo chmod 600 ${subscriptionUrlFilePath}\n` +
        `then: sudo ${process.execPath} run ${mainTsPath} update\n` +
        `then: sudo systemctl enable --now ${managerUnitName}`,
    )
}, Effect.scoped)
