import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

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

// URL <-> UrlParts getters. Decoding is pure extraction to the Encoded
// side. Encoding builds the href string purely (Encoded username,
// fragment and query are already %-encoded) and lets the built-in
// urlFromString decode getter parse it, so an invalid host/port fails
// as a typed issue instead of a thrown `new URL`.
const sshUrlPartsFromUrl = SchemaGetter.transform<
  typeof SshUrlParts.Encoded,
  URL
>(url => {
  const base = {
    hostname: url.hostname,
    port: url.port,
    username: url.username,
    ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
    query: url.searchParams,
  }
  return url.searchParams.get('user') !== null
    ? { userFrom: 'query' as const, ...base }
    : { userFrom: 'username' as const, ...base }
})

const hrefFromSshUrlParts = SchemaGetter.transform<
  string,
  typeof SshUrlParts.Encoded
>(parts => {
  const query = parts.query.toString()
  const segments = ['ssh://', parts.username, '@', parts.hostname]
  if (parts.port !== '') segments.push(`:${parts.port}`)
  if (query !== '') segments.push(`?${query}`)
  if (parts.fragment !== undefined) segments.push(`#${parts.fragment}`)
  return segments.join('')
})

const urlFromSshUrlParts = SchemaGetter.compose(
  hrefFromSshUrlParts,
  SchemaTransformation.urlFromString.decode,
)

export const sshUrlPartsTransformation =
  SchemaTransformation.makeTransformation({
    decode: sshUrlPartsFromUrl,
    encode: urlFromSshUrlParts,
  })

// Link codec base: one subscription URI line decoded to a URL, so the
// Link assembler can check the protocol and decode on to UrlParts.
export const LinkUrl = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
)

export const isSshUrl = Schema.makeFilter(
  (url: URL) => url.protocol === 'ssh:' && url.hostname !== '',
  { expected: 'an ssh:// link' },
)
