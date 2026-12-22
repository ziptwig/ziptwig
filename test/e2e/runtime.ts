import worker from "../../dist/worker.js";
import {
	migrationStatements,
	sqliteMigrationFiles,
} from "../../src/infrastructure/database/migrations.js";
import { defaults } from "../../src/runtime/settings.js";

export default {
	async test(_controller: unknown, env: { DB: D1Database }, ctx: ExecutionContext) {
		const statements = sqliteMigrationFiles.flatMap(migrationStatements);
		await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
		const origin = "https://go.test";
		const bindings = {
			...defaults,
			...env,
			API_KEY: "local-test-key",
			DEFAULT_ORIGIN: origin,
			TRACK_ORPHAN_VISITS: "true",
		};
		async function send(path: string, method = "GET", data?: unknown) {
			const request = new Request(origin + path, {
				method,
				headers: { "X-Api-Key": bindings.API_KEY, "Content-Type": "application/json" },
				body: JSON.stringify(data),
			});
			const result = await worker.fetch(request, bindings, ctx);
			if (result.status >= 400)
				throw new Error(`${method} ${path}: ${result.status} ${await result.text()}`);
			return result;
		}
		await send("/rest/health");
		const path = "/rest/v3/short-urls";
		const longUrl = "https://destination.test/resource";
		const created = await (
			await send(path, "POST", { longUrl, tags: ["test"], findIfExists: true })
		).json<{ shortCode: string }>();
		const excluded = await worker.fetch(
			new Request(`${origin}/${created.shortCode}`, {
				headers: { "CF-Connecting-IP": "2001:db8::1" },
			}),
			{ ...bindings, DISABLE_TRACKING_FROM: "2001:db8::/64" },
			ctx,
		);
		if (excluded.headers.get("location") !== longUrl)
			throw new Error("Excluded visitor did not redirect");
		const location = (await send(`/${created.shortCode}?src=edge`)).headers.get("location");
		if (location !== `${longUrl}?src=edge`) throw new Error(`Unexpected destination: ${location}`);
		const { shortUrls } = await (await send(path)).json<{
			shortUrls: { pagination: { totalItems: number }; data: { visitsSummary: { total: number } }[] };
		}>();
		if (shortUrls.pagination.totalItems !== 1 || shortUrls.data[0].visitsSummary.total !== 1)
			throw new Error("Tracked visit missing");
		await send("/rest/v3/tags", "PUT", { oldName: "test", newName: "edge" });
		const record = await (await send(`${path}/${created.shortCode}`)).json<{ tags: string[] }>();
		if (record.tags[0] !== "edge") throw new Error("Tag change missing");
	},
};
