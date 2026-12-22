import { deepStrictEqual, equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiKey, origin, referenceOptions } from "../../integration/matrix/settings";
import { withPostgres, withServer } from "../../support/harness/fixtures";
import { localDocker, withReference } from "../../support/harness/reference";

async function api(base: URL, path: string, data?: object) {
	const response = await fetch(new URL(`/rest/v3/${path}`, base), {
		method: data ? "POST" : "GET",
		headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
		body: JSON.stringify(data),
		redirect: "error",
	});
	if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
	return response.json();
}

async function visit(base: URL, path: string, host = "go.test", agent = "Mozilla/5.0") {
	const response = await fetch(new URL(path, base), {
		headers: { Host: host, Referer: "https://ref.test/source", "User-Agent": agent },
		redirect: "manual",
	});
	await response.body?.cancel();
	return [response.status, response.headers.get("location")];
}

async function populate(source: URL) {
	await api(source, "short-urls", {
		customSlug: "promo",
		longUrl: "https://dest.test/sale?x=1",
		title: "Sale / Łódź",
		tags: ["new", "sale"],
		crawlable: true,
		forwardQuery: false,
		validSince: "2022-01-03T04:05:06+01:00",
		validUntil: "2099-01-01T04:05:06Z",
		maxVisits: 20,
	});
	await api(source, "short-urls/promo/redirect-rules", {
		redirectRules: [
			{
				longUrl: "https://dest.test/special",
				conditions: [{ type: "query-param", matchKey: "campaign", matchValue: "winter" }],
			},
		],
	});
	await api(source, "short-urls", {
		customSlug: "promo",
		domain: "team.test",
		longUrl: "https://dest.test/team",
	});
	await api(source, "short-urls", { customSlug: "deep/path", longUrl: "https://dest.test/deep" });
	await api(source, "short-urls", {
		customSlug: "once",
		longUrl: "https://dest.test/once",
		maxVisits: 1,
	});
	for (let i = 0; i < 47; i++)
		await api(source, "short-urls", { customSlug: `seed${i}`, longUrl: `https://dest.test/${i}` });
	await visit(source, "/promo?campaign=winter");
	await visit(source, "/promo?campaign=summer", "go.test", "Googlebot");
	await visit(source, "/promo?q=team", "team.test");
	await visit(source, "/once");
	await visit(source, "/missing");
	for (let i = 0; i < 301; i++) await visit(source, `/deep/path?n=${i}`);
}

async function links(base: URL) {
	const { shortUrls } = (await api(base, "short-urls?itemsPerPage=100")) as {
		shortUrls: { data: { shortUrl: string }[] };
	};
	return shortUrls.data.sort((a, b) => a.shortUrl.localeCompare(b.shortUrl));
}

async function compare(source: URL, destination: URL) {
	deepStrictEqual(await links(destination), await links(source));
	for (const path of [
		"short-urls/promo/redirect-rules",
		"short-urls/promo/visits",
		"short-urls/promo/visits?domain=team.test",
		"short-urls/deep%2Fpath/visits?itemsPerPage=300&page=1",
		"short-urls/deep%2Fpath/visits?itemsPerPage=300&page=2",
		"visits/orphan",
		"visits",
	]) {
		deepStrictEqual(await api(destination, path), await api(source, path), path);
	}
}

async function migrate(source: URL, env: Record<string, string>, history: boolean) {
	const answer = history ? "yes" : "no";
	const child = Bun.spawn(["./dist/ziptwig", "short-url:import", "shlink", "-v"], {
		env,
		stdin: Buffer.from(`${answer}\n${answer}\n${source.origin}\n${apiKey}\n`),
		stdout: "pipe",
		stderr: "pipe",
		timeout: 30_000,
	});
	const [status, out, err] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	equal(status, 0, `${out}\n${err}`);
}

async function exercise(source: URL, targets: readonly [Record<string, string>, URL][]) {
	const [[sqlite, local]] = targets;
	await migrate(source, sqlite, false);
	const empty = { total: 0, bots: 0, nonBots: 0 };
	deepStrictEqual(await api(local, "visits"), {
		visits: { nonOrphanVisits: empty, orphanVisits: empty },
	});
	for (const [config, destination] of targets) {
		await migrate(source, config, true);
		await compare(source, destination);
	}
	await visit(source, "/deep/path?incremental");
	await visit(source, "/another-miss");
	await api(source, "short-urls", { customSlug: "late", longUrl: "https://dest.test/late" });
	for (const [config, destination] of targets) {
		await migrate(source, config, true);
		await migrate(source, config, true);
		await compare(source, destination);
	}
	for (const [path, host] of [
		["/promo?campaign=winter"],
		["/promo?campaign=summer"],
		["/promo?q=team", "team.test"],
		["/deep/path"],
		["/once"],
		["/late"],
	]) {
		const expected = await visit(source, path, host);
		for (const [, target] of targets) deepStrictEqual(await visit(target, path, host), expected, path);
	}
}

export async function compareMigration() {
	const dir = await mkdtemp(join(tmpdir(), "ziptwig-migration-"));
	const env = {
		DEFAULT_ORIGIN: origin,
		API_KEY: apiKey,
		MULTI_SEGMENT_SLUGS_ENABLED: "true",
		PORT: "0",
	};
	try {
		await withReference(
			apiKey,
			[...referenceOptions, "-e", "MULTI_SEGMENT_SLUGS_ENABLED=true"],
			async (source) => {
				await populate(source);
				equal((await links(source)).length, 51);
				await withPostgres(localDocker, async (container, password) => {
					const address = await localDocker("port", container, "5432/tcp");
					const pg = { ...env, DATABASE_URL: `postgres://postgres:${password}@${address}/postgres` };
					const sqlite = { ...env, SQLITE_PATH: join(dir, "store.sqlite") };
					const init = Bun.spawn(["./dist/ziptwig", "db:migrate"], { env: pg, stderr: "inherit" });
					equal(await init.exited, 0);
					await withServer(dir, sqlite, async (local) =>
						withServer(dir, pg, (postgres) =>
							exercise(source, [
								[sqlite, local],
								[pg, postgres],
							]),
						),
					);
				});
			},
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
