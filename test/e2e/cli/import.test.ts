import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function installation(run: (directory: string, cli: Cli) => Promise<void>) {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-import-"));
	try {
		await run(directory, async (input, ...args) => {
			const command = Bun.spawn([process.execPath, "--no-env-file", "server.ts", ...args], {
				cwd: join(import.meta.dir, "../../.."),
				env: { DEFAULT_ORIGIN: "https://go.test", SQLITE_PATH: join(directory, "import.sqlite") },
				stdin: new Blob([input]),
				stdout: "pipe",
				stderr: "pipe",
				timeout: 4_000,
			});
			const [status, out, err] = await Promise.all([
				command.exited,
				new Response(command.stdout).text(),
				new Response(command.stderr).text(),
			]);
			return { status, out, err };
		});
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

type Cli = (input: string, ...args: string[]) => Promise<{ status: number; out: string; err: string }>;

test("CSV offers the oracle's retries and remembers differing imported and generated codes", async () => {
	await installation(async (directory, cli) => {
		const file = join(directory, "in.csv");
		await Bun.write(
			file,
			'Long URL;Short Code;Title;Tags\nhttps://example.test/first;one;"A; B";" red | blue "\nhttps://example.test/duplicate;one;;\nhttps://example.test/conflicting;used;;\n',
		);
		expect(
			(await cli("", "short-url:create", "https://example.test/regular", "--custom-slug=used", "-n"))
				.status,
		).toBe(0);
		const result = await cli(`csv\n\n${file}\ninvalid\nSemicolon\n0\n`, "short-url:import");
		expect(result.status).toBe(0);
		expect(result.err).toBe("");
		for (const text of [
			"What is the source you want to import from:",
			"[ERROR] The path of the file is required.",
			'Value "invalid" is invalid',
			"What's the delimiter used to separate values? [Comma]:\n  [,] Comma\n  [;] Semicolon",
			"Importing short URLs\n====================",
			"https://example.test/first: Imported",
			"https://example.test/duplicate: Skipped",
			"[Skip]:\n  [0] Generate new short-code\n  [1] Skip",
			"https://example.test/conflicting: Imported",
			"[OK] Data properly imported!",
		])
			expect(result.out).toContain(text);
		const again = await cli(`${file}\n;\n`, "short-url:import", "csv");
		expect(again.status).toBe(0);
		expect(again.out).not.toContain("already in use");
		expect(again.out).toContain("https://example.test/conflicting: Skipped");
		const list = (await cli("", "short-url:list", "--all", "--show-tags", "-n")).out;
		expect(list).toContain("A; B");
		expect(list).toContain("blue, red");
		expect(list).not.toContain("https://example.test/duplicate");
		expect(list.match(/https:\/\/example.test\/conflicting/g)).toHaveLength(1);
		expect((await cli("", "short-url:resolve", "used", "-n")).out).toContain(
			"https://example.test/regular",
		);
	});
});

test("import matches default domain provenance with or without an explicit authority", async () => {
	await installation(async (directory, cli) => {
		const file = join(directory, "default.csv");
		const run = () => cli(`${file}\n\n1\n`, "short-url:import", "csv");
		await Bun.write(file, "Long URL,Short Code,Domain\nhttps://example.test/first,same,go.test\n");
		expect((await run()).out).toContain("https://example.test/first: Imported");
		expect((await run()).out).toContain("https://example.test/first: Skipped");
		await Bun.write(file, "Long URL,Short Code,Domain\nhttps://example.test/next,same,\n");
		expect((await run()).out).toContain("https://example.test/next: Skipped");
		await Bun.write(file, "Long URL,Short Code,Domain\njavascript:alert(1),unsafe,\n");
		expect((await run()).out).toContain("javascript:alert(1): Skipped. Reason: Invalid long URL.");
	});
});

test("Shlink imports rules and paginated history, then only adds newer visits", async () => {
	let newer = false;
	const source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			if (req.headers.get("x-api-key") !== "offline-source") return new Response(null, { status: 401 });
			const { pathname, searchParams } = new URL(req.url);
			const page = Number(searchParams.get("page"));
			const visit = (referer: string, day: number) => ({
				date: `2023-01-0${day}T10:00:00+00:00`,
				referer,
				userAgent: "Googlebot",
				visitedUrl: "https://remote.test/orphan",
				redirectUrl: "https://example.test/redirect",
				type: "regular_404",
			});
			switch (pathname) {
				case "/rest/v3/short-urls":
					return Response.json({
						shortUrls: {
							data: [
								page === 1
									? {
											shortCode: "old",
											longUrl: "https://example.test/old",
											dateCreated: "2022-01-01T10:00:00+00:00",
											visitsSummary: { total: 301 },
										}
									: {
											shortCode: "other",
											longUrl: "https://example.test/other",
											visitsCount: 0,
										},
							],
							pagination: { currentPage: page, pagesCount: 2 },
						},
					});
				case "/rest/v3/short-urls/old/redirect-rules":
					return Response.json({
						redirectRules: [
							{
								longUrl: "https://example.test/rule",
								conditions: [{ type: "device", matchValue: "desktop" }],
							},
						],
					});
				case "/rest/v3/short-urls/old/visits":
					return Response.json({
						visits: {
							data:
								page === 2
									? [visit("first", 1)]
									: newer
										? [visit("third", 3), visit("second", 2)]
										: [visit("second", 2)],
						},
					});
				case "/rest/v3/visits":
					return Response.json({ visits: { orphanVisits: { total: newer ? 2 : 1 } } });
				case "/rest/v3/visits/orphan":
					return Response.json({
						visits: {
							data: newer ? [visit("orphan-next", 4), visit("orphan", 3)] : [visit("orphan", 3)],
						},
					});
				default:
					return new Response(null, { status: 404 });
			}
		},
	});
	try {
		await installation(async (_directory, cli) => {
			const run = () =>
				cli(`yes\nyes\n${source.url.origin}\noffline-source\n`, "short-url:import", "shlink");
			const first = await run();
			expect(first.status).toBe(0);
			expect(first.out).toContain("https://example.test/old: Imported with 2 visits");
			expect(first.out).toContain("Imported 1 orphan visits.");
			newer = true;
			const resumed = await run();
			expect(resumed.status).toBe(0);
			expect(resumed.out).toContain("https://example.test/old: Skipped. Imported 1 visits");
			expect(resumed.out).toContain("https://example.test/other: Skipped");
			expect(resumed.out).toContain("Imported 1 orphan visits.");
			const visits = await cli("", "short-url:visits", "old", "-n", "-f", "csv");
			expect(visits.status).toBe(0);
			expect(visits.out.match(/\b(third|second|first)\b/g)).toEqual(["third", "second", "first"]);
			const listed = await cli("", "short-url:list", "--all", "-n");
			expect(listed.out).toContain("2022-01-01T10:00:00+00:00");
			const rules = await cli("", "short-url:manage-rules", "old", "-n");
			expect(rules.out).toContain("https://example.test/rule");
		});
	} finally {
		source.stop(true);
	}
});

test("import distinguishes source errors from interactive and non-interactive argument errors", async () => {
	await installation(async (_directory, cli) => {
		const invalid = await cli("", "short-url:import", "unknown", "-n");
		expect(invalid.status).toBe(1);
		expect(invalid.out).toBe("");
		expect(invalid.err).toContain('The value "unknown" is not valid for the "source" argument.');
		const extended = await cli("", "short-url:import", "csv", "--extended");
		expect(extended.status).toBe(1);
		expect(extended.err).toContain("--extended option requires the shlink source");
		const missing = await cli("", "short-url:import", "-n");
		expect(missing.status).toBe(1);
		expect(missing.err).toContain('Not enough arguments (missing: "source").');
		for (const source of ["shlink", "kutt", "yourls"]) {
			const result = await cli("", "short-url:import", source, "-n");
			expect(result.status).toBe(1);
			expect(result.err).toBe("");
			expect(result.out).toContain("[ERROR] An error occurred while importing URLs.");
		}
	});
});
