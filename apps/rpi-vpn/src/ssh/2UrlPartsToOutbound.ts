import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { SshUrlParts } from './1LinkBaseToUrlParts.ts'

// ssh sing-box outbound (upstream 1.14 schema) produced directly from the
// subscription URI's UrlParts.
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

export interface SshOutboundType extends Identity<typeof SshOutbound.Type> {}

const encodeBase64 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64')

const maybeBase64Decode = (value: string): string => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value)) return value
  const decoded = Buffer.from(value, 'base64').toString('utf8')
  return decoded.includes('BEGIN') || decoded.includes('ssh-') ? decoded : value
}

// UrlParts <-> outbound getters: pure renaming, tag fallback, resolved user,
// base64 key decoding, defaults and conditionals.
const sshOutboundFromUrlParts = SchemaGetter.transform<
  SshOutboundType,
  typeof SshUrlParts.Type
>(parts => {
  const hostKeyRaw = parts.query.host_key
  const hostKey =
    hostKeyRaw !== undefined && hostKeyRaw !== ''
      ? maybeBase64Decode(hostKeyRaw).trim()
      : ''
  return {
    type: 'ssh',
    tag: parts.fragment ?? parts.hostname,
    server: parts.hostname,
    server_port: parts.port !== '' ? Number(parts.port) : 22,
    user: parts.userFrom === 'query' ? parts.query.user : parts.username,
    private_key: maybeBase64Decode(parts.query.private_key ?? ''),
    host_key: hostKey !== '' ? [hostKey] : [],
  }
})

const sshUrlPartsFromOutbound = SchemaGetter.transform<
  typeof SshUrlParts.Type,
  SshOutboundType
>(outbound => {
  const hostKey = outbound.host_key[0]
  return {
    userFrom: 'query' as const,
    hostname: outbound.server,
    port: String(outbound.server_port),
    username: '',
    fragment: outbound.tag,
    query: {
      user: outbound.user,
      ...(outbound.private_key !== ''
        ? { private_key: encodeBase64(outbound.private_key) }
        : {}),
      ...(hostKey !== undefined ? { host_key: encodeBase64(hostKey) } : {}),
    },
  }
})

export const sshOutboundFromUrlPartsTransformation =
  SchemaTransformation.makeTransformation({
    decode: sshOutboundFromUrlParts,
    encode: sshUrlPartsFromOutbound,
  })
