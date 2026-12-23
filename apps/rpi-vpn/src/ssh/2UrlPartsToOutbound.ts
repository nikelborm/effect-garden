import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import {
  outboundBaseFromUrlParts,
  outboundCommonFields,
  urlPartsBaseFromOutbound,
} from '../common.ts'
import type { SshUrlParts } from './1LinkBaseToUrlParts.ts'

// UrlParts <-> outbound getters: pure renaming, tag fallback, resolved user,
// base64 key decoding, defaults and conditionals.
const sshOutboundFromUrlParts = SchemaGetter.transform<
  SshOutboundType,
  typeof SshUrlParts.Type
>(urlParts => {
  const hostKeyQueryValue = urlParts.query.host_key
  const decodedHostKey =
    hostKeyQueryValue !== undefined && hostKeyQueryValue !== ''
      ? maybeBase64Decode(hostKeyQueryValue).trim()
      : ''
  return {
    ...outboundBaseFromUrlParts('ssh', urlParts, 22),
    user:
      urlParts.userFrom === 'query' ? urlParts.query.user : urlParts.username,
    private_key: maybeBase64Decode(urlParts.query.private_key ?? ''),
    host_key: decodedHostKey !== '' ? [decodedHostKey] : [],
  }
})

const sshUrlPartsFromOutbound = SchemaGetter.transform<
  typeof SshUrlParts.Type,
  SshOutboundType
>(outbound => {
  const outboundFirstHostKey = outbound.host_key[0]
  return {
    userFrom: 'query' as const,
    ...urlPartsBaseFromOutbound(outbound),
    username: '',
    query: {
      user: outbound.user,
      ...(outbound.private_key !== ''
        ? { private_key: encodeBase64(outbound.private_key) }
        : {}),
      ...(outboundFirstHostKey !== undefined
        ? { host_key: encodeBase64(outboundFirstHostKey) }
        : {}),
    },
  }
})

export const sshOutboundFromUrlPartsTransformation =
  SchemaTransformation.makeTransformation({
    decode: sshOutboundFromUrlParts,
    encode: sshUrlPartsFromOutbound,
  })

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
  ...outboundCommonFields,
  user: Schema.String,
  private_key: Schema.String,
  host_key: Schema.Array(Schema.String),
})

export interface SshOutboundType extends Identity<typeof SshOutbound.Type> {}

const encodeBase64 = (textToBase64Encode: string): string =>
  Buffer.from(textToBase64Encode, 'utf8').toString('base64')

const maybeBase64Decode = (base64OrPlainTextValue: string): string => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64OrPlainTextValue))
    return base64OrPlainTextValue
  const decodedText = Buffer.from(base64OrPlainTextValue, 'base64').toString(
    'utf8',
  )
  return decodedText.includes('BEGIN') || decodedText.includes('ssh-')
    ? decodedText
    : base64OrPlainTextValue
}
