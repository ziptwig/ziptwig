import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { withServer } from "../../support/harness/fixtures";

const images = {
	redis: "redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe",
	valkey:
		"valkey/valkey:8.1-alpine@sha256:082126f460d612af52b7266ca1b20e870a2f03487c680fabd1d6c053f6d2d6b1",
};
const engine = Bun.env.ZIPTWIG_QUERY_CACHE_INTEGRATION;
const enabled = engine === "redis" || engine === "valkey";
const runtime = Bun.env.ZIPTWIG_REDIS_RUNTIME === "binary" ? "binary" : "source";
const apiKey = crypto.randomUUID();
const headers = { "X-Api-Key": apiKey, "Content-Type": "application/json" };
const namespace = "Shlink";

function robots(base: URL, signal = AbortSignal.timeout(2000)) {
	return fetch(new URL("/robots.txt", base), { signal }).then(async (reply) => {
		expect(reply.status).toBe(200);
		return reply.text();
	});
}

function link(base: URL, method: string, slug: string, data?: unknown) {
	return fetch(new URL(`/rest/v3/short-urls${method === "POST" ? "" : `/${slug}`}`, base), {
		method,
		headers,
		body: data === undefined ? undefined : JSON.stringify(data),
		signal: AbortSignal.timeout(2000),
	});
}

it.skipIf(!enabled)(
	"shares bounded public pages, isolates databases and namespaces, and stays authoritative during Redis failure",
	async () => {
		if (!enabled) return;
		// The Docker helper checks the local daemon on import; skipped tests must not require it.
		const { localDocker } = await import("../../support/harness/reference");
		const directory = await mkdtemp(join(process.cwd(), ".query-cache-test-"));
		const password = crypto.randomUUID();
		let container: string | undefined;
		let inspector: Bun.RedisClient | undefined;
		try {
			const id: string = await localDocker(
				"run",
				"--rm",
				"--pull=never",
				"-d",
				"-p",
				"127.0.0.1::6379",
				images[engine],
				`${engine}-server`,
				"--requirepass",
				password,
				"--save",
				"",
			);
			container = id;
			const port = await localDocker("port", id, "6379/tcp");
			expect(port).toMatch(/^127\.0\.0\.1:\d+$/);
			const redisUrl = `redis://:${password}@${port}`;
			const redis = new Bun.RedisClient(redisUrl, { connectionTimeout: 250, autoReconnect: false });
			inspector = redis;
			await localDocker(
				"exec",
				id,
				"sh",
				"-ec",
				`for i in 1 2 3 4 5; do REDISCLI_AUTH="$1" ${engine}-cli ping && exit 0; sleep 0.1; done; exit 1`,
				"sh",
				password,
			);
			await redis.connect();
			const keys = (scope: string) => redis.keys(`ziptwig:query:v1:${scope}:*`);
			const hits = async () => {
				const info = await redis.send("INFO", ["stats"]);
				if (typeof info !== "string") throw new Error("Missing Redis statistics");
				return Number(/^keyspace_hits:(\d+)\r?$/m.exec(info)?.[1]);
			};
			const database = join(directory, "fleet.sqlite");
			const backup = join(directory, "snapshot.sqlite");
			const run = (path: string, fn: (base: URL) => Promise<void>, scope?: string) =>
				withServer(
					directory,
					{
						API_KEY: apiKey,
						PORT: "0",
						SQLITE_PATH: path,
						REDIS_SERVERS: redisUrl,
						REDIS_CACHE_ENABLED: "true",
						...(scope && { CACHE_NAMESPACE: scope }),
					},
					fn,
					runtime,
				);

			await run(database, async (first) => {
				using data = new Database(database);
				data.run(`WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<1000)
					INSERT INTO links (code, long_url, created_at, crawlable)
					SELECT printf('page-%04d', n), 'https://dest.test/not-a-cache-value', '', 1 FROM seq`);
				data.run("VACUUM INTO ?", [backup]);
				const created = await link(first, "POST", "not-public", {
					customSlug: "not-public",
					longUrl: "https://dest.test/private",
				});
				expect(created.status).toBe(200);
				await created.body?.cancel();
				const document = await robots(first);
				const original = await keys(namespace);
				expect(original).toHaveLength(2);
				expect(document.match(/^Allow: .*$/gm)).toHaveLength(1001);
				expect(document).toContain("Allow: /page-0999\nAllow: /page-1000\nDisallow: /");
				expect(document).not.toContain("not-public");
				for (const key of original) {
					const ttl = await redis.ttl(key);
					expect(ttl).toBeGreaterThan(0);
					expect(ttl).toBeLessThanOrEqual(60);
					const value = await redis.get(key);
					expect(value).not.toContain("not-public");
					expect(value).not.toContain("dest.test");
				}

				await run(
					database,
					async (second) => {
						const before = await hits();
						expect(await robots(second)).toBe(document);
						expect((await hits()) - before).toBe(2);
						const secondPage = original.find((key) => key.endsWith(":page-0999"));
						if (!secondPage) throw new Error("Expected a second cached page");
						await redis.set(secondPage, "[] trailing data", "EX", "60");
						expect(await robots(second)).toBe(document);
						expect(await redis.get(secondPage)).toBe('[{"code":"page-1000"}]');

						const patched = await link(second, "PATCH", "page-0000", {
							longUrl: "https://dest.test/changed",
						});
						expect(patched.status).toBe(200);
						await patched.body?.cancel();
						const stillWarm = await hits();
						expect(await robots(first)).toBe(document);
						expect((await hits()) - stillWarm).toBe(2);
						const redirect = await fetch(new URL("/page-0000", first), { redirect: "manual" });
						expect(redirect.headers.get("Location")).toBe("https://dest.test/changed");
						const restricted = await fetch(new URL("/rest/v3/short-urls/page-0000", first));
						expect(restricted.status).toBe(401);
						await restricted.body?.cancel();

						await redis.send("CLIENT", ["PAUSE", "850", "ALL"]);
						const hidden = await link(second, "PATCH", "page-0000", { crawlable: false });
						expect(hidden.status).toBe(200);
						await hidden.body?.cancel();
						const current = await robots(first, AbortSignal.timeout(600));
						expect(current).not.toContain("Allow: /page-0000\n");
						expect(current.match(/^Allow: .*$/gm)).toHaveLength(1000);
						expect(await redis.ping()).toBe("PONG");
						expect(await robots(second)).toBe(current);
						const recoveredHits = await hits();
						// The separate server process uses its own clock; wait for its first recovered hit.
						const deadline = performance.now() + 2000;
						while (true) {
							expect(await robots(first)).toBe(current);
							if ((await hits()) > recoveredHits) break;
							if (performance.now() > deadline)
								throw new Error("Cache did not reconnect after the pause");
							await Bun.sleep(50);
						}
						const deleted = await link(second, "DELETE", "page-1000");
						expect(deleted.status).toBe(204);
						expect(await robots(second)).not.toContain("Allow: /page-1000\n");
					},
					namespace,
				);

				await run(
					database,
					async (isolated) => {
						const before = await hits();
						expect(await robots(isolated)).not.toContain("Allow: /page-1000\n");
						expect(await hits()).toBe(before);
						expect(await keys("other-fleet")).toHaveLength(1);
					},
					"other-fleet",
				);
				await run(backup, async (restored) => {
					expect(await robots(restored)).toBe(document);
					const hidden = await link(restored, "PATCH", "page-0001", { crawlable: false });
					expect(hidden.status).toBe(200);
					await hidden.body?.cancel();
					const fork = await robots(restored);
					expect(fork).toContain("Allow: /page-0000\n");
					expect(fork).not.toContain("Allow: /page-0001\n");
					const created = await link(restored, "POST", "cli-target", {
						customSlug: "cli-target",
						longUrl: "https://dest.test/cli-target",
						crawlable: true,
					});
					expect(created.status).toBe(200);
					await created.body?.cancel();
					expect(await robots(restored)).toContain("Allow: /cli-target\n");

					const command =
						runtime === "binary"
							? [`${process.cwd()}/dist/ziptwig`]
							: [process.execPath, "--no-env-file", `${process.cwd()}/server.ts`];
					const deleted = Bun.spawn([...command, "short-url:delete", "cli-target", "-n"], {
						cwd: directory,
						env: { SQLITE_PATH: backup, API_KEY: apiKey },
						stdout: "ignore",
						stderr: "inherit",
					});
					expect(await deleted.exited).toBe(0);
					expect(await robots(restored)).not.toContain("Allow: /cli-target\n");
				});
				await run(join(directory, "independent.sqlite"), async (independent) => {
					expect(await robots(independent)).not.toContain("Allow: /");
				});

				await localDocker("rm", "-f", id);
				container = undefined;
				const offline = await robots(first);
				expect(offline).not.toContain("Allow: /page-1000\n");
				expect(offline.match(/^Allow: .*$/gm)).toHaveLength(999);
			});
		} finally {
			inspector?.close();
			try {
				if (container) await localDocker("rm", "-f", container);
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		}
	},
	12_000,
);
