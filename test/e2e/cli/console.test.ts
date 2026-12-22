import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function run(...args: string[]) {
	const dir = mkdtempSync(join(tmpdir(), "zt-console-"));
	try {
		const result = Bun.spawnSync([process.execPath, "server.ts", ...args], {
			env: { SQLITE_PATH: join(dir, "missing", "db.sqlite") },
			timeout: 3000,
		});
		return { status: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("command discovery works without a database or server credentials", () => {
	const list = run("list", "--raw", "short-url");
	expect(list.status).toBe(0);
	expect(list.out).toContain("short-url:create");
	expect(list.out).not.toContain("tag:list");
	expect(run("help", "short-url:create").out).toContain("--custom-slug");
});

test("rejects unknown commands and options before opening a database", () => {
	const unknown = run("unknown:command");
	expect(unknown.status).not.toBe(0);
	expect(unknown.error).toContain('There are no commands defined in the "unknown" namespace.');
	const option = run("tag:delete", "--misspelled");
	expect(option.status).not.toBe(0);
	expect(option.error).toContain("--misspelled");
	expect(option.error).toEndWith("tag:delete [-t|--name NAME]\n\n");
});

test("non-interactive missing arguments fail before database access, with usage on stderr", () => {
	const result = run("tag:rename", "one", "-n");
	expect(result.status).toBe(1);
	expect(result.out).toBe("");
	expect(result.error).toContain('Not enough arguments (missing: "new-name").');
	expect(result.error).toEndWith("tag:rename <old-name> <new-name>\n\n");
});

test("a bare namespace is a failed invocation, not the list command", () => {
	const group = run("tag");
	expect(group.status).toBe(1);
	expect(group.out).toBe("");
	expect(group.error).toBe(run("list", "tag").out);
});

test("completion distinguishes errors, empty results and nested commands", () => {
	expect(run("_complete").status).toBe(2);
	expect(run("_complete", "-s", "bash", "-i", "cli", "-i", "tag", "-c", "2").out).toBe(
		"delete\nlist\nrename\nvisits\n",
	);
	expect(run("_complete", "-s", "fish", "-i", "cli", "-i", "tag:list", "-c", "2").out).toBe("");
	expect(run("completion", "bad").status).toBe(2);
});

test("abbreviations resolve unique commands but report all ambiguous choices", () => {
	expect(run("s:c", "--help").out).toBe(run("short-url:create", "--help").out);
	const ambiguous = run("api-key:d");
	expect(ambiguous.status).toBe(1);
	expect(ambiguous.error).toContain("api-key:delete");
	expect(ambiguous.error).toContain("api-key:disable");
	expect(run("tag:lst").error).toContain("tag:list");
});

test("machine-readable discovery distinguishes short lists and full help", () => {
	const short = JSON.parse(run("list", "tag", "--short", "--format=json").out);
	expect(short.commands.map((item: { name: string }) => item.name)).toEqual([
		"tag:delete",
		"tag:list",
		"tag:rename",
		"tag:visits",
	]);
	expect(short.commands[0]).not.toHaveProperty("definition");
	expect(run("help", "tag:delete", "--format=rst").out).toContain("- **Is multiple**: yes");
	expect(run("help", "tag:delete", "--format=xml").out).toContain('is_multiple="1"');
	expect(run("help", "tag:list", "--bad").out).toBe(run("tag:list", "--help").out);
});
