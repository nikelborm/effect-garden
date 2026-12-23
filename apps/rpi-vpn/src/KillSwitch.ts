import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'

import type { UserConfig } from './Config.ts'
import { sha256Hex } from './Hash.ts'
import { Paths, readTrimmedFileOr } from './Paths.ts'
import { runCapture, runCaptureOrEcho } from './Process.ts'

const method = fn`KillSwitch`

export const { applyKillSwitch } = method('applyKillSwitch')(function* (
  config: UserConfig,
  outbounds: ReadonlyArray<{ readonly server: string }>,
) {
  const {
    killSwitchHashFilePath,
    stateDirPath,
    killSwitchNftFilePath,
    killSwitchActiveFilePath,
  } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const singBoxUserUid = yield* getSingBoxUserUid(config)
  const renderedKillSwitchNftScript = renderKillSwitch(
    config,
    outbounds,
    singBoxUserUid,
  )
  const killSwitchNftScriptHash = yield* sha256Hex(renderedKillSwitchNftScript)
  if (
    (yield* readTrimmedFileOr(killSwitchHashFilePath)) ===
    killSwitchNftScriptHash
  )
    return

  yield* fs.makeDirectory(stateDirPath, { recursive: true })
  yield* fs.writeFileString(killSwitchNftFilePath, renderedKillSwitchNftScript)
  // Replace the whole table atomically-ish: delete (may not exist), then load.
  yield* runCaptureOrEcho`nft delete table inet rpi_vpn`
  const nftCheckCommandResult =
    yield* runCapture`nft --check --file ${killSwitchNftFilePath}`
  if (nftCheckCommandResult.code !== 0)
    return yield* KillSwitchError.fromMessage`nft check failed: ${nftCheckCommandResult.stderr.trim()}`
  const nftApplyCommandResult =
    yield* runCapture`nft --file ${killSwitchNftFilePath}`
  if (nftApplyCommandResult.code !== 0)
    return yield* KillSwitchError.fromMessage`nft apply failed: ${nftApplyCommandResult.stderr.trim()}`
  yield* fs.writeFileString(
    killSwitchHashFilePath,
    `${killSwitchNftScriptHash}\n`,
  )
  yield* fs.writeFileString(killSwitchActiveFilePath, '1\n')
  yield* Effect.logInfo(
    `kill-switch applied (hash ${killSwitchNftScriptHash.slice(0, 12)})`,
  )
})

export const removeKillSwitch = Effect.gen(function* () {
  const { killSwitchActiveFilePath, killSwitchHashFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const nftDeleteTableCommandResult =
    yield* runCapture`nft delete table inet rpi_vpn`
  if (nftDeleteTableCommandResult.code !== 0)
    yield* Effect.logWarning(
      `nft delete table exited ${nftDeleteTableCommandResult.code}: ${nftDeleteTableCommandResult.stderr.trim()}`,
    )
  yield* Effect.ignore(fs.remove(killSwitchActiveFilePath))
  yield* Effect.ignore(fs.remove(killSwitchHashFilePath))
})

export const killSwitchIsActive = Effect.gen(function* () {
  const { killSwitchActiveFilePath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  return yield* fs.exists(killSwitchActiveFilePath)
})

// Independent nftables fail-closed table. It intentionally does not depend
// on sing-box config semantics: it lives in the kernel, so it stays in
// effect if both sing-box and this manager die, and only an explicit
// `down`/`killswitch remove` (or reboot, covered by the boot unit) lifts it.
//
// Output accepts:
// - loopback + established/related
// - the sing-box child's uid (its direct/proxy/rule-set egress needs those,
//   while applications running as other uids cannot use this allowance)
// - anything leaving via the TUN interface
// - LAN destinations (router, DHCP, local DNS, ssh return traffic)
// - the proxy server endpoints themselves, so the child can bootstrap even
//   before its uid is known
// Everything else (non-LAN egress by other uids) is dropped.
export const renderKillSwitch = (
  config: UserConfig,
  outbounds: ReadonlyArray<{ readonly server: string }>,
  singBoxUserUid: number | undefined,
): string => {
  const proxyServerIpv4Addresses = outbounds
    .map(outbound => outbound.server)
    .filter(isIpv4)
  const proxyServerIpv6Addresses = outbounds
    .map(outbound => outbound.server)
    .filter(isIpv6)
  const lanCidrs = [...config.lanCidrs]

  const setBlock = (
    nftSetName: string,
    nftSetElementType: string,
    setElementValues: ReadonlyArray<string>,
  ): string => `set ${nftSetName} {
    type ${nftSetElementType}
    ${setElementValues.length > 0 ? `elements = ${setLiteral(setElementValues)}\n` : ''}
  }`

  const singBoxUserUidAcceptRule =
    singBoxUserUid !== undefined ? `meta skuid ${singBoxUserUid} accept` : ''

  const lanDestinationAcceptRule =
    lanCidrs.length > 0 ? `ip daddr ${setLiteral(lanCidrs)} accept` : ''

  const lanSourceAcceptRule =
    lanCidrs.length > 0 ? `ip saddr ${setLiteral(lanCidrs)} accept` : ''

  // Gateway use is a later step; until then nothing is forwarded, ever.
  return `table inet rpi_vpn {
    ${setBlock('proxy_ipv4', 'ipv4_addr', proxyServerIpv4Addresses)}
    ${setBlock('proxy_ipv6', 'ipv6_addr', proxyServerIpv6Addresses)}
    chain output {
      type filter hook output priority 100; policy drop;
      oifname "lo" accept
      ct state established,related accept
      ${singBoxUserUidAcceptRule}
      oifname "${config.tunInterface}" accept
      ${lanDestinationAcceptRule}
      ip daddr 255.255.255.255/32 accept
      ip daddr @proxy_ipv4 accept
      ip6 daddr @proxy_ipv6 accept
    }
    chain input {
      type filter hook input priority 100; policy drop;
      iifname "lo" accept
      ct state established,related accept
      ${lanSourceAcceptRule}
    }
    chain forward {
      type filter hook forward priority 100; policy drop;
    }
  }`
}

export const { getSingBoxUserUid } = method('getSingBoxUserUid')(function* (
  config: UserConfig,
) {
  if (config.singBoxUser === '') return 0
  const singBoxUserIdCommandResult =
    yield* runCaptureOrEcho`id --user ${config.singBoxUser}`
  const singBoxUserUid = Number(singBoxUserIdCommandResult.stdout.trim())
  return singBoxUserIdCommandResult.code === 0 &&
    Number.isInteger(singBoxUserUid)
    ? singBoxUserUid
    : undefined
})

export class KillSwitchError extends TaggedMessageError<KillSwitchError>()(
  'KillSwitchError',
) {}

const isIpv4 = (address: string): boolean =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(address)
const isIpv6 = (address: string): boolean =>
  /^[0-9a-fA-F:]+$/.test(address) && address.includes(':')

const setLiteral = (setElementValues: ReadonlyArray<string>): string =>
  setElementValues.length > 0 ? `{ ${setElementValues.join(', ')} }` : `{ }`
