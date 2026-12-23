import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'

import {
  RPI_VPN_CONFIG_ENV_NAME,
  RPI_VPN_STATE_DIR_ENV_NAME,
} from './constants.ts'
import type { PathsValue } from './Paths.ts'
import { Paths } from './Paths.ts'
import { findInPath, runCaptureOrEcho, runInheritChecked } from './Process.ts'

const method = fn`Install`

// Install helpers: these only *navigate* the one-time system setup (apt repo,
// systemd units). Ongoing sing-box upgrades stay external (apt), and the
// manager only ever looks the binary up in PATH.

export const { installSingBox } = method('installSingBox')(function* () {
  const {
    sagernetKeyFilePath,
    aptKeyringsDirPath,
    sagernetSourcesTempFilePrefix,
    sagernetSourcesTempFileSuffix,
    sagernetSourcesFilePath,
    singBoxBinaryFileName,
    stockSingBoxUnitName,
  } = yield* Paths
  const sagernetAptSourcesFileContent = `Types: deb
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
  yield* stageAndSudoCp(
    sagernetAptSourcesFileContent,
    sagernetSourcesFilePath,
    sagernetSourcesTempFilePrefix,
    sagernetSourcesTempFileSuffix,
  )
  yield* runInheritChecked`sudo apt-get update`
  yield* runInheritChecked`sudo apt-get install --yes ${singBoxBinaryFileName} nftables`
  // The stock unit reads /etc/sing-box/config.json; ours is manager-owned.
  yield* runCaptureOrEcho`sudo systemctl disable --now ${stockSingBoxUnitName}`
  const singBoxBinPathOption = yield* findInPath(singBoxBinaryFileName)
  if (Option.isNone(singBoxBinPathOption))
    return yield* InstallError.fromMessage`sing-box still not in PATH after install`
  const singBoxVersionCommandResult =
    yield* runCaptureOrEcho`${singBoxBinPathOption.value} version`
  yield* Effect.logInfo(
    `sing-box installed: ${singBoxVersionCommandResult.stdout.split('\n')[0]}`,
  )
}, Effect.scoped)

export const { installSystemd } = method('installSystemd')(function* () {
  const paths = yield* Paths
  const {
    singBoxBinaryFileName,
    systemConfigDirPath,
    stateDirPath,
    configFilePath,
    rootConfigFilePath,
    exampleConfigFilePath,
    configTempFilePrefix,
    configTempFileSuffix,
    singBoxUserName,
    managerUnitTempFilePrefix,
    serviceTempFileSuffix,
    killSwitchUnitTempFilePrefix,
    managerUnitFilePath,
    killSwitchUnitFilePath,
    killSwitchUnitFileName,
    subscriptionUrlFilePath,
    managerUnitFileName,
    mainTsPath,
  } = paths
  const fs = yield* FileSystem.FileSystem
  const singBoxBinPathOption = yield* findInPath(singBoxBinaryFileName)
  if (Option.isNone(singBoxBinPathOption))
    return yield* InstallError.fromMessage`sing-box not in PATH yet — run \`rpi-vpn install sing-box\` first`
  yield* Effect.logInfo('installing systemd units (sudo, interactive)')
  yield* runInheritChecked`sudo mkdir --parents ${systemConfigDirPath} ${stateDirPath}`
  if (configFilePath === rootConfigFilePath) {
    if (!(yield* fs.exists(configFilePath))) {
      const exampleConfigFileContent = yield* fs.readFileString(
        exampleConfigFilePath,
      )
      yield* stageAndSudoCp(
        exampleConfigFileContent,
        configFilePath,
        configTempFilePrefix,
        configTempFileSuffix,
      )
      yield* Effect.logInfo(
        `installed default config to ${configFilePath} — review it before first start`,
      )
    } else yield* Effect.logInfo(`keeping existing config ${configFilePath}`)
  }
  const singBoxUserIdCommandResult =
    yield* runCaptureOrEcho`id --user ${singBoxUserName}`
  if (singBoxUserIdCommandResult.code === 0)
    yield* runInheritChecked`sudo chown ${singBoxUserName}:${singBoxUserName} ${stateDirPath}`
  yield* stageAndSudoCp(
    renderUnit(paths, {
      description:
        'rpi-vpn manager (subscription updates + sing-box supervision)',
      relations: [
        `After=${paths.networkOnlineTargetName} ${paths.killSwitchUnitFileName}`,
        `Wants=${paths.networkOnlineTargetName}`,
        `Requires=${paths.killSwitchUnitFileName}`,
      ],
      type: 'simple',
      afterType: [],
      command: 'daemon',
      afterExec: ['Restart=on-failure', 'RestartSec=5s', 'KillMode=process'],
    }),
    managerUnitFilePath,
    managerUnitTempFilePrefix,
    serviceTempFileSuffix,
  )
  yield* stageAndSudoCp(
    renderUnit(paths, {
      description: 'rpi-vpn fail-closed kill-switch (boot application)',
      relations: [
        `Before=${paths.networkPreTargetName}`,
        `Wants=${paths.networkPreTargetName}`,
      ],
      type: 'oneshot',
      afterType: ['RemainAfterExit=yes'],
      command: 'killswitch apply-boot',
      afterExec: [],
    }),
    killSwitchUnitFilePath,
    killSwitchUnitTempFilePrefix,
    serviceTempFileSuffix,
  )
  yield* runInheritChecked`sudo systemctl daemon-reload`
  yield* runInheritChecked`sudo systemctl enable ${killSwitchUnitFileName}`
  if (yield* fs.exists(subscriptionUrlFilePath))
    yield* Effect.logInfo(
      `units installed and kill-switch enabled. Start the manager with: sudo systemctl enable --now ${managerUnitFileName}`,
    )
  else
    yield* Effect.logInfo(
      `units installed, but no subscription URL yet. Create it (never commit it):\n` +
        `  printf '%s' 'YOUR_SUBSCRIPTION_URL' | sudo tee ${subscriptionUrlFilePath} >/dev/null\n` +
        `  sudo chmod 600 ${subscriptionUrlFilePath}\n` +
        `then: sudo ${process.execPath} run ${mainTsPath} update\n` +
        `then: sudo systemctl enable --now ${managerUnitFileName}`,
    )
}, Effect.scoped)

export class InstallError extends TaggedMessageError<InstallError>()(
  'InstallError',
) {}

// Stage content in a scoped temp file, then install it with sudo cp: the
// temp must outlive the copy, hence the inner scope.
const { stageAndSudoCp } = method('stageAndSudoCp')(function* (
  stagedFileContent: string,
  destinationFilePath: string,
  tempFilePrefix: string,
  tempFileSuffix: string,
) {
  const fs = yield* FileSystem.FileSystem
  const stagedTempFilePath = yield* fs.makeTempFileScoped({
    prefix: tempFilePrefix,
    suffix: tempFileSuffix,
  })
  yield* fs.writeFileString(stagedTempFilePath, stagedFileContent)
  yield* runInheritChecked`sudo cp ${stagedTempFilePath} ${destinationFilePath}`
}, Effect.scoped)

// Both units share this skeleton; they differ in ordering relations, type,
// the lines around ExecStart, and the CLI command they run.
const renderUnit = (
  paths: PathsValue,
  unit: {
    readonly description: string
    readonly relations: ReadonlyArray<string>
    readonly type: string
    readonly afterType: ReadonlyArray<string>
    readonly command: string
    readonly afterExec: ReadonlyArray<string>
  },
): string =>
  [
    '[Unit]',
    `Description=${unit.description}`,
    ...unit.relations,
    '',
    '[Service]',
    `Type=${unit.type}`,
    ...unit.afterType,
    `Environment=${RPI_VPN_CONFIG_ENV_NAME}=${paths.configFilePath}`,
    `Environment=${RPI_VPN_STATE_DIR_ENV_NAME}=${paths.stateDirPath}`,
    `WorkingDirectory=${paths.projectDirPath}`,
    `ExecStart=${process.execPath} run ${paths.mainTsPath} ${unit.command}`,
    ...unit.afterExec,
    '',
    '[Install]',
    `WantedBy=${paths.multiUserTargetName}`,
    '',
  ].join('\n')
