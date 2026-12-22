import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'

import type { RouteRuleConfig, UserConfig } from './Config.ts'
import {
  Hysteria2Outbound,
  SshOutbound,
  type SubscriptionOutbound,
} from './Subscription.ts'

// Minimal upstream sing-box (1.14) config shapes we emit. Field spellings
// here follow upstream, not Throne's fork (which targets a patched 1.11).

export class SingBoxError extends Schema.TaggedError<
  SingBoxError,
  { readonly brand: unique symbol }
>()('SingBoxError', {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}) {
  static passthroughCause = (message: string) => (cause: Error) =>
    SingBoxError.make({ message, cause })

  static fromUnknownCause = (cause: unknown) =>
    SingBoxError.make({
      message: cause instanceof Error ? cause.message : 'Unknown err',
      cause: cause instanceof Error ? cause : new Error(String(cause)),
    })
}

export const SelectorOutbound = Schema.Struct({
  type: Schema.Literal('selector'),
  tag: Schema.String,
  outbounds: Schema.Array(Schema.String),
  default: Schema.String,
})

export interface SelectorOutbound
  extends Identity<typeof SelectorOutbound.Type> {}

export const DirectOutbound = Schema.Struct({
  type: Schema.Literal('direct'),
  tag: Schema.String,
})

export interface DirectOutbound extends Identity<typeof DirectOutbound.Type> {}

export const Outbound = Schema.Union([
  Hysteria2Outbound,
  SshOutbound,
  SelectorOutbound,
  DirectOutbound,
])

export type Outbound =
  Hysteria2Outbound | SshOutbound | SelectorOutbound | DirectOutbound

export const TunInbound = Schema.Struct({
  type: Schema.Literal('tun'),
  tag: Schema.String,
  interface_name: Schema.String,
  address: Schema.Array(Schema.String),
  mtu: Schema.Finite,
  auto_route: Schema.Boolean,
  strict_route: Schema.Boolean,
  // Deliberately off: auto_redirect (nftables pre-matching) prevents the host
  // acting as a LAN gateway later. The kill-switch nft table covers the
  // fail-closed requirement instead.
  auto_redirect: Schema.Boolean,
  route_exclude_address: Schema.Array(Schema.String),
})

export interface TunInbound extends Identity<typeof TunInbound.Type> {}

export const MixedInbound = Schema.Struct({
  type: Schema.Literal('mixed'),
  tag: Schema.String,
  listen: Schema.String,
  listen_port: Schema.Finite,
})

export interface MixedInbound extends Identity<typeof MixedInbound.Type> {}

export const Inbound = Schema.Union([TunInbound, MixedInbound])

export type Inbound = TunInbound | MixedInbound

export const DnsServer = Schema.Struct({
  type: Schema.String,
  tag: Schema.String,
  server: Schema.optionalKey(Schema.String),
  server_port: Schema.optionalKey(Schema.Finite),
  path: Schema.optionalKey(Schema.String),
  detour: Schema.optionalKey(Schema.String),
  domain_resolver: Schema.optionalKey(Schema.String),
  predefined: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ),
})

export interface DnsServer extends Identity<typeof DnsServer.Type> {}

export const DnsRule = Schema.Struct({
  action: Schema.Literal('route'),
  server: Schema.String,
  domain_suffix: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  rule_set: Schema.String.pipe(Schema.Array, Schema.optionalKey),
})

export interface DnsRule extends Identity<typeof DnsRule.Type> {}

export const DnsConfig = Schema.Struct({
  servers: Schema.Array(DnsServer),
  rules: Schema.Array(DnsRule),
  final: Schema.String,
  disable_cache: Schema.Boolean,
  cache_capacity: Schema.Finite,
})

export interface DnsConfig extends Identity<typeof DnsConfig.Type> {}

export const RouteRule = Schema.Struct({
  action: Schema.String,
  outbound: Schema.optionalKey(Schema.String),
  server: Schema.optionalKey(Schema.String),
  protocol: Schema.optionalKey(Schema.String),
  domain_suffix: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  ip_cidr: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  rule_set: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  process_name: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  process_path: Schema.String.pipe(Schema.Array, Schema.optionalKey),
})

export interface RouteRule extends Identity<typeof RouteRule.Type> {}

export const RemoteRuleSet = Schema.Struct({
  type: Schema.Literal('remote'),
  tag: Schema.String,
  format: Schema.Literal('binary'),
  url: Schema.String,
  update_interval: Schema.String,
})

export interface RemoteRuleSet extends Identity<typeof RemoteRuleSet.Type> {}

export const RouteConfig = Schema.Struct({
  rules: Schema.Array(RouteRule),
  final: Schema.String,
  auto_detect_interface: Schema.Boolean,
  default_domain_resolver: Schema.String,
  rule_set: Schema.Array(RemoteRuleSet),
})

export interface RouteConfig extends Identity<typeof RouteConfig.Type> {}

export const SingBoxConfig = Schema.Struct({
  log: Schema.Struct({
    level: Schema.String,
  }),
  inbounds: Schema.Array(Inbound),
  outbounds: Schema.Array(Outbound),
  dns: DnsConfig,
  route: RouteConfig,
  experimental: Schema.Struct({
    cache_file: Schema.Struct({
      enabled: Schema.Boolean,
      path: Schema.String,
    }),
  }),
})

export interface SingBoxConfig extends Identity<typeof SingBoxConfig.Type> {}

const dedupe = (values: ReadonlyArray<string>): Array<string> => [
  ...new Set(values),
]

// Upstream sing-box parses these fields as netip.Prefix: a bare IP is an
// error there (Throne configs carry bare IPs in ip lists), so add the host mask.
const toPrefix = (value: string): string =>
  value.includes('/')
    ? value
    : value.includes(':')
      ? `${value}/128`
      : `${value}/32`

const urlRuleSetTag = (url: string): string => {
  const file = url.split('/').pop() ?? 'ruleset.srs'
  const stem = file
    .replace(/\.(srs|json)$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
  const suffix = new Bun.CryptoHasher('sha256')
    .update(url)
    .digest('hex')
    .slice(0, 8)
  return `${stem}-${suffix}`
}

const resolveRuleSet = (
  entry: string,
  config: UserConfig,
  collected: Map<string, RemoteRuleSet>,
): Result.Result<string, SingBoxError> => {
  if (entry.startsWith('http://') || entry.startsWith('https://')) {
    const tag = urlRuleSetTag(entry)
    collected.set(tag, {
      type: 'remote',
      tag,
      format: 'binary',
      url: entry,
      update_interval: '1d',
    })
    return Result.succeed(tag)
  }
  const url = config.ruleSetUrls[entry]
  if (url === undefined)
    return Result.fail(
      SingBoxError.make({
        message: `unknown built-in rule-set "${entry}" (add it to ruleSetUrls)`,
      }),
    )
  collected.set(entry, {
    type: 'remote',
    tag: entry,
    format: 'binary',
    url,
    update_interval: '1d',
  })
  return Result.succeed(entry)
}

const remoteDnsServers = (
  config: UserConfig,
): Result.Result<Array<DnsServer>, SingBoxError> =>
  Result.gen(function* () {
    const servers: Array<DnsServer> = []
    for (const [index, raw] of config.dnsRemoteUrls.entries()) {
      if (raw.startsWith('tls://'))
        servers.push({
          type: 'tls',
          tag: `dns-remote-${index}`,
          server: raw.slice('tls://'.length).replace(/:\d+$/, ''),
          detour: 'proxy',
          domain_resolver: 'dns-local',
        })
      else {
        const url = yield* Result.try({
          try: () => new URL(raw),
          catch: SingBoxError.fromUnknownCause,
        })
        servers.push({
          type: 'https',
          tag: `dns-remote-${index}`,
          server: url.hostname,
          server_port: url.port !== '' ? Number(url.port) : 443,
          path: url.pathname,
          detour: 'proxy',
          domain_resolver: 'dns-local',
        })
      }
    }
    return servers
  })

const splitRule = (
  rule: RouteRuleConfig,
  config: UserConfig,
  collected: Map<string, RemoteRuleSet>,
): Result.Result<Array<RouteRule>, SingBoxError> =>
  Result.gen(function* () {
    const outbound = rule.outbound === 'proxy' ? 'proxy' : 'direct'
    if (rule.protocol === 'dns')
      return [{ protocol: 'dns', action: 'hijack-dns' }]
    const base = { action: 'route', outbound }
    const out: Array<RouteRule> = []
    if (rule.processPath.length > 0)
      out.push({ ...base, process_path: rule.processPath })
    if (rule.processName.length > 0)
      out.push({ ...base, process_name: rule.processName })
    if (rule.domainSuffix.length > 0)
      out.push({ ...base, domain_suffix: rule.domainSuffix })
    if (rule.ipCidr.length > 0)
      out.push({ ...base, ip_cidr: rule.ipCidr.map(toPrefix) })
    if (rule.ruleSet.length > 0) {
      const tags: Array<string> = []
      for (const entry of rule.ruleSet)
        tags.push(yield* resolveRuleSet(entry, config, collected))
      out.push({ ...base, rule_set: tags })
    }
    if (out.length === 0)
      return yield* Result.fail(
        SingBoxError.make({
          message: `route rule "${rule.name}" has no matchers`,
        }),
      )
    return out
  })

export const RenderedConfig = Schema.Struct({
  config: SingBoxConfig,
  profileNames: Schema.Array(Schema.String),
})

export interface RenderedConfig extends Identity<typeof RenderedConfig.Type> {}

export const renderSingBoxConfig = (
  config: UserConfig,
  outbounds: ReadonlyArray<SubscriptionOutbound>,
  cacheFile: string,
): Result.Result<RenderedConfig, SingBoxError> =>
  Result.gen(function* () {
    const profileNames = outbounds.map(outbound => outbound.tag)
    if (!profileNames.includes(config.selectedProfile))
      return yield* Result.fail(
        SingBoxError.make({
          message: `selected profile "${config.selectedProfile}" not in subscription (available: ${profileNames.join(', ')})`,
        }),
      )

    const collectedRuleSets = new Map<string, RemoteRuleSet>()
    const routeRules: Array<RouteRule> = [{ action: 'sniff' }]
    // No hosts/predefined DNS rule: upstream's hosts transport NXDOMAINs
    // whatever it cannot answer (Throne gates it with a fork-only field), so
    // an unconditional rule here would break all resolution. dns-local
    // (system resolver, incl. /etc/hosts) covers localhost instead.
    const dnsRules: Array<DnsRule> = []
    for (const rule of config.rules) {
      routeRules.push(...(yield* splitRule(rule, config, collectedRuleSets)))
      // Mirror direct/proxy sites into DNS so their names resolve through the
      // matching resolver instead of always through the remote one (Throne's
      // generated-DNS behaviour, kept deliberately).
      const server = rule.outbound === 'proxy' ? 'dns-remote-0' : 'dns-local'
      if (rule.domainSuffix.length > 0)
        dnsRules.push({
          action: 'route',
          server,
          domain_suffix: rule.domainSuffix,
        })
      const geosites = rule.ruleSet.filter(entry =>
        entry.startsWith('geosite-'),
      )
      if (geosites.length > 0) {
        const tags: Array<string> = []
        for (const entry of geosites)
          tags.push(yield* resolveRuleSet(entry, config, collectedRuleSets))
        dnsRules.push({ action: 'route', server, rule_set: tags })
      }
    }

    const directIpCidrs = config.rules
      .filter(rule => rule.outbound === 'direct')
      .flatMap(rule => rule.ipCidr.map(toPrefix))
    const routeExclude = dedupe(
      [...config.privateCidrs, ...config.lanCidrs, ...directIpCidrs].map(
        toPrefix,
      ),
    )

    const remotes = yield* remoteDnsServers(config)
    const firstRemote = remotes[0]
    if (firstRemote === undefined)
      return yield* Result.fail(
        SingBoxError.make({
          message: 'dnsRemoteUrls must contain at least one server',
        }),
      )

    const inbounds: Array<Inbound> = [
      {
        type: 'tun',
        tag: 'tun-in',
        interface_name: config.tunInterface,
        address: config.tunAddress,
        mtu: config.tunMtu,
        auto_route: true,
        strict_route: false,
        auto_redirect: false,
        route_exclude_address: routeExclude,
      },
    ]
    if (config.mixedPort > 0)
      inbounds.push({
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: config.mixedPort,
      })

    return {
      profileNames,
      config: {
        log: { level: 'info' },
        inbounds,
        outbounds: [
          ...outbounds,
          {
            type: 'selector',
            tag: 'proxy',
            outbounds: profileNames,
            default: config.selectedProfile,
          },
          { type: 'direct', tag: 'direct' },
        ],
        dns: {
          servers: [{ type: 'local', tag: 'dns-local' }, ...remotes],
          rules: dnsRules,
          final: firstRemote.tag,
          disable_cache: config.dnsDisableCache,
          cache_capacity: 65536,
        },
        route: {
          rules: routeRules,
          final: 'proxy',
          auto_detect_interface: true,
          default_domain_resolver: 'dns-local',
          rule_set: [...collectedRuleSets.values()],
        },
        experimental: { cache_file: { enabled: true, path: cacheFile } },
      },
    }
  })
