import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mysql } from "../../../src/infrastructure/bun/database/mysql";
import { importShlinkAccess } from "../../../src/infrastructure/bun/database/shlink-access";
import {
	importHistory,
	insertImportedLink,
} from "../../../src/infrastructure/database/links/import-history";
import { withServer } from "../../support/harness/fixtures";

const images = {
	mysql: "mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea",
	mariadb: "mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8",
};

for (const [engine, image] of Object.entries(images)) {
	test.if(Bun.env.ZIPTWIG_MYSQL === "1")(
		`${engine}: native migration, keys, competing writes and reports`,
		async () => {
			const { localDocker: docker } = await import("../../support/harness/reference");
			const password = crypto.randomUUID();
			const migrationPassword = crypto.randomUUID();
			const container = await docker(
				"run",
				"--rm",
				"--pull=never",
				"-d",
				"-p",
				"127.0.0.1::3306",
				"-e",
				"MYSQL_DATABASE=ziptwig",
				"-e",
				"MYSQL_USER=ziptwig",
				"-e",
				`MYSQL_PASSWORD=${password}`,
				"-e",
				`MYSQL_ROOT_PASSWORD=${migrationPassword}`,
				"-e",
				"MYSQL_ROOT_HOST=%",
				image,
			);
			try {
				const client = engine === "mysql" ? "mysqladmin" : "mariadb-admin";
				await docker(
					"exec",
					container,
					"sh",
					"-ec",
					`for i in $(seq 1 45); do if ${client} ping -h 127.0.0.1 --silent; then exit 0; fi; sleep 1; done; exit 1`,
				);
				const address = await docker("port", container, "3306/tcp");
				if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected a loopback database");
				const cwd = await mkdtemp(join(tmpdir(), "ziptwig-mysql-"));
				try {
					const target = `${address}/ziptwig?allowPublicKeyRetrieval=true`;
					await exercise(
						cwd,
						`${engine}://ziptwig:${password}@${target}`,
						`${engine}://root:${migrationPassword}@${target}`,
					);
				} finally {
					await rm(cwd, { recursive: true, force: true });
				}
			} finally {
				await docker("rm", "-f", container);
			}
		},
		75_000,
	);
}

async function exercise(cwd: string, url: string, migrationUrl: string) {
	const env = { DATABASE_URL: url, PORT: "0", DEFAULT_ORIGIN: "https://go.test", PATH: "" };
	function cli(...args: string[]) {
		const task = Bun.spawnSync([`${process.cwd()}/dist/ziptwig`, ...args, "--no-interaction"], {
			cwd,
			env: args[0] === "migrate:mysql" ? { ...env, DATABASE_URL: migrationUrl } : env,
			timeout: 8000,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(task.exitCode, task.stderr.toString()).toBe(0);
		return task.stdout.toString();
	}
	cli("migrate:mysql");
	expect(cli("db:create")).toContain("Database already exists");
	function issue(name: string, ...args: string[]) {
		const key = cli("api-key:generate", `--name=${name}`, ...args).match(
			/Generated API key: "([^"]+)"/,
		)?.[1];
		if (!key) throw new Error("No generated key");
		return key;
	}
	const admin = issue("admin");
	const owner = issue("writer", "--author-only", "--no-orphan-visits");
	const scoped = issue("team", "--domain-only=other.test");
	const links = "/rest/v3/short-urls";
	const path = `${links}/Once`;
	const longUrl = "https://dest.test/path";
	const client =
		(base: URL) =>
		(path: string, method = "GET", body?: unknown, key = admin) =>
			fetch(new URL(path, base), {
				method,
				headers: { "X-Api-Key": key, "Content-Type": "application/json", Host: "go.test" },
				body: JSON.stringify(body),
				redirect: "manual",
				proxy: false,
			});
	await withServer(cwd, env, async (base) => {
		const send = client(base);
		expect((await send("/rest/health")).status).toBe(200);
		const create = () =>
			send(links, "POST", { longUrl, customSlug: "Once", maxVisits: 1, tags: ["red", "blue"] }, owner);
		const duplicate = await Promise.all([create(), create()]);
		expect(duplicate.map((r) => r.status).sort()).toEqual([200, 400]);
		const reuse = () =>
			send(links, "POST", { longUrl: "https://dest.test/shared", findIfExists: true, tags: ["green"] });
		const [a, b] = await Promise.all([reuse(), reuse()]);
		expect(a.status).toBe(200);
		expect(await a.json()).toEqual(await b.json());
		expect((await send(links, "POST", { longUrl, customSlug: "once" })).status).toBe(200);
		expect((await send(`${links}/once`, "GET", undefined, owner)).status).toBe(404);
		expect((await send(path, "PATCH", { title: "Älpha" }, owner)).status).toBe(200);
		expect((await send(`${path}/redirect-rules`, "PATCH", { redirectRules: [] })).status).toBe(200);
		expect((await send("/rest/v3/tags", "PUT", { oldName: "blue", newName: "gold" })).status).toBe(204);
		expect((await send("/rest/v3/tags?tags[]=red", "DELETE")).status).toBe(204);
		expect(await (await send(path)).json()).toMatchObject({ tags: ["gold"] });
		expect(
			await (await send(`${links}?tags[]=gold&tagsMode=all&searchTerm=Älpha`)).json(),
		).toMatchObject({ shortUrls: { data: [{ shortCode: "Once", tags: ["gold"] }] } });
		expect(await (await send(`${links}?tags[]=gold&searchTerm=gold`)).json()).toMatchObject({
			shortUrls: { data: [{ shortCode: "Once" }] },
		});
		expect(await (await send(`${links}?searchTerm=green`)).json()).toMatchObject({
			shortUrls: { data: [{ longUrl: "https://dest.test/shared" }] },
		});
		expect(
			(
				await send("/rest/v3/domains/redirects", "PATCH", {
					domain: "other.test",
					baseUrlRedirect: longUrl,
				})
			).status,
		).toBe(200);
		expect(
			(
				await send(
					links,
					"POST",
					{ longUrl: "https://team.test/path", customSlug: "Once", domain: "other.test" },
					scoped,
				)
			).status,
		).toBe(200);
		expect(
			await (await send(`${path}?domain=other.test`, "GET", undefined, scoped)).json(),
		).toMatchObject({ longUrl: "https://team.test/path" });
		const results = await Promise.all(Array.from({ length: 8 }, () => send("/Once")));
		expect(results.filter((r) => r.status === 302).map((r) => r.headers.get("location"))).toEqual([
			longUrl,
		]);
		expect(results.filter((r) => r.status === 404)).toHaveLength(7);
		expect(
			await (
				await send("/rest/v3/tags/stats?orderBy=shortUrlsCount-DESC", "GET", undefined, owner)
			).json(),
		).toMatchObject({
			tags: { data: [{ tag: "gold", shortUrlsCount: 1, visitsSummary: { total: 1 } }] },
		});
		expect(await (await send("/rest/v3/visits")).json()).toMatchObject({
			visits: { nonOrphanVisits: { total: 1 }, orphanVisits: { total: 7 } },
		});
		expect(await (await send("/rest/v3/visits", "GET", undefined, owner)).json()).toMatchObject({
			visits: { nonOrphanVisits: { total: 1 }, orphanVisits: { total: 0 } },
		});
		expect(await (await send("/rest/v3/tags/gold/visits")).json()).toMatchObject({
			visits: { data: [{ redirectUrl: longUrl }] },
		});
		expect(await (await send("/rest/v3/visits/orphan", "DELETE")).json()).toEqual({ deletedVisits: 7 });
	});
	cli("migrate:mysql");
	cli("db:migrate");
	expect(cli("short-url:list")).toContain("Once");
	cli("api-key:rename", "writer", "renamed");
	const replacement = issue("writer", "--author-only");
	await withServer(
		cwd,
		{ ...env, REDIRECT_EXTRA_PATH_MODE: "append", MULTI_SEGMENT_SLUGS_ENABLED: "true" },
		async (base) => {
			const send = client(base);
			expect((await send("/once/leaf?x=1")).headers.get("Location")).toBe(`${longUrl}/leaf?x=1`);
			expect((await send(path, "GET", undefined, replacement)).status).toBe(404);
			expect(await (await send(path, "GET", undefined, owner)).json()).toMatchObject({
				title: "Älpha",
				visitsSummary: { total: 1 },
			});
			expect(await (await send(`${path}/visits`)).json()).toMatchObject({
				visits: { data: [{ redirectUrl: longUrl }] },
			});
			expect(await (await send(`${path}/visits`, "DELETE")).json()).toEqual({ deletedVisits: 1 });
			expect(await (await send(path)).json()).toMatchObject({ visitsSummary: { total: 0 } });
			cli("api-key:disable", "renamed");
			expect((await send(path, "GET", undefined, owner)).status).toBe(401);
			cli("api-key:delete", "renamed");
			expect((await send(path, "DELETE")).status).toBe(204);
		},
	);
	const connection = mysql(url);
	try {
		const store = connection.store;
		const identity = { source: "shlink", code: "original", domain: "" };
		const link = {
			code: "imported",
			longUrl,
			created: "2026-03-01T10:00:00+00:00",
			tags: ["legacy"],
			title: null,
			validSince: null,
			validUntil: null,
			maxVisits: null,
			crawlable: false,
			forwardQuery: true,
			rules: "[]",
		};
		const saved = await insertImportedLink(store, identity, link);
		if (!saved) throw new Error("Could not import a new short URL");
		expect(await insertImportedLink(store, identity, link)).toEqual({
			created: false,
			target: saved.target,
		});
		async function* history(count: number) {
			for (let index = 0; index < count; index++)
				yield { date: link.created, visitedUrl: "https://go.test/original" };
		}
		expect(await importHistory(store, history(11), saved.target)).toBe(11);
		expect(await importHistory(store, history(13), saved.target)).toBe(2);
		const key = {
			id: "source-1",
			name: "imported",
			hash: "a".repeat(64),
			enabled: true,
			expiresAt: null,
			authorOnly: true,
			noOrphanVisits: true,
			domain: null,
		};
		const owners = [{ code: identity.code, domain: null, longUrl, keyId: key.id }];
		await importShlinkAccess(store, [key], owners);
		await importShlinkAccess(store, [key], owners);
		await expect(
			importShlinkAccess(store, [{ ...key, name: "conflicting", hash: "b".repeat(64) }], owners),
		).rejects.toThrow("Could not import credentials");
		expect(cli("api-key:list")).not.toContain("conflicting");
	} finally {
		await connection.close();
	}
}
