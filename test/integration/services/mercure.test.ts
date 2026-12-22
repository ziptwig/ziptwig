import { expect, it } from "bun:test";
import { jwtVerify } from "jose";
import { z } from "zod";
import worker from "../../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { defaults } from "../../../src/runtime/settings";

it.each(["legacy", "stable"])(
	"separates %s Mercure publish and subscribe credentials",
	async (version) => {
		const updates: { topic: string; jwt: string; data: unknown }[] = [];
		const hub = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			async fetch(req) {
				if (new URL(req.url).pathname !== "/.well-known/mercure")
					return new Response(null, { status: 404 });
				const form = new URLSearchParams(await req.text());
				if (form.get("private") !== "on") return new Response(null, { status: 403 });
				updates.push({
					topic: form.get("topic") ?? "",
					jwt: req.headers.get("authorization")?.slice(7) ?? "",
					data: JSON.parse(form.get("data") ?? "null"),
				});
				return new Response("accepted");
			},
		});
		const db = openDatabase();
		try {
			const secret = crypto.randomUUID();
			const env = {
				...defaults,
				API_KEY: "local-test-key",
				DB: localBinding(db),
				MERCURE_PUBLIC_HUB_URL: hub.url.origin,
				MERCURE_VERSION: version,
				MERCURE_JWT_SECRET: secret,
			};
			const pending: Promise<unknown>[] = [];
			const send = (path: string, data?: unknown) =>
				worker.fetch(
					new Request(`https://go.test${path}`, {
						headers: { "X-Api-Key": env.API_KEY },
						method: data ? "POST" : "GET",
						body: JSON.stringify(data),
					}),
					env,
					{
						waitUntil(promise) {
							pending.push(promise);
						},
					},
				);
			const restrictedKey = crypto.randomUUID();
			const denied = await worker.fetch(
				new Request("https://go.test/rest/v3/mercure-info", { headers: { "X-Api-Key": restrictedKey } }),
				{
					...env,
					API_KEYS: JSON.stringify([{ name: "private", key: restrictedKey, authorOnly: true }]),
				},
			);
			expect(denied.status).toBe(403);
			expect(await denied.json()).not.toHaveProperty("token");
			const info = z
				.object({
					token: z.string(),
					mercureHubUrl: z.string(),
					jwtExpiration: z.string(),
				})
				.parse(await (await send("/rest/v3/mercure-info")).json());
			const endpoint = `${hub.url.origin}/.well-known/mercure`;
			expect(info.mercureHubUrl).toBe(endpoint);
			async function claims(jwt: string, action: string) {
				const { payload } = await jwtVerify(jwt, new TextEncoder().encode(secret), {
					issuer: "Shlink",
					algorithms: ["HS256"],
				});
				if (version === "stable")
					expect(payload).toMatchObject({
						aud: endpoint,
						authorization_details: [{ actions: [action] }],
					});
				else expect(payload.mercure).toEqual({ [action]: ["*"] });
				return payload;
			}
			const subscription = await claims(info.token, "subscribe");
			expect(subscription.exp).toBe(Date.parse(info.jwtExpiration) / 1000);
			const data = { longUrl: "https://example.com", customSlug: "live", findIfExists: true };
			await send("/rest/v3/short-urls", data);
			await send("/rest/v3/short-urls", data);
			await send("/live");
			await send("/unknown");
			await Promise.all(pending);
			expect(updates.map((update) => update.topic).sort()).toEqual([
				"https://shlink.io/new-orphan-visit",
				"https://shlink.io/new-short-url",
				"https://shlink.io/new-visit",
				"https://shlink.io/new-visit/live",
			]);
			for (const update of updates) await claims(update.jwt, "publish");
			expect(updates.find((update) => update.topic.endsWith("/live"))?.data).toMatchObject({
				shortUrl: { shortCode: "live" },
				visit: { visitedUrl: "https://go.test/live" },
			});
			updates.length = 0;
			const privatePublisher = {
				...env,
				MERCURE_PUBLIC_HUB_URL: `${hub.url.origin}/public`,
				MERCURE_INTERNAL_HUB_URL: hub.url.origin,
				REAL_TIME_UPDATES_TOPICS: "NEW_SHORT_URL_VISIT",
			};
			const publicInfo = await worker.fetch(
				new Request("https://go.test/rest/v3/mercure-info", {
					headers: { "X-Api-Key": env.API_KEY },
				}),
				privatePublisher,
			);
			expect(await publicInfo.json()).toMatchObject({
				mercureHubUrl: `${hub.url.origin}/public/.well-known/mercure`,
			});
			for (const path of ["/live", "/missing"]) {
				await worker.fetch(new Request(`https://go.test${path}`), privatePublisher, {
					waitUntil(promise) {
						pending.push(promise);
					},
				});
			}
			await Promise.all(pending);
			expect(updates.map(({ topic }) => topic)).toEqual(["https://shlink.io/new-visit/live"]);
			await claims(updates[0].jwt, "publish");
		} finally {
			hub.stop(true);
			db.close();
		}
	},
);
