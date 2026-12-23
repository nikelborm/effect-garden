import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

// Shared pieces of the per-protocol link codecs (`./hysteria/`, `./ssh/`):
// the Encoded side is one subscription URI line and the Type side is the
// sing-box outbound, so the outbound schema stays usable as plain JSON in
// the rendered sing-box config.

// Link codec base: one subscription URI line decoded to a URL, so the
// Link assembler can check the protocol and decode on to UrlParts.
export const LinkUrl = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  // TODO: why not Schema.decodeTo(Schema.URLFromString), ??
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
)

// URL <-> UrlParts getters, parameterized by scheme. A protocol whose
// decode needs more than extraction (ssh's `userFrom` discriminator) wraps
// `urlPartsBaseFromUrl` itself instead of using this.
export const makeUrlPartsTransformation = <Encoded extends UrlPartsEncodedBase>(
  scheme: string,
  urlToUrlPartsEncoded: (url: URL) => Encoded,
) =>
  SchemaTransformation.makeTransformation({
    decode: SchemaGetter.transform<Encoded, URL>(urlToUrlPartsEncoded),
    encode: SchemaGetter.compose(
      SchemaGetter.transform<string, Encoded>(urlParts =>
        hrefFromUrlParts(scheme, urlParts),
      ),
      SchemaTransformation.urlFromString.decode,
    ) as SchemaGetter.Getter<URL, Encoded, never>,
  })

export const outboundCommonFields = {
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
}

export const optionalStringArray = Schema.String.pipe(
  Schema.Array,
  Schema.optionalKey,
)

// JSON-string codec with the 2-space pretty printing every persisted JSON
// file in this app uses (user config, rendered sing-box config,
// last-update record).
export const jsonStringCodec = <S extends Schema.Constraint>(schema: S) =>
  Schema.fromJsonString(schema, { space: 2 })

export const urlPartsBaseFromUrl = (url: URL): UrlPartsEncodedBase => ({
  hostname: url.hostname,
  port: url.port,
  username: url.username,
  ...(url.hash !== '' ? { fragment: url.hash.slice(1) } : {}),
  query: url.searchParams,
})

export const hrefFromUrlParts = (
  scheme: string,
  urlParts: UrlPartsEncodedBase,
): string => {
  const queryString = urlParts.query.toString()
  const hrefSegments = [scheme, urlParts.username, '@', urlParts.hostname]
  if (urlParts.port !== '') hrefSegments.push(`:${urlParts.port}`)
  if (queryString !== '') hrefSegments.push(`?${queryString}`)
  if (urlParts.fragment !== undefined)
    hrefSegments.push(`#${urlParts.fragment}`)
  return hrefSegments.join('')
}

export const outboundBaseFromUrlParts = <Type extends string>(
  type: Type,
  urlParts: UrlPartsBase,
  defaultPort: number,
) => ({
  type,
  tag: urlParts.fragment ?? urlParts.hostname,
  server: urlParts.hostname,
  server_port: urlParts.port !== '' ? Number(urlParts.port) : defaultPort,
})

export const urlPartsBaseFromOutbound = (outbound: {
  readonly server: string
  readonly server_port: number
  readonly tag: string
}) => ({
  hostname: outbound.server,
  port: String(outbound.server_port),
  fragment: outbound.tag,
})

// The fields every protocol's UrlParts Encoded side shares. Decoding is
// pure extraction from the URL; encoding builds the href string purely
// (Encoded username, fragment and query are already %-encoded) and lets the
// built-in urlFromString decode getter parse it, so an invalid host/port
// fails as a typed issue instead of a thrown `new URL`.
export interface UrlPartsEncodedBase {
  readonly hostname: string
  readonly port: string
  readonly username: string
  readonly fragment?: string
  readonly query: URLSearchParams
}

// The fields every sing-box outbound shares, in both directions:
// tag falls back to the hostname, and a missing port takes the protocol's
// default.
export interface UrlPartsBase {
  readonly hostname: string
  readonly port: string
  readonly fragment?: string
}
