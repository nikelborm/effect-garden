import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'

import { makeUrlPartsTransformation, urlPartsBaseFromUrl } from '../common.ts'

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

export const HyTwoUrlPartsEncodedFromUrlTransformation =
  makeUrlPartsTransformation<HyTwoUrlPartsEncoded>('hysteria2://', url =>
    urlPartsBaseFromUrl(url),
  )

export const HyTwoUrlFilter = Schema.makeFilter(
  (url: URL) =>
    (url.protocol === 'hysteria2:' || url.protocol === 'hy2:') &&
    url.hostname !== '',
  { expected: 'a hysteria2:// or hy2:// link' },
)
