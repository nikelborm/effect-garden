import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import type { SshUrlParts } from './1LinkBaseToUrlParts.ts'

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

export const sshPartsTransformation = SchemaTransformation.makeTransformation({
  decode: sshPartsFromUrlParts,
  encode: sshUrlPartsFromParts,
})
