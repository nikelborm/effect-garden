import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Schema from 'effect/Schema'

import type { UserConfig } from './Config.ts'
import { StateDir } from './Config.ts'
import { sha256Hex } from './Hash.ts'
import { runCapture, runCaptureOrEcho } from './Process.ts'

export class KillSwitchError extends Schema.TaggedError<
  KillSwitchError,
  { readonly brand: unique symbol }
>()('KillSwitchError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    KillSwitchError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    KillSwitchError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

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

const isIpv4 = (value: string): boolean => /^\d{1,3}(\.\d{1,3}){3}$/.test(value)
const isIpv6 = (value: string): boolean =>
  /^[0-9a-fA-F:]+$/.test(value) && value.includes(':')

const setLiteral = (values: ReadonlyArray<string>): string =>
  values.length > 0 ? `{ ${values.join(', ')} }` : `{ }`

export const renderKillSwitch = (
  config: UserConfig,
  outbounds: ReadonlyArray<{ readonly server: string }>,
  singBoxUid: number | undefined,
): string => {
  const ipv4 = outbounds.map(outbound => outbound.server).filter(isIpv4)
  const ipv6 = outbounds.map(outbound => outbound.server).filter(isIpv6)
  const lan = [...config.lanCidrs]
  const setBlock = (
    name: string,
    type: string,
    values: ReadonlyArray<string>,
  ): Array<string> => [
    `  set ${name} {`,
    `    type ${type}`,
    ...(values.length > 0 ? [`    elements = ${setLiteral(values)}`] : []),
    '  }',
  ]
  const lines = [
    'table inet rpi_vpn {',
    ...setBlock('proxy_ipv4', 'ipv4_addr', ipv4),
    ...setBlock('proxy_ipv6', 'ipv6_addr', ipv6),
    '  chain output {',
    '    type filter hook output priority 100; policy drop;',
    '    oifname "lo" accept',
    '    ct state established,related accept',
  ]
  if (singBoxUid !== undefined)
    lines.push(`    meta skuid ${singBoxUid} accept`)
  lines.push(`    oifname "${config.tunInterface}" accept`)
  if (lan.length > 0) lines.push(`    ip daddr ${setLiteral(lan)} accept`)
  lines.push(
    '    ip daddr 255.255.255.255/32 accept',
    '    ip daddr @proxy_ipv4 accept',
    '    ip6 daddr @proxy_ipv6 accept',
    '  }',
    '  chain input {',
    '    type filter hook input priority 100; policy drop;',
    '    iifname "lo" accept',
    '    ct state established,related accept',
  )
  if (lan.length > 0) lines.push(`    ip saddr ${setLiteral(lan)} accept`)
  lines.push(
    '  }',
    '  chain forward {',
    // Gateway use is a later step; until then nothing is forwarded, ever.
    '    type filter hook forward priority 100; policy drop;',
    '  }',
    '}',
  )
  return `${lines.join('\n')}\n`
}

export const singBoxUid = Effect.fn(function* (config: UserConfig) {
  if (config.singBoxUser === '') return 0
  const result = yield* runCaptureOrEcho('id', ['-u', config.singBoxUser])
  const uid = Number(result.stdout.trim())
  return result.code === 0 && Number.isInteger(uid) ? uid : undefined
})

export const applyKillSwitch = Effect.fn(function* (
  config: UserConfig,
  outbounds: ReadonlyArray<{ readonly server: string }>,
) {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const uid = yield* singBoxUid(config)
  const script = renderKillSwitch(config, outbounds, uid)
  const hash = yield* sha256Hex(script)
  const activeHashFile = `${stateDir}/killswitch.hash`
  const current = yield* Effect.orElseSucceed(
    fs.readFileString(activeHashFile),
    () => '',
  )
  if (current.trim() === hash) return
  const file = `${stateDir}/killswitch.nft`
  yield* fs.makeDirectory(stateDir, { recursive: true })
  yield* fs.writeFileString(file, script)
  // Replace the whole table atomically-ish: delete (may not exist), then load.
  yield* runCaptureOrEcho('nft', ['delete', 'table', 'inet', 'rpi_vpn'])
  const check = yield* runCapture('nft', ['-c', '-f', file])
  if (check.code !== 0)
    return yield* KillSwitchError.make({
      message: `nft check failed: ${check.stderr.trim()}`,
    })
  const applied = yield* runCapture('nft', ['-f', file])
  if (applied.code !== 0)
    return yield* KillSwitchError.make({
      message: `nft apply failed: ${applied.stderr.trim()}`,
    })
  yield* fs.writeFileString(activeHashFile, `${hash}\n`)
  yield* fs.writeFileString(`${stateDir}/killswitch.active`, '1\n')
  yield* Effect.logInfo(`kill-switch applied (hash ${hash.slice(0, 12)})`)
})

export const removeKillSwitch = Effect.gen(function* () {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  const result = yield* runCapture('nft', [
    'delete',
    'table',
    'inet',
    'rpi_vpn',
  ])
  if (result.code !== 0)
    yield* Effect.logWarning(
      `nft delete table exited ${result.code}: ${result.stderr.trim()}`,
    )
  yield* Effect.ignore(fs.remove(`${stateDir}/killswitch.active`))
  yield* Effect.ignore(fs.remove(`${stateDir}/killswitch.hash`))
})

export const killSwitchIsActive = Effect.gen(function* () {
  const stateDir = yield* StateDir
  const fs = yield* FileSystem.FileSystem
  return yield* fs.exists(`${stateDir}/killswitch.active`)
})
