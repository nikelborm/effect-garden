import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'

// sing-box outbounds (upstream 1.14 schema) produced from subscription URIs.
//
// Mapping notes, derived by diffing Throne's parsed profiles against the raw
// subscription URIs they came from:
// - hysteria2: password is the URI *username*; obfs-password is the salamander
//   password; tls.server_name is `sni` (her links also carry it as `vcn`).
//   `pinSHA256` is the *certificate* SHA-256 as hex — Throne converts it to a
//   base64 list under tls.certificate_sha256, a field upstream sing-box no
//   longer accepts. `tls_certificate_public_key_sha256` is identical in both
//   and is the pin upstream kept, so only that one is emitted.
// - ssh: `private_key`/`host_key` query values are base64-encoded PEM /
//   authorized_keys line; both are decoded back to the plain forms sing-box
//   expects.

export class SubscriptionError extends Schema.TaggedError<
  SubscriptionError,
  { readonly brand: unique symbol }
>()('SubscriptionError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    SubscriptionError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    SubscriptionError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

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

export const Hysteria2Outbound = Schema.Struct({
  type: Schema.Literal('hysteria2'),
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
  password: Schema.String,
  tls: TlsOptions,
  obfs: Schema.optionalKey(ObfsOptions),
})

export interface Hysteria2Outbound
  extends Identity<typeof Hysteria2Outbound.Type> {}

export const SshOutbound = Schema.Struct({
  type: Schema.Literal('ssh'),
  tag: Schema.String,
  server: Schema.String,
  server_port: Schema.Finite,
  user: Schema.String,
  private_key: Schema.String,
  host_key: Schema.Array(Schema.String),
})

export interface SshOutbound extends Identity<typeof SshOutbound.Type> {}

export const SubscriptionOutbound = Schema.Union([
  Hysteria2Outbound,
  SshOutbound,
])

export type SubscriptionOutbound = Hysteria2Outbound | SshOutbound

const decodeSubscriptionOutboundResult =
  Schema.decodeUnknownResult(SubscriptionOutbound)

const base64Decode = (value: string): string =>
  Buffer.from(value, 'base64').toString('utf8')

const maybeBase64Decode = (value: string): string => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value)) return value
  const decoded = base64Decode(value)
  return decoded.includes('BEGIN') || decoded.includes('ssh-') ? decoded : value
}

const parseHysteria2 = (url: URL, name: string): Hysteria2Outbound => {
  const q = url.searchParams
  const publicKeyPin = q.get('tls_certificate_public_key_sha256')
  const insecure = q.get('insecure')
  const obfs = q.get('obfs')
  const alpn = q.get('alpn')
  return {
    type: 'hysteria2',
    tag: name,
    server: url.hostname,
    server_port: url.port !== '' ? Number(url.port) : 443,
    password: decodeURIComponent(url.username),
    tls: {
      enabled: true,
      server_name: q.get('sni') ?? q.get('vcn') ?? url.hostname,
      alpn: alpn !== null && alpn !== '' ? [alpn] : ['h3'],
      ...(publicKeyPin !== null && publicKeyPin !== ''
        ? { certificate_public_key_sha256: [publicKeyPin] }
        : {}),
      ...(insecure === '1' || insecure === 'true' ? { insecure: true } : {}),
    },
    ...(obfs !== null && obfs !== ''
      ? { obfs: { type: obfs, password: q.get('obfs-password') ?? '' } }
      : {}),
  }
}

const parseSsh = (url: URL, name: string): SshOutbound => {
  const q = url.searchParams
  const hostKeyRaw = q.get('host_key')
  const hostKey =
    hostKeyRaw !== null && hostKeyRaw !== ''
      ? maybeBase64Decode(hostKeyRaw).trim()
      : ''
  return {
    type: 'ssh',
    tag: name,
    server: url.hostname,
    server_port: url.port !== '' ? Number(url.port) : 22,
    user: q.get('user') ?? decodeURIComponent(url.username),
    private_key: maybeBase64Decode(q.get('private_key') ?? ''),
    host_key: hostKey !== '' ? [hostKey] : [],
  }
}

const parseLink = (
  line: string,
): Result.Result<SubscriptionOutbound, SubscriptionError> =>
  Result.gen(function* () {
    const url = yield* Result.try({
      try: () => new URL(line),
      catch: SubscriptionError.fromUnknownCause,
    })
    const name = yield* Result.try({
      try: () =>
        url.hash !== '' ? decodeURIComponent(url.hash.slice(1)) : url.hostname,
      catch: SubscriptionError.fromUnknownCause,
    })
    if (url.protocol === 'hysteria2:' || url.protocol === 'hy2:')
      return yield* Result.try({
        try: () => parseHysteria2(url, name),
        catch: SubscriptionError.fromUnknownCause,
      })
    if (url.protocol === 'ssh:')
      return yield* Result.try({
        try: () => parseSsh(url, name),
        catch: SubscriptionError.fromUnknownCause,
      })
    return yield* Result.fail(
      SubscriptionError.make({
        message: `unsupported subscription link scheme "${url.protocol}" in profile "${name}"`,
      }),
    )
  })

const looksLikeLinkList = (text: string): boolean =>
  text
    .split('\n')
    .filter(line => line.trim() !== '')
    .every(line => /^[a-z][a-z0-9+.-]*:\/\//i.test(line.trim()))

// Whole-document base64 of a link list, or the link list itself. Other
// Throne formats (Clash YAML, sing-box JSON, SIP008) are deliberately out of
// scope v1: the subscription this targets is a base64 link list.
export const parseSubscription = (
  raw: string,
): Result.Result<Array<SubscriptionOutbound>, SubscriptionError> =>
  Result.gen(function* () {
    const text = raw.trim()
    let lines: Array<string>
    if (looksLikeLinkList(text)) lines = text.split('\n')
    else {
      const decoded = base64Decode(text.replace(/\s+/g, ''))
      if (!looksLikeLinkList(decoded))
        return yield* Result.fail(
          SubscriptionError.make({
            message: 'subscription is neither a link list nor base64 of one',
          }),
        )
      lines = decoded.split('\n')
    }
    const outbounds: Array<SubscriptionOutbound> = []
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed !== '') outbounds.push(yield* parseLink(trimmed))
    }
    if (outbounds.length === 0)
      return yield* Result.fail(
        SubscriptionError.make({
          message: 'subscription contained no profiles',
        }),
      )
    // Validate our own output against the outbound schemas.
    for (const outbound of outbounds)
      yield* Result.mapError(
        decodeSubscriptionOutboundResult(outbound),
        SubscriptionError.passthroughCause(
          'subscription contained a profile that does not match the outbound schema',
        ),
      )
    return outbounds
  })
