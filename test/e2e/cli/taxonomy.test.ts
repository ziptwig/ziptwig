import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Run = (args: string[], input?: string) => { status: number | null; out: string; error: string };

function installation(work: (run: Run) => void) {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-taxonomy-"));
	try {
		work((args, input = "") => {
			const result = Bun.spawnSync([process.execPath, "--no-env-file", "server.ts", ...args], {
				cwd: join(import.meta.dir, "../../.."),
				env: {
					...process.env,
					SQLITE_PATH: join(directory, "store.sqlite"),
					DATABASE_URL: "",
					API_KEY: "",
					API_KEYS: "",
					DEFAULT_ORIGIN: "https://sho.rt",
					BASE_PATH: "",
					AUTO_RESOLVE_TITLES: "false",
				},
				stdin: Buffer.from(input),
				stdout: "pipe",
				stderr: "pipe",
				timeout: 5_000,
			});
			return { status: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
		});
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

test("tag management preserves conflicts and accepts repeated tag names for deletion", () =>
	installation((run) => {
		expect(run(["short-url:create", "https://example.com", "--tag=first", "--tag=second"]).status).toBe(
			0,
		);
		const conflict = run(["tag:rename", "first", "second"]);
		expect(conflict.status).toBe(1);
		expect(conflict.out).toContain("[ERROR] You cannot rename tag first to second");
		expect(conflict.error).toBe("");
		expect(run(["tag:rename", "first", "renamed"]).status).toBe(0);
		expect(run(["tag:list"]).out).toMatch(/\| renamed\s+\| 1\s+\| 0\s+\|/);
		expect(run(["tag:delete"]).status).toBe(2);
		expect(run(["tag:delete", "--name=renamed", "-t", "second"]).status).toBe(0);
		expect(run(["tag:list"]).out).toContain("No tags found");
	}));

test("domain prompts can replace one redirect while removing another", () =>
	installation((run) => {
		expect(
			run(
				["domain:redirects", "go.example.com"],
				"https://example.com/base\nhttps://example.com/404\nhttps://example.com/invalid\n",
			).status,
		).toBe(0);
		const updated = run(["domain:redirects"], "0\n0\n2\n1\nhttps://example.com/replacement\n");
		expect(updated.out).toContain(
			"Select the domain to configure:\n  [0] go.example.com\n  [1] New domain\n > ",
		);
		expect(updated.status).toBe(0);
		expect(updated.out).toContain('"Not found" redirects properly set for "go.example.com"');
		const listed = run(["domain:list", "-r"]);
		expect(listed.status).toBe(0);
		expect(listed.out).toContain("* Base URL: https://example.com/base");
		expect(listed.out).toContain("* Regular 404: N/A");
		expect(listed.out).toContain("* Invalid short URL: https://example.com/replacement");
		expect(listed.out).not.toContain("https://example.com/invalid");
	}));

test("domain redirects preserve the exact authority separately from the default domain", () =>
	installation((run) => {
		const configured = run(["domain:redirects", "SHO.RT:443"], "/base\n\n0\n");
		expect(configured.status).toBe(0);
		expect(run(["domain:redirects", "SHO.RT:443", "-n"]).status).toBe(0);
		const listed = run(["domain:list", "-r"]).out;
		expect(listed).toMatch(/\| sho\.rt\s+\| Yes\s+\| \* Base URL: N\/A\s+\|/);
		expect(listed).toMatch(/\| SHO\.RT:443\s+\| No\s+\| \* Base URL: \/base\s+\|/);
		expect(listed).toContain("* Invalid short URL: 0");
	}));

test("rule management retries invalid answers and persists only saved changes in priority order", () =>
	installation((run) => {
		expect(
			run([
				"short-url:create",
				"https://example.com",
				"--custom-slug=managed",
				"--domain=go.example.com",
			]).status,
		).toBe(0);
		const command = ["short-url:manage-rules", "managed", "-d", "go.example.com"];
		const edited = run(
			command,
			[
				"0",
				"no",
				"1",
				"invalid",
				"https://example.com/first",
				"1",
				"",
				"en",
				"no",
				"0",
				"2",
				"https://example.com/second",
				"0",
				"1",
				"no",
				"2",
				"2",
				"1",
				"3",
				"",
			].join("\n"),
		);
		expect(edited.status).toBe(0);
		expect(edited.out).toContain("The priority must be a numeric positive value");
		expect(edited.out).toContain("Provided value does not match a loose URI pattern");
		expect(edited.out).toContain("The value is mandatory");
		const discarded = run(command, "1\n1\n4\n");
		expect(discarded.status).toBe(0);
		expect(discarded.out).not.toContain("Rules properly saved");
		const listed = run([...command, "--no-interaction"]);
		expect(listed.status).toBe(0);
		expect(listed.out).toMatch(/^ ---------- ------------------------- /);
		expect(listed.out).toMatch(/^ {2}1\s+device is ios\s+https:\/\/example\.com\/second +$/m);
		expect(listed.out).toMatch(/^ {2}2\s+en language is accepted\s+https:\/\/example\.com\/first +$/m);
	}));

test("rule management distinguishes the implicit default domain and preserves empty query values", () =>
	installation((run) => {
		expect(run(["short-url:create", "https://example.com", "--custom-slug=managed"]).status).toBe(0);
		const command = ["short-url:manage-rules", "managed"];
		const missing = run([...command, "-d", "sho.rt", "-n"]);
		expect(missing.status).toBe(1);
		expect(missing.out).toContain("[ERROR] Short URL for sho.rt/managed not found");
		expect(missing.error).toBe("");

		const aborted = run(command, "bad\n");
		expect(aborted.status).toBe(1);
		expect(aborted.error).toContain('Value "bad" is invalid');

		// 00 is not a choice index. EOF on the final action selects Save and exit.
		const saved = run(command, "00\n0\n\nhttps://example.com/target\n2\nq\n\nno\n");
		expect(saved.status).toBe(0);
		expect(saved.out).toContain('[ERROR] Value "00" is invalid');
		expect(saved.out).toContain("Type of the condition?:\n  [0 ] device");
		const listed = run([...command, "-n"]);
		expect(listed.status).toBe(0);
		const row = /^ {2}1\s+query string contains q=\s+https:\/\/example\.com\/target +$/m;
		expect(listed.out).toMatch(row);
		const colored = run([...command, "-n", "--ansi"]).out;
		expect(colored).toContain("\x1b[33mquery string contains q=\x1b[39m");
		expect(Bun.stripANSI(colored)).toMatch(row);
	}));
