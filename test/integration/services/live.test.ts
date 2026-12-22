import { expect, it } from "bun:test";
import app from "../../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { defaults } from "../../../src/runtime/settings";

it("publishes filtered updates and privacy-filtered page views without a Mercure hub", async () => {
	const db = openDatabase();
	try {
		const messages: [string, unknown][] = [];
		const views: unknown[] = [];
		const pending: Promise<unknown>[] = [];
		const env = {
			...defaults,
			DB: localBinding(db),
			API_KEY: crypto.randomUUID(),
			DISABLE_IP_TRACKING: "true",
			DISABLE_UA_TRACKING: "true",
			DISABLE_TRACK_PARAM: "skip",
			REAL_TIME_UPDATES_TOPICS: "NEW_SHORT_URL,NEW_SHORT_URL_VISIT,NEW_ORPHAN_VISIT",
			brokers: [
				async () => {
					throw new Error("offline");
				},
				async (topic: string, data: string) => {
					messages.push([topic, JSON.parse(data)]);
				},
			],
			trackPage: async (view: unknown) => {
				views.push(view);
			},
		};
		const send = (path: string, body?: string) =>
			app.fetch(
				new Request(`https://go.test${path}`, {
					method: body ? "POST" : "GET",
					body,
					headers: { "X-Api-Key": env.API_KEY, "CF-Connecting-IP": "192.0.2.1", "User-Agent": "test" },
				}),
				env,
				{ waitUntil: (task) => pending.push(task) },
			);
		expect((await send("/rest/v3/mercure-info")).status).toBe(501);
		const body = JSON.stringify({ customSlug: "live", longUrl: "https://example.org/" });
		expect((await send("/rest/v3/short-urls", body)).ok).toBe(true);
		await send("/live?skip");
		expect(views).toEqual([]);
		expect((await send("/live")).status).toBe(302);
		await send("/missing");
		await Promise.all(pending);
		expect(pending).not.toHaveLength(0);
		expect(messages.map(([topic]) => topic)).toEqual([
			"https://shlink.io/new-short-url",
			"https://shlink.io/new-visit/live",
			"https://shlink.io/new-orphan-visit",
		]);
		expect(messages[1][1]).toMatchObject({ shortUrl: { shortCode: "live" }, visit: { userAgent: "" } });
		expect(messages[1][1]).not.toHaveProperty("visit.remoteAddr");
		expect(views).toMatchObject([
			{ isOrphan: false, remoteAddr: null, userAgent: "", url: "https://go.test/live" },
			{ isOrphan: true, url: "https://go.test/missing" },
		]);
	} finally {
		db.close();
	}
});
