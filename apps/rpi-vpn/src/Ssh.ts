import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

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

const SshQueryWithoutUser = Schema.Struct({
  private_key: Schema.optionalKey(Schema.String),
  host_key: Schema.optionalKey(Schema.String),
})

// Query structs, decoded from the link's URLSearchParams by the UrlParts
// schemas below (via Schema.fromURLSearchParams).
const SshQueryWithUser = Schema.fieldsAssign({ user: Schema.String })(
  SshQueryWithoutUser,
)

const SshUrlPartsCommon = Schema.Struct({
  hostname: Schema.String,
  port: Schema.String,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
})

// Raw URL parts. The Encoded side is what a URL directly provides (raw
// username/fragment, the URLSearchParams instance); the field schemas do
// the %-decoding and query parsing, failing with typed schema issues.
// ssh carries its user either in `?user=` (username then never %-decoded,
// matching the old `??` fallback) or in the URI username. The literal
// `userFrom` discriminates the variants so the remapping narrows cleanly.
const SshUrlPartsWithQueryUser = Schema.fieldsAssign({
  userFrom: Schema.Literal('query'),
  username: Schema.String,
  query: Schema.fromURLSearchParams(SshQueryWithUser),
})(SshUrlPartsCommon)

const SshUrlPartsWithUsername = Schema.fieldsAssign({
  userFrom: Schema.Literal('username'),
  username: Schema.StringFromUriComponent,
  query: Schema.fromURLSearchParams(SshQueryWithoutUser),
})(SshUrlPartsCommon)

export const SshUrlParts = Schema.Union([
  SshUrlPartsWithQueryUser,
  SshUrlPartsWithUsername,
])

// Flat wire parts: hostname renamed to server, username to resolved user,
// fragment (or hostname) to tag. Key values stay in wire form
// (maybe-base64 ssh keys).
export const SshParts = Schema.Struct({
  server: Schema.String,
  port: Schema.String,
  user: Schema.String,
  tag: Schema.String,
  privateKey: Schema.String,
  hostKey: Schema.optionalKey(Schema.String),
})

export interface SshParts extends Identity<typeof SshParts.Type> {}

// URL <-> UrlParts getters. Decoding is pure extraction to the Encoded
// side. Encoding builds the href string purely (Encoded username,
// fragment and query are already %-encoded) and lets the built-in
// urlFromString decode getter parse it, so an invalid host/port fails
// as a typed issue instead of a thrown `new URL`.
const sshUrlPartsFromUrl = SchemaGetter.transform<
  typeof SshUrlParts.Encoded,
  URL
>(url => {
  const base = {
    hostname: url.hostname,
    port: url.port,
    username: url.username,
    ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
    query: url.searchParams,
  }
  return url.searchParams.get('user') !== null
    ? { userFrom: 'query' as const, ...base }
    : { userFrom: 'username' as const, ...base }
})

const hrefFromSshUrlParts = SchemaGetter.transform<
  string,
  typeof SshUrlParts.Encoded
>(parts => {
  const query = parts.query.toString()
  const segments = ['ssh://', parts.username, '@', parts.hostname]
  if (parts.port !== '') segments.push(`:${parts.port}`)
  if (query !== '') segments.push(`?${query}`)
  if (parts.fragment !== undefined) segments.push(`#${parts.fragment}`)
  return segments.join('')
})

const urlFromSshUrlParts = SchemaGetter.compose(
  hrefFromSshUrlParts,
  SchemaTransformation.urlFromString.decode,
)

// UrlParts <-> Parts getters: pure renaming, tag fallback.
const sshPartsFromUrlParts = SchemaGetter.transform<
  SshParts,
  typeof SshUrlParts.Type
>(parts => ({
  server: parts.hostname,
  port: parts.port,
  user: parts.userFrom === 'query' ? parts.query.user : parts.username,
  tag: parts.fragment ?? parts.hostname,
  privateKey: parts.query.private_key ?? '',
  ...(parts.query.host_key !== undefined
    ? { hostKey: parts.query.host_key }
    : {}),
}))

const sshUrlPartsFromParts = SchemaGetter.transform<
  typeof SshUrlParts.Type,
  SshParts
>(parts => ({
  userFrom: 'query' as const,
  hostname: parts.server,
  port: parts.port,
  username: '',
  fragment: parts.tag,
  query: {
    user: parts.user,
    ...(parts.privateKey !== '' ? { private_key: parts.privateKey } : {}),
    ...(parts.hostKey !== undefined ? { host_key: parts.hostKey } : {}),
  },
}))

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

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
const LinkUrl = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
)

const isSshUrl = Schema.makeFilter(
  (url: URL) => url.protocol === 'ssh:' && url.hostname !== '',
  { expected: 'an ssh:// link' },
)

export const SshLink = LinkUrl.pipe(
  Schema.check(isSshUrl),
  Schema.decodeTo(
    SshUrlParts,
    SchemaTransformation.makeTransformation({
      decode: sshUrlPartsFromUrl,
      encode: urlFromSshUrlParts,
    }),
  ),
  Schema.decodeTo(
    SshParts,
    SchemaTransformation.makeTransformation({
      decode: sshPartsFromUrlParts,
      encode: sshUrlPartsFromParts,
    }),
  ),
  Schema.decodeTo(
    SshOutbound,
    SchemaTransformation.makeTransformation({
      decode: sshOutboundFromParts,
      encode: sshPartsFromOutbound,
    }),
  ),
  Schema.revealCodec,
)
