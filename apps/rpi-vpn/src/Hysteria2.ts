import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

// hysteria2 sing-box outbound (upstream 1.14 schema) produced from
// subscription URIs.
//
// Mapping notes, derived by diffing Throne's parsed profiles against the raw
// subscription URIs they came from:
// - hysteria2: password is the URI *username*; obfs-password is the salamander
//   password; tls.server_name is `sni` (her links also carry it as `vcn`).
//   `pinSHA256` is the *certificate* SHA-256 as hex — Throne converts it to a
//   base64 list under tls.certificate_sha256, a field upstream sing-box no
//   longer accepts. `tls_certificate_public_key_sha256` is identical in both
//   and is the pin upstream kept, so only that one is emitted.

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

export const HyTwoOutbound = Schema.Struct({
  type: Schema.Literal('hysteria2'),
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
  password: Schema.String,
  tls: TlsOptions,
  obfs: Schema.optionalKey(ObfsOptions),
})

export interface HyTwoOutbound extends Identity<typeof HyTwoOutbound.Type> {}

// Query struct, decoded from the link's URLSearchParams by the UrlParts
// schema below (via Schema.fromURLSearchParams).
const HyTwoQuery = Schema.Struct({
  sni: Schema.optionalKey(Schema.String),
  vcn: Schema.optionalKey(Schema.String),
  alpn: Schema.optionalKey(Schema.String),
  tls_certificate_public_key_sha256: Schema.optionalKey(Schema.String),
  insecure: Schema.optionalKey(Schema.String),
  obfs: Schema.optionalKey(Schema.String),
  'obfs-password': Schema.optionalKey(Schema.String),
})

// Raw URL parts. The Encoded side is what a URL directly provides (raw
// username/fragment, the URLSearchParams instance); the field schemas do
// the %-decoding and query parsing, failing with typed schema issues.
export const HyTwoUrlParts = Schema.Struct({
  hostname: Schema.String,
  port: Schema.String,
  username: Schema.StringFromUriComponent,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
  query: Schema.fromURLSearchParams(HyTwoQuery),
})

export interface HyTwoUrlParts extends Identity<typeof HyTwoUrlParts.Type> {}
export interface HyTwoUrlPartsEncoded
  extends Identity<typeof HyTwoUrlParts.Encoded> {}

// Flat wire parts: hostname renamed to server, username to password,
// fragment (or hostname) to tag, query fields lifted and obfs nested.
const HyTwoObfsParts = Schema.Struct({
  type: Schema.String,
  password: Schema.optionalKey(Schema.String),
})

export const HyTwoParts = Schema.Struct({
  server: Schema.String,
  port: Schema.String,
  password: Schema.String,
  tag: Schema.String,
  sni: Schema.optionalKey(Schema.String),
  vcn: Schema.optionalKey(Schema.String),
  alpn: Schema.optionalKey(Schema.String),
  certificatePublicKeySha256: Schema.optionalKey(Schema.String),
  insecure: Schema.optionalKey(Schema.String),
  obfs: Schema.optionalKey(HyTwoObfsParts),
})

export interface HyTwoParts extends Identity<typeof HyTwoParts.Type> {}

// URL <-> UrlParts getters. Decoding is pure extraction to the Encoded
// side. Encoding builds the href string purely (Encoded username,
// fragment and query are already %-encoded) and lets the built-in
// urlFromString decode getter parse it, so an invalid host/port fails
// as a typed issue instead of a thrown `new URL`.
const hyTwoUrlPartsEncodedFromUrl = SchemaGetter.transform<
  typeof HyTwoUrlParts.Encoded,
  URL
>(url => ({
  hostname: url.hostname,
  port: url.port,
  username: url.username,
  ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
  query: url.searchParams,
}))

const hrefStringFromHyTwoUrlParts = SchemaGetter.transform<
  string,
  typeof HyTwoUrlParts.Encoded
>(parts => {
  const query = parts.query.toString()
  const segments = ['hysteria2://', parts.username, '@', parts.hostname]
  if (parts.port !== '') segments.push(`:${parts.port}`)
  if (query !== '') segments.push(`?${query}`)
  if (parts.fragment !== undefined) segments.push(`#${parts.fragment}`)
  return segments.join('')
})

const urlFromHyTwoUrlParts = SchemaGetter.compose(
  hrefStringFromHyTwoUrlParts,
  SchemaTransformation.urlFromString.decode,
) as SchemaGetter.Getter<URL, HyTwoUrlPartsEncoded, never>

// UrlParts <-> Parts getters: pure renaming, tag fallback, obfs nesting.
const hyTwoPartsFromHyTwoUrlParts = SchemaGetter.transform<
  HyTwoParts,
  HyTwoUrlParts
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

const hyTwoUrlPartsFromHyTwoParts = SchemaGetter.transform<
  HyTwoUrlParts,
  HyTwoParts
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

// Parts <-> outbound getters: pure defaults, fallbacks and conditionals.
const hyTwoOutboundFromHyTwoParts = SchemaGetter.transform<
  HyTwoOutbound,
  HyTwoParts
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

const hyTwoPartsFromHyTwoOutbound = SchemaGetter.transform<
  HyTwoParts,
  HyTwoOutbound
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

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
const LinkUrl = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
)

const isHyTwoUrl = Schema.makeFilter(
  (url: URL) =>
    (url.protocol === 'hysteria2:' || url.protocol === 'hy2:') &&
    url.hostname !== '',
  { expected: 'a hysteria2:// or hy2:// link' },
)

export const HyTwoLink = LinkUrl.pipe(
  Schema.check(isHyTwoUrl),
  Schema.decodeTo(
    HyTwoUrlParts,
    SchemaTransformation.makeTransformation({
      decode: hyTwoUrlPartsEncodedFromUrl,
      encode: urlFromHyTwoUrlParts,
    }),
  ),
  Schema.decodeTo(
    HyTwoParts,
    SchemaTransformation.makeTransformation({
      decode: hyTwoPartsFromHyTwoUrlParts,
      encode: hyTwoUrlPartsFromHyTwoParts,
    }),
  ),
  Schema.decodeTo(
    HyTwoOutbound,
    SchemaTransformation.makeTransformation({
      decode: hyTwoOutboundFromHyTwoParts,
      encode: hyTwoPartsFromHyTwoOutbound,
    }),
  ),
  Schema.revealCodec,
)

const test1 = SchemaGetter.compose(
  hyTwoPartsFromHyTwoOutbound,
  hyTwoUrlPartsFromHyTwoParts,
)

const test2 = SchemaGetter.compose(
  hyTwoPartsFromHyTwoUrlParts,
  hyTwoOutboundFromHyTwoParts,
)
