import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { HyTwoPartsType } from './2UrlPartsToParts.ts'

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

export interface HyTwoOutboundType
  extends Identity<typeof HyTwoOutbound.Type> {}

// Parts <-> outbound getters: pure defaults, fallbacks and conditionals.
const HyTwoOutboundTypeFromHyTwoPartsType = SchemaGetter.transform<
  HyTwoOutboundType,
  HyTwoPartsType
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

const HyTwoPartsFromHyTwoOutbound = SchemaGetter.transform<
  HyTwoPartsType,
  HyTwoOutboundType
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

export const HyTwoOutboundFromHyTwoPartsTransformation =
  SchemaTransformation.makeTransformation({
    decode: HyTwoOutboundTypeFromHyTwoPartsType,
    encode: HyTwoPartsFromHyTwoOutbound,
  })
