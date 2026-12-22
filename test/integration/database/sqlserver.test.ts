import { expect, it } from "bun:test";
import mssql from "mssql";
import app from "../../../src/adapters/http/router";
import { apiKeyHash, managedKeyLookup } from "../../../src/infrastructure/bun/database/api-keys";
import { importShlinkAccess } from "../../../src/infrastructure/bun/database/shlink-access";
import { sqlServer } from "../../../src/infrastructure/bun/database/sqlserver";
import type { Database } from "../../../src/infrastructure/database/connection";
import {
	importHistory,
	insertImportedLink,
} from "../../../src/infrastructure/database/links/import-history";
import { defaults } from "../../../src/runtime/settings";

async function cli(url: string, ...args: string[]) {
	const process = Bun.spawn([Bun.which("bun") ?? "bun", "--no-env-file", "server.ts", ...args], {
		env: { DATABASE_URL: url, SQLITE_PATH: ":memory:", DEFAULT_ORIGIN: "https://go.test" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [status, stdout, stderr] = await Promise.all([
		process.exited,
		process.stdout.text(),
		process.stderr.text(),
	]);
	return { status, stdout, stderr };
}

it("rejects unsafe SQL Server configuration without disclosing credentials", async () => {
	const result = await cli(
		"mssql://user:private-marker@db.test/catalog?trustServerCertificate=true",
		"db:migrate",
	);
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("SQL Server");
	expect(result.stderr).not.toContain("private-marker");
});

// The only allowed server is a disposable local Developer instance. Never open an operator's database.
const port = Bun.env.ZIPTWIG_MSSQL_TEST_PORT;
const password = Bun.env.ZIPTWIG_MSSQL_TEST_PASSWORD;

async function isolated(run: (url: string, db: Database) => Promise<void>) {
	if (!password || !port || !/^\d+$/.test(port)) throw new Error("Set both SQL Server test variables.");
	const database = `test_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = await new mssql.ConnectionPool({
		server: "127.0.0.1",
		port: Number(port),
		user: "sa",
		password,
		database: "master",
		options: { encrypt: true, trustServerCertificate: true },
	}).connect();
	try {
		await admin.request().batch(`CREATE DATABASE [${database}]`);
		try {
			const url = `mssql://sa:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}?trustServerCertificate=true`;
			expect((await cli(url, "migrate:mssql")).status).toBe(0);
			const connection = await sqlServer(url, 6);
			try {
				await run(url, connection.store);
			} finally {
				await connection.close();
			}
		} finally {
			await admin.request().batch(`DROP DATABASE [${database}]`);
		}
	} finally {
		await admin.close();
	}
}

const integration = it.skipIf(!port && !password);

integration(
	"SQL Server shares managed keys and reports across migrations and competing redirects",
	async () => {
		await isolated(async (url, db) => {
			const generated = await cli(
				url,
				"api-key:generate",
				"--name=author",
				"--author-only",
				"--no-orphan-visits",
				"-n",
			);
			const author = /Generated API key: "([^"]+)"/.exec(generated.stdout)?.[1];
			if (!author) throw new Error("Managed key creation failed.");
			const root = crypto.randomUUID();
			const env = {
				...defaults,
				DB: db,
				DEFAULT_ORIGIN: "https://go.test",
				API_KEY: root,
				findManagedApiKey: managedKeyLookup(db),
				REDIRECT_EXTRA_PATH_MODE: "append",
				AUTO_RESOLVE_TITLES: "false",
			};
			const visit = (path: string) =>
				app.fetch(
					new Request(`https://go.test${path}`, { headers: { "User-Agent": "Googlebot/2.1" } }),
					env,
				);
			const api = (path: string, method = "GET", body?: object, key: string = root) =>
				app.fetch(
					new Request(`https://go.test/rest/v3${path}`, {
						method,
						headers: { "X-Api-Key": key, "Content-Type": "application/json" },
						body: JSON.stringify(body),
					}),
					env,
				);
			const data = {
				longUrl: "https://target.test/Łódź",
				customSlug: "Case",
				maxVisits: 1,
				tags: ["red", "blue"],
			};
			const create = async () => (await api("/short-urls", "POST", data, author)).status;
			expect((await Promise.all([create(), create()])).sort()).toEqual([200, 400]);
			const reuse = async () =>
				(
					await api("/short-urls", "POST", {
						longUrl: "https://second.test",
						tags: ["blue"],
						findIfExists: true,
					})
				).json();
			const [a, b] = await Promise.all([reuse(), reuse()]);
			expect(a).toMatchObject({ longUrl: "https://second.test" });
			expect(b).toEqual(a);
			expect(
				(await api("/short-urls", "POST", { customSlug: "case", longUrl: "https://other.test" })).status,
			).toBe(200);
			expect((await visit("/case/extra")).headers.get("Location")).toBe("https://other.test/extra");
			const rule = {
				longUrl: "https://promo.test/deal",
				conditions: [{ type: "valueless-query-param", matchKey: "promo" }],
			};
			expect(
				(await api("/short-urls/case/redirect-rules", "POST", { redirectRules: [rule] })).status,
			).toBe(200);
			expect((await visit("/case?promo")).headers.get("Location")).toBe("https://promo.test/deal?promo");
			const redirects = (fields: object) =>
				api("/domains/redirects", "PATCH", { domain: "alt.test", ...fields });
			expect((await redirects({ baseUrlRedirect: "https://base.test" })).status).toBe(200);
			expect(await (await redirects({ regular404Redirect: "https://error.test" })).json()).toMatchObject(
				{
					baseUrlRedirect: "https://base.test",
					regular404Redirect: "https://error.test",
				},
			);
			expect(await (await api("/domains")).json()).toMatchObject({
				domains: { data: [{ domain: "go.test" }, { domain: "alt.test" }] },
			});
			const results = await Promise.all(Array.from({ length: 6 }, () => visit("/Case")));
			expect(results.map((r) => r.status).sort()).toEqual([302, 404, 404, 404, 404, 404]);
			expect((await cli(url, "db:migrate")).status).toBe(0);
			expect((await cli(url, "short-url:list", "-n")).stdout).toContain("Case");
			expect(
				await (
					await api("/short-urls?tags[]=blue&searchTerm=Case&itemsPerPage=1", "GET", undefined, author)
				).json(),
			).toMatchObject({
				shortUrls: {
					pagination: { totalItems: 1 },
					data: [{ shortCode: "Case", visitsSummary: { total: 1, bots: 1 } }],
				},
			});
			expect(
				await (await api("/tags/stats?searchTerm=blue", "GET", undefined, author)).json(),
			).toMatchObject({
				tags: { data: [{ tag: "blue", shortUrlsCount: 1, visitsSummary: { total: 1 } }] },
			});
			expect(await (await api("/visits", "GET", undefined, author)).json()).toMatchObject({
				visits: { nonOrphanVisits: { total: 1 }, orphanVisits: { total: 0 } },
			});
			expect(await (await api("/tags/red/visits")).json()).toMatchObject({
				visits: { pagination: { totalItems: 1 } },
			});
			const long = "x".repeat(5000);
			const longUrl = `https://edge.test/prefix${long}_[end`;
			expect(await (await api("/short-urls/case", "PATCH", { longUrl })).json()).toMatchObject({
				longUrl,
			});
			for (const [needle, count] of [
				[`pre%${long}_[end`, 1],
				[`${long}y`, 0],
			] as const) {
				const path = `?searchTerm=${encodeURIComponent(needle)}`;
				expect(await (await api(`/short-urls${path}`)).json()).toMatchObject({
					shortUrls: { pagination: { totalItems: count } },
				});
			}
			expect(await (await api(`/visits/orphan?domain=${long}`)).json()).toMatchObject({
				visits: { pagination: { totalItems: 0 } },
			});
			expect((await api("/tags", "PUT", { oldName: "red", newName: 'a"b' })).status).toBe(204);
			expect((await api("/tags?tags[]=blue", "DELETE")).status).toBe(204);
			expect(await (await api("/short-urls/Case", "PATCH", { title: "Changed" })).json()).toMatchObject({
				title: "Changed",
				tags: ['a"b'],
			});
			expect(await (await api("/short-urls/Case/visits", "DELETE")).json()).toEqual({
				deletedVisits: 1,
			});
			expect(await (await api("/short-urls/Case")).json()).toMatchObject({
				visitsSummary: { total: 0, bots: 0 },
			});
			expect((await api("/short-urls/Case", "DELETE")).status).toBe(204);
			expect((await cli(url, "api-key:disable", "author", "-n")).status).toBe(0);
			expect((await api("/short-urls", "GET", undefined, author)).status).toBe(401);
		});
	},
	30_000,
);

integration(
	"SQL Server imports visitor history once and rolls back ownership conflicts",
	async () => {
		await isolated(async (_url, db) => {
			const identity = { source: "shlink", code: "legacy", domain: "alt.test" };
			const link = {
				code: "legacy",
				longUrl: "https://target.test",
				created: "2026-01-01T00:00:00.000Z",
				tags: ["imported"],
				title: null,
				validSince: null,
				validUntil: null,
				maxVisits: null,
				crawlable: false,
				forwardQuery: true,
				rules: "[]",
			};
			const inserted = await insertImportedLink(db, identity, link);
			if (!inserted?.created) throw new Error("Missing import target.");
			expect(await insertImportedLink(db, identity, link)).toEqual({
				created: false,
				target: inserted.target,
			});
			async function* history() {
				for (let i = 0; i < 12; i++)
					yield { date: link.created, visitedUrl: "https://alt.test/legacy", potentialBot: i % 2 === 0 };
			}
			expect(await importHistory(db, history(), inserted.target)).toBe(12);
			expect(await importHistory(db, history(), inserted.target)).toBe(0);
			const key = crypto.randomUUID();
			const principal = {
				id: "1",
				name: "author",
				hash: apiKeyHash(key),
				enabled: true,
				expiresAt: null,
				domain: identity.domain,
				authorOnly: true,
				noOrphanVisits: true,
			};
			const owner = {
				keyId: principal.id,
				code: identity.code,
				domain: identity.domain,
				longUrl: link.longUrl,
			};
			await importShlinkAccess(db, [principal], [owner]);
			await importShlinkAccess(db, [principal], [owner]);
			expect(await managedKeyLookup(db)(key)).toMatchObject({
				scope: { author: "author", domain: identity.domain },
			});
			const second = crypto.randomUUID();
			await expect(
				importShlinkAccess(db, [{ ...principal, name: "other", hash: apiKeyHash(second) }], [owner]),
			).rejects.toThrow("ownership conflicts");
			expect(await managedKeyLookup(db)(second)).toBeNull();
		});
	},
	30_000,
);
