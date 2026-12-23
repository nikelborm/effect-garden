import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'

import {
  HOME_ENV_NAME,
  RPI_VPN_CONFIG_ENV_NAME,
  RPI_VPN_STATE_DIR_ENV_NAME,
} from './constants.ts'

// Every filesystem path the commands render, joined in this one place with
// the `effect/Path` service. Callers yield the bundled `Paths` once and read
// named fields instead of hand-joining `${dir}/file` strings at each site.
// File names and other components (unit names, targets, the sing-box
// binary/user names, temp-file staging fragments) are defined here too and
// exposed as fields, so no filename literals live at call sites.
//
// Path resolution reads the environment through `effect/Config` instead of
// `process.env`: bracket access (`env[HOME_ENV_NAME]`) is required by
// `noPropertyAccessFromIndexSignature`, but Biome's `useLiteralKeys`
// rejects it, and the two `next-line` suppressions cannot stack. Config
// sidesteps the conflict; it makes resolution Effectful, and the layer
// construction is where it runs (once per command invocation).
export class Paths extends Context.Service<Paths, PathsValue>()(
  '@evadev/rpi-vpn/Paths',
) {
  static readonly layer = (overrides?: PathsOverrides) =>
    Layer.effect(
      this,
      Effect.gen(function* () {
        const path = yield* Path.Path
        const currentProcessRunsAsRoot = process.getuid?.() === 0
        const homeDirPath = yield* Config.withDefault(
          Config.String(HOME_ENV_NAME),
          '/root',
        )
        const configFilePathEnvOption = yield* Config.option(
          Config.String(RPI_VPN_CONFIG_ENV_NAME),
        )
        const stateDirPathEnvOption = yield* Config.option(
          Config.String(RPI_VPN_STATE_DIR_ENV_NAME),
        )
        const rpiVpnDirName = 'rpi-vpn'
        const configFileName = 'config.json'
        const mainTsFileName = 'main.ts'
        const exampleConfigFileName = 'config.example.json'
        const enabledFileName = 'enabled'
        const singBoxConfigFileName = 'sing-box.json'
        const singBoxPidFileName = 'sing-box.pid'
        const runningHashFileName = 'running.hash'
        const desiredHashFileName = 'desired.hash'
        const cacheDbFileName = 'cache.db'
        const lastUpdateFileName = 'last-update.json'
        const subscriptionUrlFileName = 'subscription.url'
        const subscriptionTxtFileName = 'subscription.txt'
        const killSwitchActiveFileName = 'killswitch.active'
        const killSwitchHashFileName = 'killswitch.hash'
        const killSwitchNftFileName = 'killswitch.nft'
        const sagernetKeyFileName = 'sagernet.asc'
        const sagernetSourcesFileName = 'sagernet.sources'
        const managerUnitFileName = 'rpi-vpn.service'
        const killSwitchUnitFileName = 'rpi-vpn-killswitch.service'
        const singBoxUnitName = 'rpi-vpn-singbox.service'
        const stockSingBoxUnitName = 'sing-box.service'
        const networkOnlineTargetName = 'network-online.target'
        const networkPreTargetName = 'network-pre.target'
        const multiUserTargetName = 'multi-user.target'
        const singBoxBinaryFileName = 'sing-box'
        const singBoxUserName = 'sing-box'
        const sagernetSourcesTempFilePrefix = 'rpi-vpn-sagernet-'
        const sagernetSourcesTempFileSuffix = '.sources'
        const configTempFilePrefix = 'rpi-vpn-config-'
        const configTempFileSuffix = '.json'
        const managerUnitTempFilePrefix = 'rpi-vpn-manager-'
        const killSwitchUnitTempFilePrefix = 'rpi-vpn-killswitch-'
        const serviceTempFileSuffix = '.service'
        const systemConfigDirPath = path.join('/etc', rpiVpnDirName)
        const rootConfigFilePath = path.join(
          systemConfigDirPath,
          configFileName,
        )
        const configFilePath =
          overrides?.configFilePath ??
          Option.getOrUndefined(configFilePathEnvOption) ??
          (currentProcessRunsAsRoot
            ? rootConfigFilePath
            : path.join(homeDirPath, '.config', rpiVpnDirName, configFileName))
        const stateDirPath =
          overrides?.stateDirPath ??
          Option.getOrUndefined(stateDirPathEnvOption) ??
          (currentProcessRunsAsRoot
            ? path.join('/var', 'lib', rpiVpnDirName)
            : path.join(homeDirPath, '.local', 'state', rpiVpnDirName))
        const projectDirPath =
          overrides?.projectDirPath ?? path.join(import.meta.dir, '..')
        const aptKeyringsDirPath = path.join('/etc', 'apt', 'keyrings')
        const aptSourcesListDirPath = path.join('/etc', 'apt', 'sources.list.d')
        const systemdSystemDirPath = path.join('/etc', 'systemd', 'system')
        return {
          configFilePath,
          configDirPath: path.dirname(configFilePath),
          configFileName,
          stateDirPath,
          projectDirPath,
          mainTsPath: path.join(projectDirPath, 'src', mainTsFileName),
          mainTsFileName,
          exampleConfigFilePath: path.join(
            projectDirPath,
            exampleConfigFileName,
          ),
          exampleConfigFileName,
          enabledFilePath: path.join(stateDirPath, enabledFileName),
          enabledFileName,
          singBoxConfigFilePath: path.join(stateDirPath, singBoxConfigFileName),
          singBoxConfigFileName,
          singBoxPidFilePath: path.join(stateDirPath, singBoxPidFileName),
          singBoxPidFileName,
          runningHashFilePath: path.join(stateDirPath, runningHashFileName),
          runningHashFileName,
          desiredHashFilePath: path.join(stateDirPath, desiredHashFileName),
          desiredHashFileName,
          cacheDbFilePath: path.join(stateDirPath, cacheDbFileName),
          cacheDbFileName,
          lastUpdateFilePath: path.join(stateDirPath, lastUpdateFileName),
          lastUpdateFileName,
          subscriptionUrlFilePath: path.join(
            stateDirPath,
            subscriptionUrlFileName,
          ),
          subscriptionUrlFileName,
          subscriptionTxtFilePath: path.join(
            stateDirPath,
            subscriptionTxtFileName,
          ),
          subscriptionTxtFileName,
          killSwitchActiveFilePath: path.join(
            stateDirPath,
            killSwitchActiveFileName,
          ),
          killSwitchActiveFileName,
          killSwitchHashFilePath: path.join(
            stateDirPath,
            killSwitchHashFileName,
          ),
          killSwitchHashFileName,
          killSwitchNftFilePath: path.join(stateDirPath, killSwitchNftFileName),
          killSwitchNftFileName,
          systemConfigDirPath,
          rootConfigFilePath,
          aptKeyringsDirPath,
          sagernetKeyFilePath: path.join(
            aptKeyringsDirPath,
            sagernetKeyFileName,
          ),
          sagernetKeyFileName,
          aptSourcesListDirPath,
          sagernetSourcesFilePath: path.join(
            aptSourcesListDirPath,
            sagernetSourcesFileName,
          ),
          sagernetSourcesFileName,
          systemdSystemDirPath,
          managerUnitFilePath: path.join(
            systemdSystemDirPath,
            managerUnitFileName,
          ),
          managerUnitFileName,
          killSwitchUnitFilePath: path.join(
            systemdSystemDirPath,
            killSwitchUnitFileName,
          ),
          killSwitchUnitFileName,
          singBoxUnitName,
          stockSingBoxUnitName,
          networkOnlineTargetName,
          networkPreTargetName,
          multiUserTargetName,
          singBoxBinaryFileName,
          singBoxUserName,
          sagernetSourcesTempFilePrefix,
          sagernetSourcesTempFileSuffix,
          configTempFilePrefix,
          configTempFileSuffix,
          managerUnitTempFilePrefix,
          killSwitchUnitTempFilePrefix,
          serviceTempFileSuffix,
          tunInterfacePath: (tunInterfaceName: string) =>
            path.join('/sys', 'class', 'net', tunInterfaceName),
          inPath: (parentDirPath: string, childName: string) =>
            path.join(parentDirPath, childName),
        }
      }),
    )
}

export interface PathsValue {
  readonly configFilePath: string
  readonly configDirPath: string
  readonly configFileName: string
  readonly stateDirPath: string
  readonly projectDirPath: string
  readonly mainTsPath: string
  readonly mainTsFileName: string
  readonly exampleConfigFilePath: string
  readonly exampleConfigFileName: string
  readonly enabledFilePath: string
  readonly enabledFileName: string
  readonly singBoxConfigFilePath: string
  readonly singBoxConfigFileName: string
  readonly singBoxPidFilePath: string
  readonly singBoxPidFileName: string
  readonly runningHashFilePath: string
  readonly runningHashFileName: string
  readonly desiredHashFilePath: string
  readonly desiredHashFileName: string
  readonly cacheDbFilePath: string
  readonly cacheDbFileName: string
  readonly lastUpdateFilePath: string
  readonly lastUpdateFileName: string
  readonly subscriptionUrlFilePath: string
  readonly subscriptionUrlFileName: string
  readonly subscriptionTxtFilePath: string
  readonly subscriptionTxtFileName: string
  readonly killSwitchActiveFilePath: string
  readonly killSwitchActiveFileName: string
  readonly killSwitchHashFilePath: string
  readonly killSwitchHashFileName: string
  readonly killSwitchNftFilePath: string
  readonly killSwitchNftFileName: string
  readonly systemConfigDirPath: string
  readonly rootConfigFilePath: string
  readonly aptKeyringsDirPath: string
  readonly sagernetKeyFilePath: string
  readonly sagernetKeyFileName: string
  readonly aptSourcesListDirPath: string
  readonly sagernetSourcesFilePath: string
  readonly sagernetSourcesFileName: string
  readonly systemdSystemDirPath: string
  readonly managerUnitFilePath: string
  readonly managerUnitFileName: string
  readonly killSwitchUnitFilePath: string
  readonly killSwitchUnitFileName: string
  readonly singBoxUnitName: string
  readonly stockSingBoxUnitName: string
  readonly networkOnlineTargetName: string
  readonly networkPreTargetName: string
  readonly multiUserTargetName: string
  readonly singBoxBinaryFileName: string
  readonly singBoxUserName: string
  readonly sagernetSourcesTempFilePrefix: string
  readonly sagernetSourcesTempFileSuffix: string
  readonly configTempFilePrefix: string
  readonly configTempFileSuffix: string
  readonly managerUnitTempFilePrefix: string
  readonly killSwitchUnitTempFilePrefix: string
  readonly serviceTempFileSuffix: string
  readonly tunInterfacePath: (tunInterfaceName: string) => string
  readonly inPath: (parentDirPath: string, childName: string) => string
}

export interface PathsOverrides {
  readonly configFilePath?: string | undefined
  readonly stateDirPath?: string | undefined
  readonly projectDirPath?: string | undefined
}

// Small state files (hashes, markers, records) are read tolerantly
// everywhere: a missing file means the fallback, and surrounding
// whitespace/newline never matters.
export const readTrimmedFileOr = (filePath: string, fallbackFileContent = '') =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const untrimmedFileContent = yield* Effect.orElseSucceed(
      fs.readFileString(filePath),
      () => fallbackFileContent,
    )
    return untrimmedFileContent.trim()
  })
