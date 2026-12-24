import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { releaseWindow } from "../../tools/release";

const script = resolve("tools/release.ts");
const env = {
	PATH: Bun.env.PATH,
	GITHUB_EVENT_NAME: "workflow_dispatch",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_SYSTEM: "/dev/null",
	GIT_AUTHOR_NAME: "Fixture",
	GIT_AUTHOR_EMAIL: "fixture@example.invalid",
	GIT_COMMITTER_NAME: "Fixture",
	GIT_COMMITTER_EMAIL: "fixture@example.invalid",
};
let cwd: string;

function run(...command: string[]) {
	const result = Bun.spawnSync(command, { cwd, env, stderr: "pipe" });
	if (!result.success) throw new Error(result.stderr.toString());
	return result.stdout.toString().trim();
}

function add(message: string) {
	run("git", "commit", "--quiet", "--allow-empty", "-m", message);
}

function release() {
	return run(process.execPath, "--no-env-file", script);
}

beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), "ziptwig-release-"));
	copyFileSync("cliff.toml", join(cwd, "cliff.toml"));
	run("git", "init", "--quiet");
	add("feat: support custom domains");
});

afterEach(() => rmSync(cwd, { force: true, recursive: true }));

test("alternate Monday windows cross months and years; manual runs do not wait", () => {
	for (const [date, eligible] of [
		["2026-12-28", false],
		["2027-01-04", true],
		["2027-01-11", false],
		["2027-01-18", true],
		["2027-01-25", false],
		["2027-02-01", true],
		["2027-12-27", false],
		["2028-01-03", true],
	] as const) {
		const now = new Date(`${date}T00:00:00Z`);
		expect(releaseWindow("schedule", now)).toBe(eligible);
		expect(releaseWindow("workflow_dispatch", now)).toBeTrue();
		expect(releaseWindow("push", now)).toBeFalse();
		expect(releaseWindow("pull_request", now)).toBeFalse();
	}
});

test("initial release includes the complete history", async () => {
	expect(release()).toBe("tag=v0.1.0");
	expect(await Bun.file(join(cwd, "notes/CHANGELOG.md")).text()).toContain("support custom domains");
});

test("maintenance waits for a releasable change and appears in its notes", async () => {
	run("git", "tag", "v0.1.0");
	expect(release()).toBe("");
	add("docs: explain domain setup");
	expect(release()).toBe("");
	add("fix(api): reject duplicate aliases");
	run("git", "tag", "docs-preview");
	expect(release()).toBe("tag=v0.1.1");
	const notes = await Bun.file(join(cwd, "notes/NOTES.md")).text();
	expect(notes).toContain("reject duplicate aliases");
	expect(notes).toContain("explain domain setup");
	expect(notes).not.toContain("support custom domains");
	expect(await Bun.file(join(cwd, "notes/CHANGELOG.md")).text()).toContain("support custom domains");
});

test.each([
	["perf: speed up lookups", "v1.2.4"],
	["revert: restore old routing", "v1.2.4"],
	["feat: support aliases", "v1.3.0"],
	["refactor!: change the response format", "v2.0.0"],
	["fix: replace routing\n\nBREAKING CHANGE: remove an endpoint", "v2.0.0"],
])("applies the highest bump for %s", (message, expected) => {
	run("git", "tag", "v1.2.3");
	add("fix: correct routing");
	add(message);
	expect(release()).toBe(`tag=${expected}`);
});
