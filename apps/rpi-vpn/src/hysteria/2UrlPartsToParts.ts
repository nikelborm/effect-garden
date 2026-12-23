import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { HyTwoUrlPartsType } from './1LinkBaseToUrlParts.ts'

// Flat wire parts: hostname renamed to server, username to password,
// fragment (or hostname) to tag, query fields lifted and obfs nested.
const HyTwoObfsParts = Schema.Struct({
  type: Schema.String,
  password: Schema.optionalKey(Schema.String),
})

export const HyTwoPartsTypeFromHyTwoPartsEncoded = Schema.Struct({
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

export interface HyTwoPartsType
  extends Identity<typeof HyTwoPartsTypeFromHyTwoPartsEncoded.Type> {}

// UrlParts <-> Parts getters: pure renaming, tag fallback, obfs nesting.
const HyTwoPartsTypeFromHyTwoUrlPartsTypeGetter = SchemaGetter.transform<
  HyTwoPartsType,
  HyTwoUrlPartsType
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

const HyTwoUrlPartsTypeFromHyTwoPartsTypeGetter = SchemaGetter.transform<
  HyTwoUrlPartsType,
  HyTwoPartsType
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

export const HyTwoPartsTypeFromHyTwoUrlPartsTypeTransformation =
  SchemaTransformation.makeTransformation({
    decode: HyTwoPartsTypeFromHyTwoUrlPartsTypeGetter,
    encode: HyTwoUrlPartsTypeFromHyTwoPartsTypeGetter,
  })
