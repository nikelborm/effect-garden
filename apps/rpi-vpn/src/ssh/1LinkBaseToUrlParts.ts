import * as Schema from 'effect/Schema'

import { makeUrlPartsTransformation, urlPartsBaseFromUrl } from '../common.ts'

export const sshUrlPartsTransformation = makeUrlPartsTransformation<
  typeof SshUrlParts.Encoded
>('ssh://', url =>
  url.searchParams.get('user') !== null
    ? { userFrom: 'query' as const, ...urlPartsBaseFromUrl(url) }
    : { userFrom: 'username' as const, ...urlPartsBaseFromUrl(url) },
)

export const isSshUrl = Schema.makeFilter(
  (url: URL) => url.protocol === 'ssh:' && url.hostname !== '',
  { expected: 'an ssh:// link' },
)

const SshQueryWithoutUser = Schema.Struct({
  private_key: Schema.optionalKey(Schema.String),
  host_key: Schema.optionalKey(Schema.String),
})

// Query structs, decoded from the link's URLSearchParams by the UrlParts
// schemas below (via Schema.fromURLSearchParams).
const SshQueryWithUser = Schema.fieldsAssign({ user: Schema.String })(
  SshQueryWithoutUser,
)

const SshUrlPartsCommon = Schema.Struct({
  hostname: Schema.String,
  port: Schema.String,
  fragment: Schema.optionalKey(Schema.StringFromUriComponent),
})

// Raw URL parts. The Encoded side is what a URL directly provides (raw
// username/fragment, the URLSearchParams instance); the field schemas do
// the %-decoding and query parsing, failing with typed schema issues.
// ssh carries its user either in `?user=` (username then never %-decoded,
// matching the old `??` fallback) or in the URI username. The literal
// `userFrom` discriminates the variants so the remapping narrows cleanly.
const SshUrlPartsWithQueryUser = Schema.fieldsAssign({
  userFrom: Schema.Literal('query'),
  username: Schema.String,
  query: Schema.fromURLSearchParams(SshQueryWithUser),
})(SshUrlPartsCommon)

const SshUrlPartsWithUsername = Schema.fieldsAssign({
  userFrom: Schema.Literal('username'),
  username: Schema.StringFromUriComponent,
  query: Schema.fromURLSearchParams(SshQueryWithoutUser),
})(SshUrlPartsCommon)

export const SshUrlParts = Schema.Union([
  SshUrlPartsWithQueryUser,
  SshUrlPartsWithUsername,
])
