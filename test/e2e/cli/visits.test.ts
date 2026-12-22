import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
		const command = Bun.spawn([process.execPath, "--no-env-file", "server.ts", ...args], {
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

test("GeoLite backfills stored visit addresses and retries empty locations only on request", async () => {
	const existing = await Bun.file(
		new URL("../../support/fixtures/metadata.mmdb", import.meta.url),
	).bytes();
	const archive = await new Bun.Archive(
		{ "GeoLite2-City_fixture/GeoLite2-City.mmdb": existing },
		{ compress: "gzip" },
	).blob();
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
