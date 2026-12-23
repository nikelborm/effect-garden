import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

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
export const HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded = Schema.Struct({
  hostname: Schema.String,
  port: Schema.String,
  username: Schema.StringFromUriComponent,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
  query: Schema.fromURLSearchParams(HyTwoQuery),
})

export interface HyTwoUrlPartsType
  extends Identity<typeof HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded.Type> {}

export interface HyTwoUrlPartsEncoded
  extends Identity<typeof HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded.Encoded> {}

// URL <-> UrlParts getters. Decoding is pure extraction to the Encoded
// side. Encoding builds the href string purely (Encoded username,
// fragment and query are already %-encoded) and lets the built-in
// urlFromString decode getter parse it, so an invalid host/port fails
// as a typed issue instead of a thrown `new URL`.
const HyTwoUrlPartsEncodedFromUrlGetter = SchemaGetter.transform<
  HyTwoUrlPartsEncoded,
  URL
>(url => ({
  hostname: url.hostname,
  port: url.port,
  username: url.username,
  ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
  query: url.searchParams,
}))

const HrefStringFromHyTwoUrlPartsGetter = SchemaGetter.transform<
  string,
  HyTwoUrlPartsEncoded
>(parts => {
  const query = parts.query.toString()
  const segments = ['hysteria2://', parts.username, '@', parts.hostname]
  if (parts.port !== '') segments.push(`:${parts.port}`)
  if (query !== '') segments.push(`?${query}`)
  if (parts.fragment !== undefined) segments.push(`#${parts.fragment}`)
  return segments.join('')
})

const UrlFromHyTwoUrlPartsEncodedGetter = SchemaGetter.compose(
  HrefStringFromHyTwoUrlPartsGetter,
  SchemaTransformation.urlFromString.decode,
) as SchemaGetter.Getter<URL, HyTwoUrlPartsEncoded, never>

export const HyTwoUrlPartsEncodedFromUrlTransformation =
  SchemaTransformation.makeTransformation({
    decode: HyTwoUrlPartsEncodedFromUrlGetter,
    encode: UrlFromHyTwoUrlPartsEncodedGetter,
  })

export const HyTwoUrlFilter = Schema.makeFilter(
  (url: URL) =>
    (url.protocol === 'hysteria2:' || url.protocol === 'hy2:') &&
    url.hostname !== '',
  { expected: 'a hysteria2:// or hy2:// link' },
)

// Link codec base: one subscription URI line decoded to a URL, so the
// Link assembler can check the protocol and decode on to UrlParts.
export const LinkUrlFromString = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
  Schema.check(HyTwoUrlFilter),
  Schema.revealCodec,
)

export const HyTwoUrlPartsTypeFromString: Schema.Codec<
  HyTwoUrlPartsType,
  string
> = LinkUrlFromString.pipe(
  Schema.decodeTo(
    HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
    HyTwoUrlPartsEncodedFromUrlTransformation,
  ),
  Schema.revealCodec,
)
