import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'
import type { Identity } from '@evadev/effect-helpers/Identity.ts'

import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import type { RouteRuleConfig, UserConfig } from './Config.ts'
import { optionalStringArray } from './common.ts'
import { sha256Hex } from './Hash.ts'
import {
  HyTwoOutbound,
  type HyTwoOutboundType,
} from './hysteria/2UrlPartsToOutbound.ts'
import type { SubscriptionOutbound } from './Subscription.ts'
import { SshOutbound, type SshOutboundType } from './ssh/2UrlPartsToOutbound.ts'

const method = fn`SingBox`

export const { renderSingBoxConfig } = method('renderSingBoxConfig')(function* (
  config: UserConfig,
  outbounds: ReadonlyArray<SubscriptionOutbound>,
  cacheDbFilePath: string,
) {
  const profileNames = outbounds.map(outbound => outbound.tag)
  if (!profileNames.includes(config.selectedProfile))
    return yield* SingBoxError.fromMessage`selected profile "${config.selectedProfile}" not in subscription (available: ${profileNames.join(', ')})`

  const collectedRemoteRuleSets = new Map<string, RemoteRuleSet>()
  const routeRules: Array<RouteRule> = [{ action: 'sniff' }]
  // No hosts/predefined DNS rule: upstream's hosts transport NXDOMAINs
  // whatever it cannot answer (Throne gates it with a fork-only field), so
  // an unconditional rule here would break all resolution. dns-local
  // (system resolver, incl. /etc/hosts) covers localhost instead.
  const dnsRules: Array<DnsRule> = []
  for (const routeRuleConfig of config.rules) {
    routeRules.push(
      ...(yield* splitRule(routeRuleConfig, config, collectedRemoteRuleSets)),
    )
    // Mirror direct/proxy sites into DNS so their names resolve through the
    // matching resolver instead of always through the remote one (Throne's
    // generated-DNS behaviour, kept deliberately).
    const dnsServerTag =
      routeRuleConfig.outbound === 'proxy' ? 'dns-remote-0' : 'dns-local'
    if (routeRuleConfig.domainSuffix.length > 0)
      dnsRules.push({
        action: 'route',
        server: dnsServerTag,
        domain_suffix: routeRuleConfig.domainSuffix,
      })
    const geositeRuleSetEntries = routeRuleConfig.ruleSet.filter(ruleSetEntry =>
      ruleSetEntry.startsWith('geosite-'),
    )
    if (geositeRuleSetEntries.length > 0)
      dnsRules.push({
        action: 'route',
        server: dnsServerTag,
        rule_set: yield* resolveRuleSets(
          geositeRuleSetEntries,
          config,
          collectedRemoteRuleSets,
        ),
      })
  }

  const directIpCidrs = config.rules
    .filter(routeRuleConfig => routeRuleConfig.outbound === 'direct')
    .flatMap(routeRuleConfig => routeRuleConfig.ipCidr.map(toPrefix))
  const tunRouteExcludeAddresses = dedupe(
    [...config.privateCidrs, ...config.lanCidrs, ...directIpCidrs].map(
      toPrefix,
    ),
  )

  const remoteDnsServerList = yield* remoteDnsServers(config)
  const firstRemoteDnsServer = remoteDnsServerList[0]
  if (firstRemoteDnsServer === undefined)
    return yield* SingBoxError.fromMessage`dnsRemoteUrls must contain at least one server`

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
      route_exclude_address: tunRouteExcludeAddresses,
    },
  ]
  if (config.mixedPort > 0)
    inbounds.push({
      type: 'mixed',
      tag: 'mixed-in',
      listen: '127.0.0.1',
      listen_port: config.mixedPort,
    })

  const renderedSingBoxConfig: RenderedConfig = {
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
        servers: [{ type: 'local', tag: 'dns-local' }, ...remoteDnsServerList],
        rules: dnsRules,
        final: firstRemoteDnsServer.tag,
        disable_cache: config.dnsDisableCache,
        cache_capacity: 65536,
      },
      route: {
        rules: routeRules,
        final: 'proxy',
        auto_detect_interface: true,
        default_domain_resolver: 'dns-local',
        rule_set: [...collectedRemoteRuleSets.values()],
      },
      experimental: { cache_file: { enabled: true, path: cacheDbFilePath } },
    },
  }
  return renderedSingBoxConfig
})

const { splitRule } = method('splitRule')(function* (
  routeRuleConfig: RouteRuleConfig,
  config: UserConfig,
  collectedRemoteRuleSets: Map<string, RemoteRuleSet>,
) {
  const singBoxOutboundTag =
    routeRuleConfig.outbound === 'proxy' ? 'proxy' : 'direct'
  if (routeRuleConfig.protocol === 'dns')
    return [{ protocol: 'dns', action: 'hijack-dns' }]
  const baseRouteRule = { action: 'route', outbound: singBoxOutboundTag }
  const splitRouteRules: Array<RouteRule> = []
  if (routeRuleConfig.processPath.length > 0)
    splitRouteRules.push({
      ...baseRouteRule,
      process_path: routeRuleConfig.processPath,
    })
  if (routeRuleConfig.processName.length > 0)
    splitRouteRules.push({
      ...baseRouteRule,
      process_name: routeRuleConfig.processName,
    })
  if (routeRuleConfig.domainSuffix.length > 0)
    splitRouteRules.push({
      ...baseRouteRule,
      domain_suffix: routeRuleConfig.domainSuffix,
    })
  if (routeRuleConfig.ipCidr.length > 0)
    splitRouteRules.push({
      ...baseRouteRule,
      ip_cidr: routeRuleConfig.ipCidr.map(toPrefix),
    })
  if (routeRuleConfig.ruleSet.length > 0)
    splitRouteRules.push({
      ...baseRouteRule,
      rule_set: yield* resolveRuleSets(
        routeRuleConfig.ruleSet,
        config,
        collectedRemoteRuleSets,
      ),
    })
  if (splitRouteRules.length === 0)
    return yield* SingBoxError.fromMessage`route rule "${routeRuleConfig.name}" has no matchers`
  return splitRouteRules
})

const { resolveRuleSets } = method('resolveRuleSets')(function* (
  ruleSetEntries: ReadonlyArray<string>,
  config: UserConfig,
  collectedRemoteRuleSets: Map<string, RemoteRuleSet>,
) {
  const resolvedRuleSetTags: Array<string> = []
  for (const ruleSetEntry of ruleSetEntries)
    resolvedRuleSetTags.push(
      yield* resolveRuleSet(ruleSetEntry, config, collectedRemoteRuleSets),
    )
  return resolvedRuleSetTags
})

const { resolveRuleSet } = method('resolveRuleSet')(function* (
  ruleSetEntry: string,
  config: UserConfig,
  collectedRemoteRuleSets: Map<string, RemoteRuleSet>,
) {
  const entryIsUrl =
    ruleSetEntry.startsWith('http://') || ruleSetEntry.startsWith('https://')
  const ruleSetUrl = entryIsUrl
    ? ruleSetEntry
    : config.ruleSetUrls[ruleSetEntry]
  if (ruleSetUrl === undefined)
    return yield* SingBoxError.fromMessage`unknown built-in rule-set "${ruleSetEntry}" (add it to ruleSetUrls)`
  const ruleSetTag = entryIsUrl
    ? yield* urlRuleSetTag(ruleSetEntry)
    : ruleSetEntry
  collectedRemoteRuleSets.set(ruleSetTag, {
    type: 'remote',
    tag: ruleSetTag,
    format: 'binary',
    url: ruleSetUrl,
    update_interval: '1d',
  })
  return ruleSetTag
})

const { urlRuleSetTag } = method('urlRuleSetTag')(function* (
  remoteRuleSetUrl: string,
) {
  const ruleSetUrlFileName = remoteRuleSetUrl.split('/').pop() ?? 'ruleset.srs'
  const ruleSetFileNameStem = ruleSetUrlFileName
    .replace(/\.(srs|json)$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
  const ruleSetUrlHashSuffix = (yield* sha256Hex(remoteRuleSetUrl)).slice(0, 8)
  return `${ruleSetFileNameStem}-${ruleSetUrlHashSuffix}`
})

const { remoteDnsServers } = method('remoteDnsServers')(function* (
  config: UserConfig,
) {
  const remoteDnsServersList: Array<DnsServer> = []
  for (const [index, dnsRemoteUrl] of config.dnsRemoteUrls.entries()) {
    if (dnsRemoteUrl.startsWith('tls://'))
      remoteDnsServersList.push({
        type: 'tls',
        tag: `dns-remote-${index}`,
        server: dnsRemoteUrl.slice('tls://'.length).replace(/:\d+$/, ''),
        detour: 'proxy',
        domain_resolver: 'dns-local',
      })
    else {
      const parsedDnsRemoteUrl = yield* Effect.try({
        try: () => new URL(dnsRemoteUrl),
        catch: SingBoxError.fromUnknownCause,
      })
      remoteDnsServersList.push({
        type: 'https',
        tag: `dns-remote-${index}`,
        server: parsedDnsRemoteUrl.hostname,
        server_port:
          parsedDnsRemoteUrl.port !== ''
            ? Number(parsedDnsRemoteUrl.port)
            : 443,
        path: parsedDnsRemoteUrl.pathname,
        detour: 'proxy',
        domain_resolver: 'dns-local',
      })
    }
  }
  return remoteDnsServersList
})

export class SingBoxError extends TaggedMessageError<SingBoxError>()(
  'SingBoxError',
) {}

// Minimal upstream sing-box (1.14) config shapes we emit. Field spellings
// here follow upstream, not Throne's fork (which targets a patched 1.11).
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
  HyTwoOutbound,
  SshOutbound,
  SelectorOutbound,
  DirectOutbound,
])

export type Outbound =
  HyTwoOutboundType | SshOutboundType | SelectorOutbound | DirectOutbound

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
  domain_suffix: optionalStringArray,
  rule_set: optionalStringArray,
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
  domain_suffix: optionalStringArray,
  ip_cidr: optionalStringArray,
  rule_set: optionalStringArray,
  process_name: optionalStringArray,
  process_path: optionalStringArray,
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

export const RenderedConfig = Schema.Struct({
  config: SingBoxConfig,
  profileNames: Schema.Array(Schema.String),
})

export interface RenderedConfig extends Identity<typeof RenderedConfig.Type> {}

const dedupe = (cidrOrIpValues: ReadonlyArray<string>): Array<string> => [
  ...new Set(cidrOrIpValues),
]

// Upstream sing-box parses these fields as netip.Prefix: a bare IP is an
// error there (Throne configs carry bare IPs in ip lists), so add the host mask.
const toPrefix = (ipOrCidrValue: string): string =>
  ipOrCidrValue.includes('/')
    ? ipOrCidrValue
    : ipOrCidrValue.includes(':')
      ? `${ipOrCidrValue}/128`
      : `${ipOrCidrValue}/32`
