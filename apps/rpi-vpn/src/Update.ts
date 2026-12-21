import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { Paths, UserConfig } from "./Config.ts";
import { stateFile } from "./Config.ts";
import { runCaptureOrEcho, sha256 } from "./Process.ts";
import { renderSingBoxConfig } from "./SingBox.ts";
import {
	parseSubscription,
	type SubscriptionOutbound,
} from "./Subscription.ts";

export interface UpdateResult {
	readonly changed: boolean;
	readonly hash: string;
	readonly profiles: ReadonlyArray<string>;
	readonly selected: string;
}

const writeSecretFile = (paths: Paths, name: string, content: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		yield* fs.makeDirectory(paths.stateDir, { recursive: true });
		const file = stateFile(paths, name);
		yield* fs.writeFileString(file, content);
		// Rendered config and cached subscription contain credentials: owner-only.
		yield* runCaptureOrEcho("chmod", ["600", file]);
		// The sing-box child runs as the `sing-box` user; hand it the config.
		yield* runCaptureOrEcho("chown", ["sing-box:sing-box", file]);
		yield* runCaptureOrEcho("chmod", ["640", file]);
	});

const fetchOnce = (
	url: string,
	useProxy: boolean,
	mixedPort: number,
	userAgent: string,
) =>
	Effect.tryPromise({
		try: async () => {
			const init: RequestInit & { readonly proxy?: string } = {
				headers: { "User-Agent": userAgent },
				...(useProxy ? { proxy: `http://127.0.0.1:${mixedPort}` } : {}),
			};
			const response = await fetch(url, init);
			if (!response.ok)
				throw new Error(`subscription fetch HTTP ${response.status}`);
			return await response.text();
		},
		catch: (cause) =>
			cause instanceof Error ? cause : new Error(String(cause)),
	});

// When the kill-switch is active, fetching direct would be dropped anyway
// (and must stay dropped), so updates go through sing-box's local mixed
// inbound. Before the first `up` (no kill-switch yet) a direct fetch is the
// bootstrap path.
export const fetchSubscription = (
	paths: Paths,
	config: UserConfig,
	allowDirect: boolean,
) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const urlFile = stateFile(paths, "subscription.url");
		const url = (yield* fs
			.readFileString(urlFile)
			.pipe(
				Effect.catch(() =>
					Effect.fail(
						new Error(
							`no subscription URL at ${urlFile} (create it with: printf '%s' 'URL' | sudo tee ${urlFile} >/dev/null && sudo chmod 600 ${urlFile})`,
						),
					),
				),
			)).trim();
		if (url === "")
			return yield* Effect.fail(
				new Error(`subscription URL file ${urlFile} is empty`),
			);
		const viaProxy = yield* fs.exists(stateFile(paths, "killswitch.active"));
		const raw = yield* fetchOnce(
			url,
			viaProxy,
			config.mixedPort,
			config.subscriptionUserAgent,
		).pipe(
			Effect.catch((cause) =>
				viaProxy || !allowDirect
					? Effect.fail(
							new Error(
								`subscription fetch failed (through local proxy): ${cause.message}`,
							),
						)
					: Effect.logWarning(
							`proxy fetch failed (${cause.message}), retrying direct`,
						).pipe(
							Effect.andThen(
								fetchOnce(
									url,
									false,
									config.mixedPort,
									config.subscriptionUserAgent,
								),
							),
						),
			),
		);
		return raw;
	});

export const renderFromRaw = (paths: Paths, config: UserConfig, raw: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const outbounds: Array<SubscriptionOutbound> = yield* Effect.try({
			try: () => parseSubscription(raw),
			catch: (cause) =>
				cause instanceof Error ? cause : new Error(String(cause)),
		});
		const rendered = yield* Effect.try({
			try: () =>
				renderSingBoxConfig(config, outbounds, stateFile(paths, "cache.db")),
			catch: (cause) =>
				cause instanceof Error ? cause : new Error(String(cause)),
		});
		const text = `${JSON.stringify(rendered.config, null, 2)}\n`;
		const hash = sha256(text);
		const hashFile = stateFile(paths, "desired.hash");
		const previous = yield* fs
			.readFileString(hashFile)
			.pipe(Effect.catch(() => Effect.succeed("")));
		const changed = previous.trim() !== hash;
		if (changed) {
			yield* writeSecretFile(paths, "sing-box.json", text);
			yield* fs.writeFileString(hashFile, `${hash}\n`);
		}
		yield* fs.writeFileString(
			stateFile(paths, "last-update.json"),
			`${JSON.stringify(
				{
					at: new Date().toISOString(),
					hash,
					selected: config.selectedProfile,
					profiles: rendered.profileNames,
				},
				null,
				2,
			)}\n`,
		);
		return {
			changed,
			hash,
			profiles: rendered.profileNames,
			selected: config.selectedProfile,
		} satisfies UpdateResult;
	});

export const updateSubscription = (
	paths: Paths,
	config: UserConfig,
	allowDirect: boolean,
) =>
	Effect.gen(function* () {
		const raw = yield* fetchSubscription(paths, config, allowDirect);
		yield* writeSecretFile(
			paths,
			"subscription.txt",
			raw.endsWith("\n") ? raw : `${raw}\n`,
		);
		return yield* renderFromRaw(paths, config, raw);
	});

export const readCachedRaw = (paths: Paths) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		return yield* fs
			.readFileString(stateFile(paths, "subscription.txt"))
			.pipe(
				Effect.catch(() =>
					Effect.fail(
						new Error(
							`no cached subscription at ${stateFile(paths, "subscription.txt")} — run \`update\` first`,
						),
					),
				),
			);
	});

export const desiredOutbounds = (paths: Paths) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const file = stateFile(paths, "sing-box.json");
		const text = yield* fs.readFileString(file);
		const parsed = JSON.parse(text) as {
			outbounds?: Array<{ server?: unknown }>;
		};
		const servers = (parsed.outbounds ?? []).flatMap((outbound) =>
			typeof outbound.server === "string" ? [outbound.server] : [],
		);
		// Rebuild minimal outbound views for kill-switch endpoint extraction.
		return servers.map(
			(server) => ({ server }) as unknown as SubscriptionOutbound,
		);
	}).pipe(Effect.catch(() => Effect.succeed<Array<SubscriptionOutbound>>([])));
