import type { RouteRuleConfig, UserConfig } from './Config.ts'
import type {
  Hysteria2Outbound,
  SshOutbound,
  SubscriptionOutbound,
} from './Subscription.ts'

// Minimal upstream sing-box (1.14) config shapes we emit. Field spellings
// here follow upstream, not Throne's fork (which targets a patched 1.11).

export interface SelectorOutbound {
  readonly type: 'selector'
  readonly tag: string
  readonly outbounds: ReadonlyArray<string>
  readonly default: string
}

export interface DirectOutbound {
  readonly type: 'direct'
  readonly tag: string
}

export type Outbound =
  Hysteria2Outbound | SshOutbound | SelectorOutbound | DirectOutbound

export interface TunInbound {
  readonly type: 'tun'
  readonly tag: string
  readonly interface_name: string
  readonly address: ReadonlyArray<string>
  readonly mtu: number
  readonly auto_route: boolean
  readonly strict_route: boolean
  // Deliberately off: auto_redirect (nftables pre-matching) prevents the host
  // acting as a LAN gateway later. The kill-switch nft table covers the
  // fail-closed requirement instead.
  readonly auto_redirect: boolean
  readonly route_exclude_address: ReadonlyArray<string>
}

export interface MixedInbound {
  readonly type: 'mixed'
  readonly tag: string
  readonly listen: string
  readonly listen_port: number
}

export type Inbound = TunInbound | MixedInbound

export interface DnsServer {
  readonly type: string
  readonly tag: string
  readonly server?: string
  readonly server_port?: number
  readonly path?: string
  readonly detour?: string
  readonly domain_resolver?: string
  readonly predefined?: Record<string, ReadonlyArray<string>>
}

export interface DnsRule {
  readonly action: 'route'
  readonly server: string
  readonly domain_suffix?: ReadonlyArray<string>
  readonly rule_set?: ReadonlyArray<string>
}

export interface DnsConfig {
  readonly servers: ReadonlyArray<DnsServer>
  readonly rules: ReadonlyArray<DnsRule>
  readonly final: string
  readonly disable_cache: boolean
  readonly cache_capacity: number
}

export interface RouteRule {
  readonly action: string
  readonly outbound?: string
  readonly server?: string
  readonly protocol?: string
  readonly domain_suffix?: ReadonlyArray<string>
  readonly ip_cidr?: ReadonlyArray<string>
  readonly rule_set?: ReadonlyArray<string>
  readonly process_name?: ReadonlyArray<string>
  readonly process_path?: ReadonlyArray<string>
}

export interface RemoteRuleSet {
  readonly type: 'remote'
  readonly tag: string
  readonly format: 'binary'
  readonly url: string
  readonly update_interval: string
}

export interface RouteConfig {
  readonly rules: ReadonlyArray<RouteRule>
  readonly final: string
  readonly auto_detect_interface: boolean
  readonly default_domain_resolver: string
  readonly rule_set: ReadonlyArray<RemoteRuleSet>
}

export interface SingBoxConfig {
  readonly log: { readonly level: string }
  readonly inbounds: ReadonlyArray<Inbound>
  readonly outbounds: ReadonlyArray<Outbound>
  readonly dns: DnsConfig
  readonly route: RouteConfig
  readonly experimental: {
    readonly cache_file: { readonly enabled: boolean; readonly path: string }
  }
}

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
): string => {
  if (entry.startsWith('http://') || entry.startsWith('https://')) {
    const tag = urlRuleSetTag(entry)
    collected.set(tag, {
      type: 'remote',
      tag,
      format: 'binary',
      url: entry,
      update_interval: '1d',
    })
    return tag
  }
  const url = config.ruleSetUrls[entry]
  if (url === undefined)
    throw new Error(
      `unknown built-in rule-set "${entry}" (add it to ruleSetUrls)`,
    )
  collected.set(entry, {
    type: 'remote',
    tag: entry,
    format: 'binary',
    url,
    update_interval: '1d',
  })
  return entry
}

const remoteDnsServers = (config: UserConfig): Array<DnsServer> =>
  config.dnsRemoteUrls.map((raw, index) => {
    const server: DnsServer = raw.startsWith('tls://')
      ? {
          type: 'tls',
          tag: `dns-remote-${index}`,
          server: raw.slice('tls://'.length).replace(/:\d+$/, ''),
          detour: 'proxy',
          domain_resolver: 'dns-local',
        }
      : (() => {
          const url = new URL(raw)
          return {
            type: 'https',
            tag: `dns-remote-${index}`,
            server: url.hostname,
            server_port: url.port !== '' ? Number(url.port) : 443,
            path: url.pathname,
            detour: 'proxy',
            domain_resolver: 'dns-local',
          }
        })()
    return server
  })

const splitRule = (
  rule: RouteRuleConfig,
  config: UserConfig,
  collected: Map<string, RemoteRuleSet>,
): Array<RouteRule> => {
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
    const tags = rule.ruleSet.map(entry =>
      resolveRuleSet(entry, config, collected),
    )
    out.push({ ...base, rule_set: tags })
  }
  if (out.length === 0)
    throw new Error(`route rule "${rule.name}" has no matchers`)
  return out
}

export interface RenderedConfig {
  readonly config: SingBoxConfig
  readonly profileNames: ReadonlyArray<string>
}

export const renderSingBoxConfig = (
  config: UserConfig,
  outbounds: ReadonlyArray<SubscriptionOutbound>,
  cacheFile: string,
): RenderedConfig => {
  const profileNames = outbounds.map(outbound => outbound.tag)
  if (!profileNames.includes(config.selectedProfile))
    throw new Error(
      `selected profile "${config.selectedProfile}" not in subscription (available: ${profileNames.join(', ')})`,
    )

  const collectedRuleSets = new Map<string, RemoteRuleSet>()
  const routeRules: Array<RouteRule> = [{ action: 'sniff' }]
  // No hosts/predefined DNS rule: upstream's hosts transport NXDOMAINs
  // whatever it cannot answer (Throne gates it with a fork-only field), so
  // an unconditional rule here would break all resolution. dns-local
  // (system resolver, incl. /etc/hosts) covers localhost instead.
  const dnsRules: Array<DnsRule> = []
  for (const rule of config.rules) {
    routeRules.push(...splitRule(rule, config, collectedRuleSets))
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
    const geosites = rule.ruleSet.filter(entry => entry.startsWith('geosite-'))
    if (geosites.length > 0) {
      const tags = geosites.map(entry =>
        resolveRuleSet(entry, config, collectedRuleSets),
      )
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

  const remotes = remoteDnsServers(config)
  const firstRemote = remotes[0]
  if (firstRemote === undefined)
    throw new Error('dnsRemoteUrls must contain at least one server')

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
}
