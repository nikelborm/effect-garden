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

export interface PathsOverrides {
  readonly configFilePath?: string | undefined
  readonly stateDirPath?: string | undefined
  readonly projectDirPath?: string | undefined
}

export interface PathsValue {
  readonly configFilePath: string
  readonly configDirPath: string
  readonly configFileName: string
  readonly stateDirPath: string
  readonly projectDirPath: string
  readonly mainTsPath: string
  readonly mainTsName: string
  readonly exampleConfigFilePath: string
  readonly exampleConfigFileName: string
  readonly enabledFilePath: string
  readonly enabledName: string
  readonly singBoxConfigFilePath: string
  readonly singBoxConfigName: string
  readonly singBoxPidFilePath: string
  readonly singBoxPidName: string
  readonly runningHashFilePath: string
  readonly runningHashName: string
  readonly desiredHashFilePath: string
  readonly desiredHashName: string
  readonly cacheDbFilePath: string
  readonly cacheDbName: string
  readonly lastUpdateFilePath: string
  readonly lastUpdateName: string
  readonly subscriptionUrlFilePath: string
  readonly subscriptionUrlName: string
  readonly subscriptionTxtFilePath: string
  readonly subscriptionTxtName: string
  readonly killSwitchActiveFilePath: string
  readonly killSwitchActiveName: string
  readonly killSwitchHashFilePath: string
  readonly killSwitchHashName: string
  readonly killSwitchNftFilePath: string
  readonly killSwitchNftName: string
  readonly systemConfigDirPath: string
  readonly rootConfigFilePath: string
  readonly aptKeyringsDirPath: string
  readonly sagernetKeyFilePath: string
  readonly sagernetKeyName: string
  readonly aptSourcesListDirPath: string
  readonly sagernetSourcesFilePath: string
  readonly sagernetSourcesName: string
  readonly systemdSystemDirPath: string
  readonly managerUnitFilePath: string
  readonly managerUnitName: string
  readonly killSwitchUnitFilePath: string
  readonly killSwitchUnitName: string
  readonly singBoxUnitName: string
  readonly stockSingBoxUnitName: string
  readonly networkOnlineTargetName: string
  readonly networkPreTargetName: string
  readonly multiUserTargetName: string
  readonly singBoxBinaryName: string
  readonly singBoxUserName: string
  readonly sagernetSourcesTmpPrefix: string
  readonly sagernetSourcesTmpSuffix: string
  readonly configTmpPrefix: string
  readonly configTmpSuffix: string
  readonly managerUnitTmpPrefix: string
  readonly killSwitchUnitTmpPrefix: string
  readonly serviceTmpSuffix: string
  readonly tunInterfacePath: (name: string) => string
  readonly inPath: (dir: string, name: string) => string
}

export class Paths extends Context.Service<Paths, PathsValue>()(
  '@evadev/rpi-vpn/Paths',
) {
  static readonly layer = (overrides?: PathsOverrides) =>
    Layer.effect(
      this,
      Effect.gen(function* () {
        const path = yield* Path.Path
        const isRoot = process.getuid?.() === 0
        const home = yield* Config.withDefault(
          Config.String(HOME_ENV_NAME),
          '/root',
        )
        const configEnv = yield* Config.option(
          Config.String(RPI_VPN_CONFIG_ENV_NAME),
        )
        const stateDirEnv = yield* Config.option(
          Config.String(RPI_VPN_STATE_DIR_ENV_NAME),
        )
        const rpiVpnName = 'rpi-vpn'
        const configFileName = 'config.json'
        const mainTsName = 'main.ts'
        const exampleConfigFileName = 'config.example.json'
        const enabledName = 'enabled'
        const singBoxConfigName = 'sing-box.json'
        const singBoxPidName = 'sing-box.pid'
        const runningHashName = 'running.hash'
        const desiredHashName = 'desired.hash'
        const cacheDbName = 'cache.db'
        const lastUpdateName = 'last-update.json'
        const subscriptionUrlName = 'subscription.url'
        const subscriptionTxtName = 'subscription.txt'
        const killSwitchActiveName = 'killswitch.active'
        const killSwitchHashName = 'killswitch.hash'
        const killSwitchNftName = 'killswitch.nft'
        const sagernetKeyName = 'sagernet.asc'
        const sagernetSourcesName = 'sagernet.sources'
        const managerUnitName = 'rpi-vpn.service'
        const killSwitchUnitName = 'rpi-vpn-killswitch.service'
        const singBoxUnitName = 'rpi-vpn-singbox.service'
        const stockSingBoxUnitName = 'sing-box.service'
        const networkOnlineTargetName = 'network-online.target'
        const networkPreTargetName = 'network-pre.target'
        const multiUserTargetName = 'multi-user.target'
        const singBoxBinaryName = 'sing-box'
        const singBoxUserName = 'sing-box'
        const sagernetSourcesTmpPrefix = 'rpi-vpn-sagernet-'
        const sagernetSourcesTmpSuffix = '.sources'
        const configTmpPrefix = 'rpi-vpn-config-'
        const configTmpSuffix = '.json'
        const managerUnitTmpPrefix = 'rpi-vpn-manager-'
        const killSwitchUnitTmpPrefix = 'rpi-vpn-killswitch-'
        const serviceTmpSuffix = '.service'
        const systemConfigDirPath = path.join('/etc', rpiVpnName)
        const rootConfigFilePath = path.join(
          systemConfigDirPath,
          configFileName,
        )
        const configFilePath =
          overrides?.configFilePath ??
          Option.getOrUndefined(configEnv) ??
          (isRoot
            ? rootConfigFilePath
            : path.join(home, '.config', rpiVpnName, configFileName))
        const stateDirPath =
          overrides?.stateDirPath ??
          Option.getOrUndefined(stateDirEnv) ??
          (isRoot
            ? path.join('/var', 'lib', rpiVpnName)
            : path.join(home, '.local', 'state', rpiVpnName))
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
          mainTsPath: path.join(projectDirPath, 'src', mainTsName),
          mainTsName,
          exampleConfigFilePath: path.join(
            projectDirPath,
            exampleConfigFileName,
          ),
          exampleConfigFileName,
          enabledFilePath: path.join(stateDirPath, enabledName),
          enabledName,
          singBoxConfigFilePath: path.join(stateDirPath, singBoxConfigName),
          singBoxConfigName,
          singBoxPidFilePath: path.join(stateDirPath, singBoxPidName),
          singBoxPidName,
          runningHashFilePath: path.join(stateDirPath, runningHashName),
          runningHashName,
          desiredHashFilePath: path.join(stateDirPath, desiredHashName),
          desiredHashName,
          cacheDbFilePath: path.join(stateDirPath, cacheDbName),
          cacheDbName,
          lastUpdateFilePath: path.join(stateDirPath, lastUpdateName),
          lastUpdateName,
          subscriptionUrlFilePath: path.join(stateDirPath, subscriptionUrlName),
          subscriptionUrlName,
          subscriptionTxtFilePath: path.join(stateDirPath, subscriptionTxtName),
          subscriptionTxtName,
          killSwitchActiveFilePath: path.join(
            stateDirPath,
            killSwitchActiveName,
          ),
          killSwitchActiveName,
          killSwitchHashFilePath: path.join(stateDirPath, killSwitchHashName),
          killSwitchHashName,
          killSwitchNftFilePath: path.join(stateDirPath, killSwitchNftName),
          killSwitchNftName,
          systemConfigDirPath,
          rootConfigFilePath,
          aptKeyringsDirPath,
          sagernetKeyFilePath: path.join(aptKeyringsDirPath, sagernetKeyName),
          sagernetKeyName,
          aptSourcesListDirPath,
          sagernetSourcesFilePath: path.join(
            aptSourcesListDirPath,
            sagernetSourcesName,
          ),
          sagernetSourcesName,
          systemdSystemDirPath,
          managerUnitFilePath: path.join(systemdSystemDirPath, managerUnitName),
          managerUnitName,
          killSwitchUnitFilePath: path.join(
            systemdSystemDirPath,
            killSwitchUnitName,
          ),
          killSwitchUnitName,
          singBoxUnitName,
          stockSingBoxUnitName,
          networkOnlineTargetName,
          networkPreTargetName,
          multiUserTargetName,
          singBoxBinaryName,
          singBoxUserName,
          sagernetSourcesTmpPrefix,
          sagernetSourcesTmpSuffix,
          configTmpPrefix,
          configTmpSuffix,
          managerUnitTmpPrefix,
          killSwitchUnitTmpPrefix,
          serviceTmpSuffix,
          tunInterfacePath: (name: string) =>
            path.join('/sys', 'class', 'net', name),
          inPath: (dir: string, name: string) => path.join(dir, name),
        }
      }),
    )
}

// Small state files (hashes, markers, records) are read tolerantly
// everywhere: a missing file means the fallback, and surrounding
// whitespace/newline never matters.
export const readTrimmedFileOr = (filePath: string, fallback = '') =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const content = yield* Effect.orElseSucceed(
      fs.readFileString(filePath),
      () => fallback,
    )
    return content.trim()
  })
