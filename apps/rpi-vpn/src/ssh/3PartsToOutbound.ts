import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { SshParts } from './2UrlPartsToParts.ts'

// ssh sing-box outbound (upstream 1.14 schema) produced from subscription
// URIs.
//
// Mapping notes, derived by diffing Throne's parsed profiles against the raw
// subscription URIs they came from:
// - ssh: `private_key`/`host_key` query values are base64-encoded PEM /
//   authorized_keys line; both are decoded back to the plain forms sing-box
//   expects.
export const SshOutbound = Schema.Struct({
  type: Schema.Literal('ssh'),
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
  user: Schema.String,
  private_key: Schema.String,
  host_key: Schema.Array(Schema.String),
})

export interface SshOutbound extends Identity<typeof SshOutbound.Type> {}

const encodeBase64 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64')

const maybeBase64Decode = (value: string): string => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value)) return value
  const decoded = Buffer.from(value, 'base64').toString('utf8')
  return decoded.includes('BEGIN') || decoded.includes('ssh-') ? decoded : value
}

// Parts <-> outbound getters: pure defaults, fallbacks and conditionals.
const sshOutboundFromParts = SchemaGetter.transform<SshOutbound, SshParts>(
  parts => {
    const hostKeyRaw = parts.hostKey
    const hostKey =
      hostKeyRaw !== undefined && hostKeyRaw !== ''
        ? maybeBase64Decode(hostKeyRaw).trim()
        : ''
    return {
      type: 'ssh',
      tag: parts.tag,
      server: parts.server,
      server_port: parts.port !== '' ? Number(parts.port) : 22,
      user: parts.user,
      private_key: maybeBase64Decode(parts.privateKey),
      host_key: hostKey !== '' ? [hostKey] : [],
    }
  },
)

const sshPartsFromOutbound = SchemaGetter.transform<SshParts, SshOutbound>(
  outbound => {
    const hostKey = outbound.host_key[0]
    return {
      server: outbound.server,
      port: String(outbound.server_port),
      user: outbound.user,
      tag: outbound.tag,
      privateKey:
        outbound.private_key === '' ? '' : encodeBase64(outbound.private_key),
      ...(hostKey !== undefined ? { hostKey: encodeBase64(hostKey) } : {}),
    }
  },
)

export const sshOutboundTransformation =
  SchemaTransformation.makeTransformation({
    decode: sshOutboundFromParts,
    encode: sshPartsFromOutbound,
  })
