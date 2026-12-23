import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Host from 'effect/net/Host'
import * as IpInterface from 'effect/net/IpInterface'
import * as NetAddress from 'effect/net/NetAddress'
import * as Result from 'effect/Result'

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
  const renderedKillSwitchNftScript = yield* renderKillSwitch(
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
export const { renderKillSwitch } = method('renderKillSwitch')(function* (
  config: UserConfig,
  outbounds: ReadonlyArray<{ readonly server: string }>,
  singBoxUserUid: number | undefined,
) {
  const proxyServerIpv4Addresses: Array<string> = []
  const proxyServerIpv6Addresses: Array<string> = []
  for (const outbound of outbounds) {
    // @effect-diagnostics-next-line experimentalApiUsage:off
    const hostResult = Host.hostFromString(outbound.server)
    if (Result.isFailure(hostResult))
      return yield* KillSwitchError.fromMessage`proxy server "${outbound.server}" is not a valid IP or domain name: ${hostResult.failure.message}`
    const host = hostResult.success
    if (NetAddress.isIpv4Address(host))
      proxyServerIpv4Addresses.push(NetAddress.formatIp(host))
    else if (NetAddress.isIpv6Address(host))
      proxyServerIpv6Addresses.push(NetAddress.formatIp(host))
    // Domain names and scoped IPv6 literals cannot be nft set elements;
    // only numeric proxy endpoints get an explicit accept.
  }
  const lanIpv4Cidrs = config.lanCidrs
    .filter(lanCidr => NetAddress.isIpv4Address(lanCidr.address))
    .map(IpInterface.format)
  const lanIpv6Cidrs = config.lanCidrs
    .filter(lanCidr => NetAddress.isIpv6Address(lanCidr.address))
    .map(IpInterface.format)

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

  const lanIpv4DestinationAcceptRule =
    lanIpv4Cidrs.length > 0 ? `ip daddr ${setLiteral(lanIpv4Cidrs)} accept` : ''

  const lanIpv6DestinationAcceptRule =
    lanIpv6Cidrs.length > 0
      ? `ip6 daddr ${setLiteral(lanIpv6Cidrs)} accept`
      : ''

  const lanIpv4SourceAcceptRule =
    lanIpv4Cidrs.length > 0 ? `ip saddr ${setLiteral(lanIpv4Cidrs)} accept` : ''

  const lanIpv6SourceAcceptRule =
    lanIpv6Cidrs.length > 0
      ? `ip6 saddr ${setLiteral(lanIpv6Cidrs)} accept`
      : ''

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
      ${lanIpv4DestinationAcceptRule}
      ${lanIpv6DestinationAcceptRule}
      ip daddr 255.255.255.255/32 accept
      ip daddr @proxy_ipv4 accept
      ip6 daddr @proxy_ipv6 accept
    }
    chain input {
      type filter hook input priority 100; policy drop;
      iifname "lo" accept
      ct state established,related accept
      ${lanIpv4SourceAcceptRule}
      ${lanIpv6SourceAcceptRule}
    }
    chain forward {
      type filter hook forward priority 100; policy drop;
    }
  }`
})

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

const setLiteral = (setElementValues: ReadonlyArray<string>): string =>
  setElementValues.length > 0 ? `{ ${setElementValues.join(', ')} }` : `{ }`
