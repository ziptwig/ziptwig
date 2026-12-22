import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterEach(() => {
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function installation() {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-links-"));
	directories.push(directory);
	const file = join(directory, "store.sqlite");
	const invoke = (input: string | undefined, args: string[]) => {
		const result = Bun.spawnSync([process.execPath, "--no-env-file", "server.ts", ...args], {
			cwd: join(import.meta.dir, "../../.."),
			env: {
				...process.env,
				SQLITE_PATH: file,
				DATABASE_URL: "",
				API_KEY: "",
				API_KEYS: "",
				DEFAULT_ORIGIN: "https://sho.rt",
				BASE_PATH: "",
				DELETE_SHORT_URL_THRESHOLD: "0",
				AUTO_RESOLVE_TITLES: "false",
			},
			stdin: input === undefined ? "ignore" : Buffer.from(input),
			stdout: "pipe",
			stderr: "pipe",
			timeout: 5_000,
		});
		return { status: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
	};
	return {
		run: (...args: string[]) => invoke(undefined, args),
		answer: (input: string, ...args: string[]) => invoke(input, args),
	};
}

test("link commands persist domain-scoped creation, edition, listing, resolution and forced deletion", () => {
	const { run } = installation();
	const created = run(
		"short-url:create",
		"https://example.com/first",
		"--custom-slug=hello",
		"--domain=go.example.com",
		"--tag=Alpha",
		"--tag=Beta",
		"--title=First",
		"--crawlable",
	);
	expect(created.status).toBe(0);
	expect(created.out).toBe(
		"Processed long URL: https://example.com/first\nGenerated short URL: https://go.example.com/hello\n",
	);
	expect(run("short-url:resolve", "hello", "-d", "go.example.com").out).toBe(
		"Long URL: https://example.com/first\n",
	);
	const edited = run(
		"short-url:edit",
		"hello",
		"--domain=go.example.com",
		"--long-url=https://example.com/second",
		"--title=Second",
		"--no-crawlable",
		"--tag=Gamma",
	);
	expect(edited.status).toBe(0);
	expect(edited.out).toContain('[OK] Short URL "https://go.example.com/hello" properly edited');
	expect(run("short-url:resolve", "hello", "-d", "go.example.com").out).toBe(
		"Long URL: https://example.com/second\n",
	);
	expect(run("short-url:resolve", "hello").status).toBe(1);
	const listed = run(
		"short-url:list",
		"--all",
		"--tag=<b>Gamma</b>",
		"--show-tags",
		"--show-domain",
		"--show-api-key",
	);
	expect(listed.status).toBe(0);
	expect(listed.out).toContain("https://example.com/second");
	expect(listed.out).toContain("gamma");
	expect(listed.out).toContain("go.example.com");
	expect(listed.out).toContain("API Key Name");
	expect(run("short-url:delete", "hello", "--domain=go.example.com", "--ignore-threshold").status).toBe(
		0,
	);
	expect(run("short-url:resolve", "hello", "--domain=go.example.com").status).toBe(1);
});

test("short code lengths below four are clamped and existing links can be reused", () => {
	const { run } = installation();
	const generated = run("short-url:create", "https://example.com", "--short-code-length=1");
	expect(generated.status).toBe(0);
	expect(generated.out).toMatch(/Generated short URL: https:\/\/sho\.rt\/[A-Za-z0-9]{4}\n/);
	const original = run("short-url:create", "https://example.org", "--custom-slug=reuse");
	expect(original.status).toBe(0);
	expect(run("short-url:create", "https://example.org", "--find-if-exists").out).toBe(original.out);
	const duplicate = run("short-url:create", "https://example.net", "--custom-slug=reuse");
	expect(duplicate.status).toBe(1);
	expect(duplicate.out).toContain('[ERROR] Provided slug "reuse" is already in use.');
	expect(duplicate.error).toBe("");
	const prefixed = run(
		"short-url:create",
		"https://example.net",
		"--custom-slug=",
		"--path-prefix=prefix",
	);
	expect(prefixed.status).toBe(0);
	expect(prefixed.out).toContain("Generated short URL: https://sho.rt/prefix");
});

test("creation retries an empty answer while resolution reports its missing argument", () => {
	const { answer, run } = installation();
	const created = answer(
		"\n https://example.test/answer \n",
		"short-url:create",
		"--custom-slug=answer",
	);
	expect(created.status).toBe(0);
	expect(created.out).toContain('[ERROR] The "long-url" argument requires a value.');
	expect(run("short-url:resolve", "answer").out).toBe("Long URL: https://example.test/answer\n");
	const missing = answer("\nanswer\n", "short-url:resolve");
	expect(missing.status).toBe(1);
	expect(missing.error).toContain('Not enough arguments (missing: "short-code").');
});

test("threshold cancellation returns invalid status without deleting the short URL", () => {
	const { answer, run } = installation();
	expect(run("short-url:create", "https://example.com", "--custom-slug=guarded").status).toBe(0);
	const declined = run("short-url:delete", "guarded", "--no-interaction");
	expect(declined.status).toBe(2);
	expect(declined.out).toContain("Short URL was not deleted.");
	expect(run("short-url:resolve", "guarded").status).toBe(0);
	const forced = answer("yes\n", "short-url:delete", "guarded");
	expect(forced.status).toBe(0);
	expect(forced.out).toContain("Do you want to delete it anyway? (yes/no) [no]:");
	expect(run("short-url:resolve", "guarded").status).toBe(1);
});

test("expired deletion dry run is read-only and max visits is an opt-in alternative condition", () => {
	const { answer, run } = installation();
	expect(
		run(
			"short-url:create",
			"https://example.com/expired",
			"--custom-slug=expired",
			"--valid-until=2000-01-01",
		).status,
	).toBe(0);
	expect(
		run("short-url:create", "https://example.com/limited", "--custom-slug=limited", "--max-visits=0")
			.status,
	).toBe(0);
	expect(run("short-url:create", "https://example.com/active", "--custom-slug=active").status).toBe(0);
	const dry = run("short-url:delete-expired", "--dry-run", "--evaluate-max-visits");
	expect(dry.status).toBe(0);
	expect(dry.out).toContain("There are 2 expired short URLs matching provided conditions");
	expect(run("short-url:resolve", "expired").status).toBe(0);
	const declined = answer("no\n", "short-url:delete-expired");
	expect(declined.status).toBe(2);
	expect(declined.out).toContain("This action cannot be undone. Proceed at your own risk");
	expect(run("short-url:resolve", "expired").status).toBe(0);
	expect(answer("yes\n", "short-url:delete-expired").out).toContain(
		"1 expired short URLs have been deleted",
	);
	expect(run("short-url:resolve", "limited").status).toBe(0);
	expect(run("short-url:delete-expired", "--force", "--evaluate-max-visits").out).toContain(
		"1 expired short URLs have been deleted",
	);
	expect(run("short-url:resolve", "active").status).toBe(0);
});

test("the console's short-code lookup is not affected by API routes or default domain aliases", () => {
	const { run } = installation();
	expect(run("short-url:create", "https://example.test/target", "-c", "shorten").status).toBe(0);
	for (const [command, options, message] of [
		["short-url:resolve", [], 'No URL found with short code "shorten" for domain "sho.rt"'],
		["short-url:edit", ["--title=Wrong"], 'Short URL not found for "sho.rt/shorten"'],
		[
			"short-url:delete",
			["--ignore-threshold"],
			'No URL found with short code "shorten" for domain "sho.rt"',
		],
	] as const) {
		const result = run(command, "shorten", "-d", "sho.rt", ...options);
		expect(result.status).toBe(1);
		expect(result.out).toContain(`[ERROR] ${message}`);
		expect(result.error).toBe("");
	}
	expect(run("short-url:resolve", "shorten").out).toBe("Long URL: https://example.test/target\n");
	expect(run("short-url:delete", "shorten", "--ignore-threshold").status).toBe(0);
	expect(run("short-url:resolve", "shorten").status).toBe(1);
});

test("list distinguishes out-of-range pages, integer syntax and order direction", () => {
	const { run } = installation();
	expect(run("short-url:create", "https://example.test", "-c", "one").status).toBe(0);
	const first = run("short-url:list", "--page=1.0", "--all");
	expect(first.status).toBe(0);
	expect(first.out).toContain("https://sho.rt/one");
	for (const [option, message] of [
		["--page=2", 'Page "2" does not exist. The currentPage must be inferior to "1"'],
		["--page=0", "Value 0 is not a valid positive integer."],
		[
			"--page=oops",
			'The value "oops" is not valid for the "page" option. Expected a value of type "int".',
		],
		["--order-by=title-asc", 'Resolved order direction has to be one of ["ASC", "DESC"]'],
	]) {
		const result = run("short-url:list", "--all", option);
		expect(result.status).toBe(1);
		expect(result.out).toBe("");
		expect(result.error.replace(/\s+/g, " ")).toContain(message);
		expect(result.error).toContain("short-url:list [-p|--page PAGE]");
	}
});
