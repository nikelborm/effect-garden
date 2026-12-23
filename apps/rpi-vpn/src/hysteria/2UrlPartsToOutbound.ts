import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { HyTwoUrlPartsType } from './1LinkBaseToUrlParts.ts'

// hysteria2 sing-box outbound (upstream 1.14 schema) produced directly from
// the subscription URI's UrlParts.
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

export interface HyTwoOutboundType
  extends Identity<typeof HyTwoOutbound.Type> {}

// UrlParts <-> outbound getters: pure renaming, tag fallback, lifted query
// fields, obfs nesting, defaults and conditionals.
const HyTwoOutboundTypeFromHyTwoUrlPartsType = SchemaGetter.transform<
  HyTwoOutboundType,
  HyTwoUrlPartsType
>(parts => {
  const q = parts.query
  const pin = q.tls_certificate_public_key_sha256
  const insecure = q.insecure
  const alpn = q.alpn
  const obfsType = q.obfs
  const obfsPassword = q['obfs-password']
  return {
    type: 'hysteria2',
    tag: parts.fragment ?? parts.hostname,
    server: parts.hostname,
    server_port: parts.port !== '' ? Number(parts.port) : 443,
    password: parts.username,
    tls: {
      enabled: true,
      server_name: q.sni ?? q.vcn ?? parts.hostname,
      alpn: alpn !== undefined && alpn !== '' ? [alpn] : ['h3'],
      ...(pin !== undefined && pin !== ''
        ? { certificate_public_key_sha256: [pin] }
        : {}),
      ...(insecure === '1' || insecure === 'true' ? { insecure: true } : {}),
    },
    ...(obfsType !== undefined && obfsType !== ''
      ? { obfs: { type: obfsType, password: obfsPassword ?? '' } }
      : {}),
  }
})

const HyTwoUrlPartsTypeFromHyTwoOutboundType = SchemaGetter.transform<
  HyTwoUrlPartsType,
  HyTwoOutboundType
>(outbound => {
  const alpn = outbound.tls.alpn?.[0]
  const pin = outbound.tls.certificate_public_key_sha256?.[0]
  const obfs = outbound.obfs
  return {
    hostname: outbound.server,
    port: String(outbound.server_port),
    username: outbound.password,
    fragment: outbound.tag,
    query: {
      ...(outbound.tls.server_name !== undefined
        ? { sni: outbound.tls.server_name }
        : {}),
      ...(alpn !== undefined ? { alpn } : {}),
      ...(pin !== undefined ? { tls_certificate_public_key_sha256: pin } : {}),
      ...(outbound.tls.insecure === true ? { insecure: '1' } : {}),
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

export const HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation =
  SchemaTransformation.makeTransformation({
    decode: HyTwoOutboundTypeFromHyTwoUrlPartsType,
    encode: HyTwoUrlPartsTypeFromHyTwoOutboundType,
  })
