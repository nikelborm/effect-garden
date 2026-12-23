import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import {
  optionalStringArray,
  outboundBaseFromUrlParts,
  outboundCommonFields,
  urlPartsBaseFromOutbound,
} from '../common.ts'
import type { HyTwoUrlPartsType } from './1LinkBaseToUrlParts.ts'

// UrlParts <-> outbound getters: pure renaming, tag fallback, lifted query
// fields, obfs nesting, defaults and conditionals.
const HyTwoOutboundTypeFromHyTwoUrlPartsType = SchemaGetter.transform<
  HyTwoOutboundType,
  HyTwoUrlPartsType
>(urlParts => {
  const query = urlParts.query
  const tlsCertificatePublicKeySha256FromQuery =
    query.tls_certificate_public_key_sha256
  const insecureFromQuery = query.insecure
  const alpnFromQuery = query.alpn
  const obfsTypeFromQuery = query.obfs
  const obfsPasswordFromQuery = query['obfs-password']
  return {
    ...outboundBaseFromUrlParts('hysteria2', urlParts, 443),
    password: urlParts.username,
    tls: {
      enabled: true,
      server_name: query.sni ?? query.vcn ?? urlParts.hostname,
      alpn:
        alpnFromQuery !== undefined && alpnFromQuery !== ''
          ? [alpnFromQuery]
          : ['h3'],
      ...(tlsCertificatePublicKeySha256FromQuery !== undefined &&
      tlsCertificatePublicKeySha256FromQuery !== ''
        ? {
            certificate_public_key_sha256: [
              tlsCertificatePublicKeySha256FromQuery,
            ],
          }
        : {}),
      ...(insecureFromQuery === '1' || insecureFromQuery === 'true'
        ? { insecure: true }
        : {}),
    },
    ...(obfsTypeFromQuery !== undefined && obfsTypeFromQuery !== ''
      ? {
          obfs: {
            type: obfsTypeFromQuery,
            password: obfsPasswordFromQuery ?? '',
          },
        }
      : {}),
  }
})

const HyTwoUrlPartsTypeFromHyTwoOutboundType = SchemaGetter.transform<
  HyTwoUrlPartsType,
  HyTwoOutboundType
>(outbound => {
  const alpnFromOutboundTls = outbound.tls.alpn?.[0]
  const tlsCertificatePublicKeySha256FromOutboundTls =
    outbound.tls.certificate_public_key_sha256?.[0]
  const obfsFromOutbound = outbound.obfs
  return {
    ...urlPartsBaseFromOutbound(outbound),
    username: outbound.password,
    query: {
      ...(outbound.tls.server_name !== undefined
        ? { sni: outbound.tls.server_name }
        : {}),
      ...(alpnFromOutboundTls !== undefined
        ? { alpn: alpnFromOutboundTls }
        : {}),
      ...(tlsCertificatePublicKeySha256FromOutboundTls !== undefined
        ? {
            tls_certificate_public_key_sha256:
              tlsCertificatePublicKeySha256FromOutboundTls,
          }
        : {}),
      ...(outbound.tls.insecure === true ? { insecure: '1' } : {}),
      ...(obfsFromOutbound !== undefined
        ? {
            obfs: obfsFromOutbound.type,
            ...(obfsFromOutbound.password !== undefined
              ? { 'obfs-password': obfsFromOutbound.password }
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
  alpn: optionalStringArray,
  certificate_public_key_sha256: optionalStringArray,
  insecure: Schema.optionalKey(Schema.Boolean),
})

const ObfsOptions = Schema.Struct({
  type: Schema.String,
  password: Schema.optionalKey(Schema.String),
})

export const HyTwoOutbound = Schema.Struct({
  type: Schema.Literal('hysteria2'),
  ...outboundCommonFields,
  password: Schema.String,
  tls: TlsOptions,
  obfs: Schema.optionalKey(ObfsOptions),
})

export interface HyTwoOutboundType
  extends Identity<typeof HyTwoOutbound.Type> {}
