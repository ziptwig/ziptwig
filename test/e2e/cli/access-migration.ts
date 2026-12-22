import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiKey, origin, referenceOptions } from "../../integration/matrix/settings";
import { withPostgres, withServer } from "../../support/harness/fixtures";
import { issue, localDocker, withReference } from "../../support/harness/reference";

function api(base: URL, path: string, key: string, body?: object) {
	return fetch(new URL(`/rest/v3/${path}`, base), {
		method: body ? (path === "domains/redirects" ? "PATCH" : "POST") : "GET",
		headers: { "X-Api-Key": key, "Content-Type": "application/json" },
		body: JSON.stringify(body),
		redirect: "error",
	});
}

async function redirect(base: URL, path: string) {
	const response = await fetch(new URL(path, base), {
		headers: { Host: "team.test" },
		redirect: "manual",
	});
	await response.body?.cancel();
	return [response.status, response.headers.get("location")];
}

async function seed(source: URL, container: string, snapshot: string) {
	const owner = await issue(container, "owner", "--author-only", "--no-orphan-visits");
	const team = await issue(container, "team", "--domain-only=team.test");
	const disabled = await issue(container, "disabled");
	await localDocker("exec", container, "shlink", "api-key:disable", "--no-ansi", "disabled");
	const expired = await issue(container, "expired", "--expiration-date=2000-01-01");
	for (const [key, domain] of [
		[owner, undefined],
		[apiKey, "team.test"],
	] as const) {
		const response = await api(source, "short-urls", key, {
			customSlug: "same",
			longUrl: `https://dest.test/${domain ?? "owned"}`,
			domain,
		});
		equal(response.status, 200);
		await response.body?.cancel();
	}
	const patch = await api(source, "domains/redirects", apiKey, {
		domain: "team.test",
		baseUrlRedirect: "https://dest.test/home",
		regular404Redirect: "https://dest.test/not-found",
		invalidShortUrlRedirect: "https://dest.test/missing",
	});
	equal(patch.status, 200);
	await patch.body?.cancel();
	await redirect(source, "/missing");
	await localDocker(
		"exec",
		container,
		"php",
		"-r",
		`(new SQLite3('data/database.sqlite', SQLITE3_OPEN_READONLY))->backup(new SQLite3('/tmp/snapshot.sqlite'));`,
	);
	await localDocker("cp", `${container}:/tmp/snapshot.sqlite`, snapshot);
	return { owner, team, disabled, expired };
}

async function migration(
	source: URL,
	snapshot: string,
	env: Record<string, string>,
	credential: string = apiKey,
	fail?: string,
) {
	const child = Bun.spawn(["./dist/ziptwig", "short-url:import", "shlink", "--extended", "-v"], {
		env,
		stdin: Buffer.from(`no\nyes\n${source.origin}\n${credential}\nyes\nyes\nyes\n${snapshot}\n`),
		stdout: "pipe",
		stderr: "pipe",
		timeout: 15_000,
	});
	const [status, out, err] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	ok(!`${out}${err}`.includes(credential), "source credential was printed");
	equal(status, fail ? 1 : 0, `${out}\n${err}`);
	if (fail) ok(err.includes(fail), err);
}

async function compare(source: URL, target: URL, keys: Awaited<ReturnType<typeof seed>>) {
	const { owner, team, expired, disabled } = keys;
	for (const [key, path, status] of [
		[apiKey, "short-urls/same", 200],
		[owner, "short-urls/same", 200],
		[owner, "short-urls/same?domain=team.test", 404],
		[team, "short-urls/same", 404],
		[team, "short-urls/same?domain=team.test", 200],
		[expired, "short-urls", 401],
		[disabled, "short-urls", 401],
	] as const) {
		for (const base of [source, target]) {
			const response = await api(base, path, key);
			equal(response.status, status, `${base.host} ${path}`);
			await response.body?.cancel();
		}
	}
	for (const key of [apiKey, owner]) {
		const count = async (base: URL) => {
			const result = (await (await api(base, "visits/orphan", key)).json()) as {
				visits: { data: unknown[] };
			};
			return result.visits.data.length;
		};
		const expected = await count(source);
		ok(key === owner ? expected === 0 : expected > 0);
		equal(await count(target), expected);
	}
	for (const path of ["/", "/missing", "/not/a/link"]) {
		const expected = await redirect(source, path);
		ok(expected[1]);
		deepStrictEqual(await redirect(target, path), expected);
	}
}

export async function compareAccessMigration() {
	const dir = await mkdtemp(join(tmpdir(), "ziptwig-access-migration-"));
	const snapshot = join(dir, "snapshot.sqlite");
	const env = { DEFAULT_ORIGIN: origin, API_KEY: crypto.randomUUID(), PORT: "0" };
	try {
		await withReference(apiKey, referenceOptions, async (source, id) => {
			const keys = await seed(source, id, snapshot);
			await withPostgres(localDocker, async (container, password) => {
				const address = await localDocker("port", container, "5432/tcp");
				const pg = { ...env, DATABASE_URL: `postgres://postgres:${password}@${address}/postgres` };
				const sqlite = { ...env, SQLITE_PATH: join(dir, "target.sqlite") };
				const init = Bun.spawn(["./dist/ziptwig", "db:migrate"], { env: pg, stderr: "inherit" });
				equal(await init.exited, 0);
				for (const target of [sqlite, pg]) {
					await migration(source, snapshot, target, keys.owner, "administrator");
					await migration(source, snapshot, { ...target, API_KEY: keys.owner }, apiKey, "conflicts");
					await migration(source, snapshot, target);
					await migration(source, snapshot, target);
					await withServer(dir, target, (base) => compare(source, base, keys));
				}
			});
		});
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
