import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { RpiVpnError, toRpiVpnError } from "./Errors.ts";

// User-facing configuration. One route rule here is intentionally *not* a
// sing-box rule: a rule may carry several matcher lists (domain suffixes AND
// IPs AND rule-sets, as in Throne's "Simple Address Bypass"), while sing-box
// ANDs the fields of a single rule. The renderer splits one of these into
// one sing-box rule per matcher list, which is the behaviour Throne users
// actually mean.
export const RouteRuleConfig = Schema.Struct({
	name: Schema.String,
	outbound: Schema.Literals(["direct", "proxy"]),
	// "" = any protocol. "dns" renders as a hijack-dns rule.
	protocol: Schema.String,
	domainSuffix: Schema.Array(Schema.String),
	ipCidr: Schema.Array(Schema.String),
	// Built-in rule-set tag (see `ruleSetUrls`) or an https .srs URL.
	ruleSet: Schema.Array(Schema.String),
	processName: Schema.Array(Schema.String),
	processPath: Schema.Array(Schema.String),
});

export type RouteRuleConfig = typeof RouteRuleConfig.Type;

export const UserConfig = Schema.Struct({
	selectedProfile: Schema.String,
	// The subscription endpoint is UA-sensitive (its SSH entries are only
	// served to Throne's UA); kept configurable for that reason.
	subscriptionUserAgent: Schema.String,
	// Cron expression (Effect Cron) for subscription refreshes.
	updateCron: Schema.String,
	tunInterface: Schema.String,
	tunAddress: Schema.Array(Schema.String),
	tunMtu: Schema.Finite,
	mixedPort: Schema.Finite,
	// dns:// URLs understood by the renderer: "tls://8.8.8.8", "https://8.8.8.8/dns-query".
	dnsRemoteUrls: Schema.Array(Schema.String),
	dnsDisableCache: Schema.Boolean,
	// Ranges excluded from the TUN at kernel level (route_exclude_address).
	privateCidrs: Schema.Array(Schema.String),
	// LAN ranges: also excluded from TUN and accepted in/out by the kill-switch.
	lanCidrs: Schema.Array(Schema.String),
	killSwitchEnabled: Schema.Boolean,
	// System user the sing-box child runs as (created by the SagerNet package).
	// "" means root.
	singBoxUser: Schema.String,
	ruleSetUrls: Schema.Record(Schema.String, Schema.String),
	rules: Schema.Array(RouteRuleConfig),
});

export type UserConfig = typeof UserConfig.Type;

export interface Paths {
	readonly configFile: string;
	readonly stateDir: string;
	readonly projectDir: string;
}

// Path resolution below reads the environment synchronously at startup
// (before the runtime exists); Config would force it Effectful for no gain.
// @effect-diagnostics-next-line processEnv:off
const homeDir = (): string => process.env["HOME"] ?? "/root";

export const projectDir = (): string => `${import.meta.dir}/..`;

export const resolvePaths = (overrides: {
	readonly config?: string | undefined;
	readonly stateDir?: string | undefined;
}): Paths => {
	const isRoot = process.getuid?.() === 0;
	const configFile =
		overrides.config ??
		// @effect-diagnostics-next-line processEnv:off
		process.env["RPI_VPN_CONFIG"] ??
		(isRoot
			? "/etc/rpi-vpn/config.json"
			: `${homeDir()}/.config/rpi-vpn/config.json`);
	const stateDir =
		overrides.stateDir ??
		// @effect-diagnostics-next-line processEnv:off
		process.env["RPI_VPN_STATE_DIR"] ??
		(isRoot ? "/var/lib/rpi-vpn" : `${homeDir()}/.local/state/rpi-vpn`);
	return { configFile, stateDir, projectDir: projectDir() };
};

export const loadConfig = (paths: Paths) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const text = yield* fs.readFileString(paths.configFile);
		return yield* Schema.decodeEffect(
			Schema.fromJsonString(UserConfig),
		)(text).pipe(
			Effect.mapError(
				(cause) =>
					new RpiVpnError({
						message: `config ${paths.configFile} is not valid JSON or does not match the schema: ${cause.message}`,
						cause,
					}),
			),
		);
	});

export const saveConfig = (paths: Paths, config: UserConfig) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		yield* fs.makeDirectory(path.dirname(paths.configFile), {
			recursive: true,
		});
		const tmp = `${paths.configFile}.tmp`;
		const encoded = yield* Schema.encodeEffect(
			Schema.fromJsonString(UserConfig, { space: 2 }),
		)(config).pipe(Effect.mapError((cause) => toRpiVpnError(cause)));
		yield* fs.writeFileString(tmp, `${encoded}\n`);
		yield* fs.rename(tmp, paths.configFile);
	});

export const stateFile = (paths: Paths, name: string): string =>
	`${paths.stateDir}/${name}`;
