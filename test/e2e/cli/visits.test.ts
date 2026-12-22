import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Redis } from "ioredis";

const cli = process.env.ZIPTWIG_TEST_CLI_BINARY
	? [process.env.ZIPTWIG_TEST_CLI_BINARY]
	: [process.execPath, "--no-env-file", "server.ts"];

async function installation(
	body: (fixture: {
		directory: string;
		run: (
			args: string[],
			overrides?: NodeJS.ProcessEnv,
			stdin?: string,
		) => Promise<{ status: number; out: string; error: string }>;
	}) => Promise<void>,
) {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-visits-"));
	const file = join(directory, "store.sqlite");
	const env = {
		SQLITE_PATH: file,
		DEFAULT_ORIGIN: "https://sho.rt",
		TIMEZONE: "UTC",
		AUTO_RESOLVE_TITLES: "false",
	};
	async function run(args: string[], overrides?: NodeJS.ProcessEnv, stdin?: string) {
		const command = Bun.spawn([...cli, ...args], {
			cwd: join(import.meta.dir, "../../.."),
			env: { ...env, ...overrides },
			stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
			stdout: "pipe",
			stderr: "pipe",
			timeout: 5_000,
		});
		const [status, out, error] = await Promise.all([
			command.exited,
			new Response(command.stdout).text(),
			new Response(command.stderr).text(),
		]);
		return { status, out, error };
	}

	try {
		const creation = await run([
			"short-url:create",
			"https://example.test/target",
			"--custom-slug=hello",
			"--domain=go.test",
			"--title=Example",
			"--tag=tagged",
		]);
		expect(creation.status, creation.error).toBe(0);
		using db = new Database(file);
		db.run(`INSERT INTO visits (link_id, domain, type, visited_at, referer, user_agent, location, potential_bot, visited_url, redirect_url)
			VALUES ((SELECT id FROM links WHERE code = 'hello'), 'go.test', NULL, '2025-03-01T04:05:06+00:00', 'https://ref.test/', '=formula', '{"countryName":"Canada","regionName":"Quebec","cityName":"Montréal","countryCode":"CA","latitude":45.5,"longitude":-73.6,"isEmpty":false}', 1, 'https://go.test/hello?tracking=1', 'https://example.test/target'),
			(NULL, '', 'regular_404', '2025-03-02T00:00:00+00:00', '', '', 'null', 0, 'https://sho.rt/missing', NULL)`);
		await body({ directory, run });
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

const header =
	'Date,"Potential bot","User agent",Referer,Country,Region,City,"Visited URL","Redirect URL",Type\n';

test("linked visit selectors include bots and escape spreadsheet formulas", async () => {
	await installation(async ({ run }) => {
		const args = [
			"--format=csv",
			"--start-date=2025-03-01T04:05:06Z",
			"--end-date=2025-03-01T04:05:06Z",
		];
		const expected = `${header}2025-03-01T04:05:06+00:00,"Potential bot",'=formula,https://ref.test/,Canada,Quebec,Montréal,https://go.test/hello?tracking=1,https://example.test/target,valid_short_url\n`;
		for (const selection of [
			["visit:non-orphan", "-d", "go.test"],
			["short-url:visits", "hello", "-d", "go.test"],
			["tag:visits", "tagged", "-d", "go.test"],
			["domain:visits", "go.test"],
		]) {
			const result = await run([...selection, ...args]);
			expect(result.status, result.error).toBe(0);
			expect(result.out).toBe(expected);
		}
		const promptedTag = await run(["tag:visits", ...args], {}, "tagged\n");
		expect(promptedTag.out).toBe(`\n For what tag do you want to get visits:\n > \n${expected}`);
	});
});

test("orphan visits filter by type and domain pattern", async () => {
	await installation(async ({ run }) => {
		expect((await run(["visit:orphan", "-f", "csv", "-t", "base_url"])).out).toBe(header);
		expect((await run(["visit:orphan", "-f", "csv", "-t", "regular_404"])).out).toContain(
			"https://sho.rt/missing,Unknown,regular_404",
		);
		expect((await run(["visit:orphan", "-f", "csv", "-d", "sho._t"])).out).toContain(
			"https://sho.rt/missing",
		);
	});
});

test("linked visit reports distinguish domain mismatches and invalid dates", async () => {
	await installation(async ({ run }) => {
		expect((await run(["visit:non-orphan", "-f", "csv", "-d", "GO.TEST"])).out).toBe(header);
		const wrongDomain = await run(["short-url:visits", "hello", "-d", "GO.TEST", "-f", "csv"]);
		expect(wrongDomain.status).toBe(1);
		expect(wrongDomain.out).toBe("");
		expect(wrongDomain.error).toContain('No URL found with short code "hello" for domain "GO.TEST"');
		const defaultAuthority = await run(["domain:visits", "sho.rt", "-f", "csv"]);
		expect(defaultAuthority.status).toBe(1);
		expect(defaultAuthority.error).toContain('Domain with authority "sho.rt" could not be found');
		const invalidDate = await run(["short-url:visits", "missing", "--start-date=not-a-date"]);
		expect(invalidDate.status).toBe(1);
		expect(invalidDate.error).toContain("Failed to parse time string (not-a-date)");
	});
});

test("visit deletion requires confirmation and only removes the selected visits", async () => {
	await installation(async ({ run }) => {
		const decline = await run(["visit:orphan-delete", "-n"]);
		expect(decline.status, decline.error).toBe(0);
		expect(decline.out).toContain("Operation aborted");
		expect((await run(["visit:orphan", "-f", "csv"])).out).toContain("regular_404");
		const wrongDomain = await run(["short-url:visits-delete", "hello", "-d", "GO.TEST"], {}, "yes\n");
		expect(wrongDomain.status).toBe(2);
		expect(wrongDomain.out).toContain('Short URL not found for "GO.TEST/hello"');
		const deleteLinkVisits = await run(
			["short-url:visits-delete", "hello", "-d", "go.test"],
			{},
			"yes\n",
		);
		expect(deleteLinkVisits.status, deleteLinkVisits.error).toBe(0);
		expect(deleteLinkVisits.out).toContain("Successfully deleted 1 visits");
		expect((await run(["visit:non-orphan", "-f", "csv"])).out).toBe(header);
		expect((await run(["visit:orphan", "-f", "csv"])).out).toContain("regular_404");
		const deleteOrphans = await run(["visit:orphan-delete"], {}, "yes\n");
		expect(deleteOrphans.status, deleteOrphans.error).toBe(0);
		expect((await run(["visit:orphan", "-f", "csv"])).out).toBe(header);
	});
});

test("Matomo backfill posts matching visits and preserves the custom site dimensions", async () => {
	const reports: {
		pathname: string;
		query: string;
		method: string;
		userAgent: string | null;
		body: URLSearchParams;
	}[] = [];
	using sink = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			reports.push({
				pathname: url.pathname,
				query: url.search,
				method: request.method,
				userAgent: request.headers.get("user-agent"),
				body: new URLSearchParams(await request.text()),
			});
			return new Response(null, { status: 500 });
		},
	});
	await installation(async ({ run, directory }) => {
		using db = new Database(join(directory, "store.sqlite"));
		db.run("UPDATE visits SET remote_addr = '203.0.113.0' WHERE link_id IS NOT NULL");
		const result = await run(
			["integration:matomo:send-visits", "-n", "--since=2025-03-01", "--until=2025-03-01T04:05:06Z"],
			{
				MATOMO_ENABLED: "(true)",
				MATOMO_BASE_URL: `${sink.url.origin}/analytics/`,
				MATOMO_SITE_ID: "7",
				MATOMO_API_TOKEN: "local-test-token",
				MATOMO_VISIT_TYPE_DIMENSION_ID: "1",
				MATOMO_IS_ORPHAN_DIMENSION_ID: "2",
				MATOMO_VISIT_DOMAIN_DIMENSION_ID: "3",
			},
		);
		expect(result.status, result.error).toBe(0);
		expect(result.out).toStartWith(".\n\n [OK] 1 visits sent to Matomo.");
		expect(reports).toHaveLength(1);
		expect(reports[0]).toMatchObject({
			pathname: "/analytics/matomo.php",
			query: "",
			method: "POST",
			userAgent: "=formula",
		});
		expect(Object.fromEntries(reports[0].body)).toMatchObject({
			idsite: "7",
			rec: "1",
			action_name: "Example",
			url: "https://go.test/hello",
			urlref: "https://ref.test/",
			cdt: "2025-03-01 04:05:06",
			cip: "203.0.113.0",
			country: "ca",
			city: "Montréal",
			lat: "45.5",
			long: "-73.6",
			dimension1: "valid_short_url",
			dimension2: "false",
			dimension3: "go.test",
			token_auth: "local-test-token",
		});
		expect(reports[0].body.get("pv_id")).toMatch(/^[a-f0-9]{6}$/);
		expect(reports[0].body.has("ua")).toBe(false);
		expect(reports[0].body.has("send_image")).toBe(false);
	});
});

async function geoLiteFixture() {
	const existing = await Bun.file(
		new URL("../../support/fixtures/metadata.mmdb", import.meta.url),
	).bytes();
	const archive = await new Bun.Archive(
		{ "GeoLite2-City_fixture/GeoLite2-City.mmdb": existing },
		{ compress: "gzip" },
	).blob();
	return { archive, existing };
}

test("GeoLite backfills stored visit addresses and retries empty locations only on request", async () => {
	const { archive, existing } = await geoLiteFixture();
	let downloads = 0;
	using source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch() {
			downloads++;
			return new Response(archive);
		},
	});
	await installation(async ({ run, directory }) => {
		const dbPath = join(directory, "GeoLite2-City.mmdb");
		const env = {
			GEOLITE_DB_PATH: dbPath,
			GEOLITE_LICENSE_KEY: "local-test-license",
			GEOLITE_DOWNLOAD_URL: source.url.href,
		};
		const downloaded = await run(["visit:download-db", "-n"], env);
		expect(downloaded.status, downloaded.error).toBe(0);
		expect(await Bun.file(dbPath).bytes()).toEqual(existing);
		using db = new Database(join(directory, "store.sqlite"));
		db.run("UPDATE visits SET remote_addr = '2001:db8::7' WHERE id = 2");
		const located = await run(["visit:locate", "-n"], env);
		expect(located.status, located.error).toBe(0);
		expect(located.out).toContain('Address located in "Canada (fixture)"');
		expect((await run(["visit:orphan", "-f", "csv"])).out).toContain("Montréal");
		db.run(`UPDATE visits SET location = '{"isEmpty":true}' WHERE id = 2`);
		expect((await run(["visit:locate", "-n"], env)).out).not.toContain("Processing IP");
		expect((await run(["visit:locate", "--retry", "-n"], env)).out).toContain(
			'Address located in "Canada (fixture)"',
		);
		expect((await run(["visit:locate", "--retry", "--all", "-n"], env)).status).toBe(1);
		const all = await run(["visit:locate", "--retry", "--all"], env, "yes\n");
		expect(all.status, all.error).toBe(0);
		expect(all.out).toContain("Ignored visit with no IP address");
		expect(all.out).toContain('Address located in "Canada (fixture)"');
		expect(downloads).toBe(1);
	});
});

const redisPort = Bun.env.ZIPTWIG_TEST_REDIS_PORT;
const withRedis = test.skipIf(!redisPort);

async function lockFixture() {
	const env = {
		REDIS_SERVERS: `redis://127.0.0.1:${redisPort}`,
		CACHE_NAMESPACE: crypto.randomUUID(),
	};
	const redis = new Redis(env.REDIS_SERVERS, { retryStrategy: () => null });
	try {
		const monitor = await redis.monitor();
		return {
			env,
			redis,
			key: (operation: string) => `ziptwig:lock:${env.CACHE_NAMESPACE}:${operation}`,
			observe(matches: (args: string[]) => boolean) {
				const { promise, resolve } = Promise.withResolvers<void>();
				function listener(_time: string, args: string[]) {
					if (!matches(args)) return;
					monitor.off("monitor", listener);
					resolve();
				}
				monitor.on("monitor", listener);
				return promise;
			},
			[Symbol.dispose]() {
				monitor.disconnect();
				redis.disconnect();
			},
		};
	} catch (error) {
		redis.disconnect();
		throw error;
	}
}

function heldMirror(archive: Blob) {
	const reached = Promise.withResolvers<void>();
	const duplicate = Promise.withResolvers<void>();
	const respond = Promise.withResolvers<void>();
	let downloads = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch() {
			if (++downloads === 1) reached.resolve();
			else duplicate.resolve();
			await respond.promise;
			return new Response(archive);
		},
	});
	return {
		url: server.url.href,
		reached: reached.promise,
		duplicate: duplicate.promise,
		release: respond.resolve,
		get downloads() {
			return downloads;
		},
		[Symbol.dispose]() {
			respond.resolve();
			void server.stop(true);
		},
	};
}

function beforeExit(command: Promise<{ out: string; error: string }>, ...events: Promise<void>[]) {
	return Promise.race([
		...events,
		command.then(({ error, out }) => {
			throw new Error(`CLI exited before the expected maintenance step: ${error || out}`);
		}),
	]);
}

withRedis("concurrent GeoLite download and visit location request the shared archive once", async () => {
	const { archive } = await geoLiteFixture();
	using source = heldMirror(archive);
	using locks = await lockFixture();
	await installation(async ({ run, directory }) => {
		const env = {
			...locks.env,
			GEOLITE_DB_PATH: join(directory, "GeoLite2-City.mmdb"),
			GEOLITE_DOWNLOAD_URL: source.url,
		};
		const download = run(["visit:download-db", "-n"], env);
		try {
			await beforeExit(download, source.reached);
			const key = locks.key("geolocation-db-update");
			const attempted = locks.observe(([op, target]) => op === "set" && target === key);
			const locate = run(["visit:locate", "-n"], env);
			try {
				await beforeExit(locate, source.duplicate, attempted);
			} finally {
				source.release();
				await locate;
			}
			const [first, second] = await Promise.all([download, locate]);
			expect(first.status, first.error || first.out).toBe(0);
			expect(second.status, second.error || second.out).toBe(0);
			expect(second.out).toContain("GeoLite2 db file is up to date.");
			expect(source.downloads).toBe(1);
		} finally {
			source.release();
			await download;
		}
	});
});

withRedis("visit location skips a competing process but not a separate namespace", async () => {
	const { archive, existing } = await geoLiteFixture();
	using source = heldMirror(archive);
	using locks = await lockFixture();
	await installation(async ({ run, directory }) => {
		const env = {
			...locks.env,
			GEOLITE_DB_PATH: join(directory, "GeoLite2-City.mmdb"),
			GEOLITE_DOWNLOAD_URL: source.url,
		};
		const locate = run(["visit:locate", "-n"], env);
		try {
			await beforeExit(locate, source.reached);
			const contender = await run(["visit:locate", "--retry", "-n"], env);
			expect(contender.status, contender.error).toBe(2);
			expect(contender.out).toContain('Command "visit:locate" is already in progress. Skipping.');
			using db = new Database(join(directory, "store.sqlite"));
			expect(db.query("SELECT location FROM visits WHERE id = 2").get()).toEqual({ location: "null" });

			const otherFile = join(directory, "separate.mmdb");
			await Bun.write(otherFile, existing);
			const other = await run(["visit:locate", "-n"], {
				...env,
				SQLITE_PATH: join(directory, "separate.sqlite"),
				CACHE_NAMESPACE: `${env.CACHE_NAMESPACE}-other`,
				GEOLITE_DB_PATH: otherFile,
			});
			expect(other.status, other.error).toBe(0);
			expect(other.out).toContain("Finished locating visits");
		} finally {
			source.release();
			await locate;
		}
		const owner = await locate;
		expect(owner.status, owner.error).toBe(0);
		expect(owner.out).toContain("Processing IP");
		expect(source.downloads).toBe(1);
	});
});

withRedis("a download renews its lease but cannot publish or touch a successor's lease", async () => {
	const { archive } = await geoLiteFixture();
	using source = heldMirror(archive);
	using locks = await lockFixture();
	const key = locks.key("geolocation-db-update");
	try {
		await installation(async ({ run, directory }) => {
			const path = join(directory, "GeoLite2-City.mmdb");
			const download = run(["visit:download-db", "-n"], {
				...locks.env,
				GEOLITE_DB_PATH: path,
				GEOLITE_DOWNLOAD_URL: source.url,
			});
			try {
				await beforeExit(download, source.reached);
				expect(await locks.redis.pttl(key)).toBeGreaterThan(0);
				expect(await locks.redis.pexpire(key, 8_000)).toBe(1);
				const renewed = locks.observe(([op, , , target]) => op === "eval" && target === key);
				// The production timer runs in the child process; observe its real Redis renewal.
				await beforeExit(download, renewed);
				expect(await locks.redis.pttl(key)).toBeGreaterThan(8_000);

				expect(await locks.redis.pexpireat(key, 1)).toBe(1);
				expect(await locks.redis.set(key, "successor", "PX", 8_000, "NX")).toBe("OK");
			} finally {
				source.release();
				await download;
			}
			const finished = await download;
			expect(finished.status, finished.error).toBe(1);
			expect(finished.error).toContain('Lost Redis maintenance lock "geolocation-db-update".');
			expect(await Bun.file(path).exists()).toBe(false);
			expect(await locks.redis.get(key)).toBe("successor");
			expect(await locks.redis.pttl(key)).toBeLessThanOrEqual(8_000);
		});
	} finally {
		await locks.redis.del(key);
	}
});

withRedis("a failed GeoLite mirror releases the lease for the next download", async () => {
	const { archive, existing } = await geoLiteFixture();
	using locks = await lockFixture();
	let downloads = 0;
	using source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch() {
			return ++downloads === 1 ? new Response(null, { status: 503 }) : new Response(archive);
		},
	});
	await installation(async ({ run, directory }) => {
		const path = join(directory, "GeoLite2-City.mmdb");
		const env = {
			...locks.env,
			GEOLITE_DB_PATH: path,
			GEOLITE_DOWNLOAD_URL: source.url.href,
		};
		const failed = await run(["visit:download-db", "-n"], env);
		expect(failed.status).toBe(1);
		expect(failed.out).toContain("GeoLite2 db file download failed.");
		expect(await locks.redis.exists(locks.key("geolocation-db-update"))).toBe(0);
		const retried = await run(["visit:download-db", "-n"], env);
		expect(retried.status, retried.error).toBe(0);
		expect(await Bun.file(path).bytes()).toEqual(existing);
	});
});

test("a configured but unavailable Redis server prevents geolocation without leaking credentials", async () => {
	const unavailable = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			data(socket) {
				socket.end();
			},
		},
	});
	try {
		await installation(async ({ run, directory }) => {
			const unavailableUri = `redis://:fixture-secret@127.0.0.1:${unavailable.port}`;
			const failed = await run(["visit:locate", "-n", "-vv"], { REDIS_SERVERS: unavailableUri });
			expect(failed.status).toBe(1);
			expect(failed.error).toContain("Could not connect to Redis for maintenance locks.");
			expect(failed.error).not.toContain("fixture-secret");
			using db = new Database(join(directory, "store.sqlite"));
			expect(db.query("SELECT location FROM visits WHERE id = 2").get()).toEqual({ location: "null" });
		});
	} finally {
		unavailable.stop(true);
	}
});

withRedis("explicit schema creation waits before opening the database", async () => {
	using locks = await lockFixture();
	const key = locks.key("db:schema");
	await installation(async ({ run, directory }) => {
		const path = join(directory, "schema.sqlite");
		await locks.redis.set(key, "other owner", "PX", 10_000);
		const attempted = locks.observe(([op, target]) => op === "set" && target === key);
		const creation = run(["db:create", "-n"], { ...locks.env, SQLITE_PATH: path });
		try {
			await beforeExit(creation, attempted);
			expect(await Bun.file(path).exists()).toBe(false);
		} finally {
			await locks.redis.del(key);
			await creation;
		}
		const finished = await creation;
		expect(finished.status, finished.error).toBe(0);
		using db = new Database(path);
		expect(db.query("SELECT name FROM sqlite_schema WHERE name = 'links'").get()).toEqual({
			name: "links",
		});
	});
});
