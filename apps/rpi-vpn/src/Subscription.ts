import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'
import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

// sing-box outbounds (upstream 1.14 schema) produced from subscription URIs.
//
// Mapping notes, derived by diffing Throne's parsed profiles against the raw
// subscription URIs they came from:
// - hysteria2: password is the URI *username*; obfs-password is the salamander
//   password; tls.server_name is `sni` (her links also carry it as `vcn`).
//   `pinSHA256` is the *certificate* SHA-256 as hex — Throne converts it to a
//   base64 list under tls.certificate_sha256, a field upstream sing-box no
//   longer accepts. `tls_certificate_public_key_sha256` is identical in both
//   and is the pin upstream kept, so only that one is emitted.
// - ssh: `private_key`/`host_key` query values are base64-encoded PEM /
//   authorized_keys line; both are decoded back to the plain forms sing-box
//   expects.

export class SubscriptionError extends TaggedMessageError<SubscriptionError>()(
  'SubscriptionError',
) {}

const TlsOptions = Schema.Struct({
  enabled: Schema.Boolean,
  server_name: Schema.optionalKey(Schema.String),
  alpn: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  certificate_public_key_sha256: Schema.String.pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
  insecure: Schema.optionalKey(Schema.Boolean),
})

const ObfsOptions = Schema.Struct({
  type: Schema.String,
  password: Schema.optionalKey(Schema.String),
})

export const Hysteria2Outbound = Schema.Struct({
  type: Schema.Literal('hysteria2'),
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
  password: Schema.String,
  tls: TlsOptions,
  obfs: Schema.optionalKey(ObfsOptions),
})

export interface Hysteria2Outbound
  extends Identity<typeof Hysteria2Outbound.Type> {}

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

export const SubscriptionOutbound = Schema.Union([
  Hysteria2Outbound,
  SshOutbound,
])

export type SubscriptionOutbound = Hysteria2Outbound | SshOutbound

const encodeBase64 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64')

const maybeBase64Decode = (value: string): string => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value)) return value
  const decoded = Buffer.from(value, 'base64').toString('utf8')
  return decoded.includes('BEGIN') || decoded.includes('ssh-') ? decoded : value
}

// Query structs, decoded from the link's URLSearchParams by the UrlParts
// schemas below (via Schema.fromURLSearchParams).
const Hysteria2Query = Schema.Struct({
  sni: Schema.optionalKey(Schema.String),
  vcn: Schema.optionalKey(Schema.String),
  alpn: Schema.optionalKey(Schema.String),
  tls_certificate_public_key_sha256: Schema.optionalKey(Schema.String),
  insecure: Schema.optionalKey(Schema.String),
  obfs: Schema.optionalKey(Schema.String),
  'obfs-password': Schema.optionalKey(Schema.String),
})

const SshQueryWithUser = Schema.Struct({
  user: Schema.String,
  private_key: Schema.optionalKey(Schema.String),
  host_key: Schema.optionalKey(Schema.String),
})

const SshQueryWithoutUser = Schema.Struct({
  private_key: Schema.optionalKey(Schema.String),
  host_key: Schema.optionalKey(Schema.String),
})

// Raw URL parts. The Encoded side is what a URL directly provides (raw
// username/fragment, the URLSearchParams instance); the field schemas do
// the %-decoding and query parsing, failing with typed schema issues.
export const Hysteria2UrlParts = Schema.Struct({
  hostname: Schema.String,
  port: Schema.String,
  username: Schema.StringFromUriComponent,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
  query: Schema.fromURLSearchParams(Hysteria2Query),
})

export interface Hysteria2UrlParts
  extends Identity<typeof Hysteria2UrlParts.Type> {}

// ssh carries its user either in `?user=` (username then never %-decoded,
// matching the old `??` fallback) or in the URI username. The literal
// `userFrom` discriminates the variants so the remapping narrows cleanly.
const SshUrlPartsWithQueryUser = Schema.Struct({
  userFrom: Schema.Literal('query'),
  hostname: Schema.String,
  port: Schema.String,
  username: Schema.String,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
  query: Schema.fromURLSearchParams(SshQueryWithUser),
})

const SshUrlPartsWithUsername = Schema.Struct({
  userFrom: Schema.Literal('username'),
  hostname: Schema.String,
  port: Schema.String,
  username: Schema.StringFromUriComponent,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
  query: Schema.fromURLSearchParams(SshQueryWithoutUser),
})

export const SshUrlParts = Schema.Union([
  SshUrlPartsWithQueryUser,
  SshUrlPartsWithUsername,
])

// Flat wire parts: hostname renamed to server, username to password (ssh:
// resolved user), fragment (or hostname) to tag, query fields lifted and
// obfs nested. Key values stay in wire form (maybe-base64 ssh keys).
const Hysteria2ObfsParts = Schema.Struct({
  type: Schema.String,
  password: Schema.optionalKey(Schema.String),
})

export const Hysteria2Parts = Schema.Struct({
  server: Schema.String,
  port: Schema.String,
  password: Schema.String,
  tag: Schema.String,
  sni: Schema.optionalKey(Schema.String),
  vcn: Schema.optionalKey(Schema.String),
  alpn: Schema.optionalKey(Schema.String),
  certificatePublicKeySha256: Schema.optionalKey(Schema.String),
  insecure: Schema.optionalKey(Schema.String),
  obfs: Schema.optionalKey(Hysteria2ObfsParts),
})

export interface Hysteria2Parts extends Identity<typeof Hysteria2Parts.Type> {}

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
const hysteria2UrlPartsFromUrl = SchemaGetter.transform<
  typeof Hysteria2UrlParts.Encoded,
  URL
>(url => ({
  hostname: url.hostname,
  port: url.port,
  username: url.username,
  ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
  query: url.searchParams,
}))

const hrefFromHysteria2UrlParts = SchemaGetter.transform<
  string,
  typeof Hysteria2UrlParts.Encoded
>(parts => {
  const query = parts.query.toString()
  const segments = ['hysteria2://', parts.username, '@', parts.hostname]
  if (parts.port !== '') segments.push(`:${parts.port}`)
  if (query !== '') segments.push(`?${query}`)
  if (parts.fragment !== undefined) segments.push(`#${parts.fragment}`)
  return segments.join('')
})

const urlFromHysteria2UrlParts = SchemaGetter.compose(
  hrefFromHysteria2UrlParts,
  SchemaTransformation.urlFromString.decode,
)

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

// UrlParts <-> Parts getters: pure renaming, tag fallback, obfs nesting.
const hysteria2PartsFromUrlParts = SchemaGetter.transform<
  Hysteria2Parts,
  Hysteria2UrlParts
>(parts => {
  const q = parts.query
  const obfsType = q.obfs
  const obfsPassword = q['obfs-password']
  return {
    server: parts.hostname,
    port: parts.port,
    password: parts.username,
    tag: parts.fragment ?? parts.hostname,
    ...(q.sni !== undefined ? { sni: q.sni } : {}),
    ...(q.vcn !== undefined ? { vcn: q.vcn } : {}),
    ...(q.alpn !== undefined ? { alpn: q.alpn } : {}),
    ...(q.tls_certificate_public_key_sha256 !== undefined
      ? { certificatePublicKeySha256: q.tls_certificate_public_key_sha256 }
      : {}),
    ...(q.insecure !== undefined ? { insecure: q.insecure } : {}),
    ...(obfsType !== undefined
      ? {
          obfs: {
            type: obfsType,
            ...(obfsPassword !== undefined ? { password: obfsPassword } : {}),
          },
        }
      : {}),
  }
})

const hysteria2UrlPartsFromParts = SchemaGetter.transform<
  Hysteria2UrlParts,
  Hysteria2Parts
>(parts => {
  const obfs = parts.obfs
  return {
    hostname: parts.server,
    port: parts.port,
    username: parts.password,
    fragment: parts.tag,
    query: {
      ...(parts.sni !== undefined ? { sni: parts.sni } : {}),
      ...(parts.vcn !== undefined ? { vcn: parts.vcn } : {}),
      ...(parts.alpn !== undefined ? { alpn: parts.alpn } : {}),
      ...(parts.certificatePublicKeySha256 !== undefined
        ? {
            tls_certificate_public_key_sha256: parts.certificatePublicKeySha256,
          }
        : {}),
      ...(parts.insecure !== undefined ? { insecure: parts.insecure } : {}),
      ...(obfs !== undefined
        ? {
            obfs: obfs.type,
            ...(obfs.password !== undefined
              ? { 'obfs-password': obfs.password }
              : {}),
          }
        : {}),
    },
  }
})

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
const hysteria2OutboundFromParts = SchemaGetter.transform<
  Hysteria2Outbound,
  Hysteria2Parts
>(parts => {
  const pin = parts.certificatePublicKeySha256
  const insecure = parts.insecure
  const alpn = parts.alpn
  const obfs = parts.obfs
  return {
    type: 'hysteria2',
    tag: parts.tag,
    server: parts.server,
    server_port: parts.port !== '' ? Number(parts.port) : 443,
    password: parts.password,
    tls: {
      enabled: true,
      server_name: parts.sni ?? parts.vcn ?? parts.server,
      alpn: alpn !== undefined && alpn !== '' ? [alpn] : ['h3'],
      ...(pin !== undefined && pin !== ''
        ? { certificate_public_key_sha256: [pin] }
        : {}),
      ...(insecure === '1' || insecure === 'true' ? { insecure: true } : {}),
    },
    ...(obfs !== undefined && obfs.type !== ''
      ? { obfs: { type: obfs.type, password: obfs.password ?? '' } }
      : {}),
  }
})

const hysteria2PartsFromOutbound = SchemaGetter.transform<
  Hysteria2Parts,
  Hysteria2Outbound
>(outbound => {
  const alpn = outbound.tls.alpn?.[0]
  const pin = outbound.tls.certificate_public_key_sha256?.[0]
  const obfs = outbound.obfs
  return {
    server: outbound.server,
    port: String(outbound.server_port),
    password: outbound.password,
    tag: outbound.tag,
    ...(outbound.tls.server_name !== undefined
      ? { sni: outbound.tls.server_name }
      : {}),
    ...(alpn !== undefined ? { alpn } : {}),
    ...(pin !== undefined ? { certificatePublicKeySha256: pin } : {}),
    ...(outbound.tls.insecure === true ? { insecure: '1' } : {}),
    ...(obfs !== undefined
      ? {
          obfs: {
            type: obfs.type,
            ...(obfs.password !== undefined ? { password: obfs.password } : {}),
          },
        }
      : {}),
  }
})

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

// Link codecs: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schemas stay usable
// as plain JSON in the rendered sing-box config.
const LinkUrl = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
)

const isHysteria2Url = Schema.makeFilter(
  (url: URL) =>
    (url.protocol === 'hysteria2:' || url.protocol === 'hy2:') &&
    url.hostname !== '',
  { expected: 'a hysteria2:// or hy2:// link' },
)

const isSshUrl = Schema.makeFilter(
  (url: URL) => url.protocol === 'ssh:' && url.hostname !== '',
  { expected: 'an ssh:// link' },
)

export const Hysteria2Link = LinkUrl.pipe(
  Schema.check(isHysteria2Url),
  Schema.decodeTo(
    Hysteria2UrlParts,
    SchemaTransformation.makeTransformation({
      decode: hysteria2UrlPartsFromUrl,
      encode: urlFromHysteria2UrlParts,
    }),
  ),
  Schema.decodeTo(
    Hysteria2Parts,
    SchemaTransformation.makeTransformation({
      decode: hysteria2PartsFromUrlParts,
      encode: hysteria2UrlPartsFromParts,
    }),
  ),
  Schema.decodeTo(
    Hysteria2Outbound,
    SchemaTransformation.makeTransformation({
      decode: hysteria2OutboundFromParts,
      encode: hysteria2PartsFromOutbound,
    }),
  ),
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
)

export const SubscriptionLink = Schema.Union([Hysteria2Link, SshLink])

const splitLines = SchemaGetter.split<string>({ separator: '\n' })
const nonBlankLines = SchemaGetter.transform<
  ReadonlyArray<string>,
  ReadonlyArray<string>
>(lines => lines.filter(line => line.trim() !== ''))
const linesFromString = SchemaGetter.compose(splitLines, nonBlankLines)
const stringFromLines = SchemaGetter.transform<string, ReadonlyArray<string>>(
  lines => lines.join('\n'),
)
const linesTransformation = SchemaTransformation.makeTransformation({
  decode: linesFromString,
  encode: stringFromLines,
})

const PlainSubscriptionDocument = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(SubscriptionLink), linesTransformation),
)

const stripWhitespace = SchemaGetter.transform<string, string>(text =>
  text.replace(/\s+/g, ''),
)
const stripWhitespaceTransformation = SchemaTransformation.makeTransformation({
  decode: stripWhitespace,
  encode: SchemaGetter.passthrough<string>(),
})

// Whole-document base64 of a link list, or the link list itself. Other
// Throne formats (Clash YAML, sing-box JSON, SIP008) are deliberately out of
// scope v1: the subscription this targets is a base64 link list. Encoding a
// document picks the plain link list (the first union member).
const Base64SubscriptionDocument = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Array(SubscriptionLink),
    stripWhitespaceTransformation.pipe(
      // `stringFromBase64String` rejects whitespace and Throne wraps the
      // subscription, so strip whitespace on the Encoded side first.
      SchemaTransformation.composeTransformation(
        SchemaTransformation.stringFromBase64String,
      ),
      SchemaTransformation.composeTransformation(linesTransformation),
    ),
  ),
)

export const SubscriptionDocument = Schema.Union([
  PlainSubscriptionDocument,
  Base64SubscriptionDocument,
]).check(Schema.isMinLength(1))

export const decodeSubscriptionDocument =
  Schema.decodeEffect(SubscriptionDocument)
export const encodeSubscriptionDocument =
  Schema.encodeEffect(SubscriptionDocument)
