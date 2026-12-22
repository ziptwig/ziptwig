import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../tools/conventions.ts", import.meta.url));
const env = {
	PATH: Bun.env.PATH,
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_SYSTEM: "/dev/null",
	GIT_AUTHOR_NAME: "Fixture",
	GIT_AUTHOR_EMAIL: "fixture@example.invalid",
	GIT_COMMITTER_NAME: "Fixture",
	GIT_COMMITTER_EMAIL: "fixture@example.invalid",
};
let cwd: string;
let tree: string;
let base: string;

function git(args: string[], stdin = "") {
	const result = Bun.spawnSync(["git", ...args], {
		cwd,
		env,
		stdin: Buffer.from(stdin),
		stderr: "pipe",
	});
	if (!result.success) throw new Error(result.stderr.toString());
	return result.stdout.toString().trim();
}

function commit(message: string, ...parents: string[]) {
	return git(["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent])], `${message}\n`);
}

beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), "ziptwig-conventions-"));
	git(["init", "--quiet", "--object-format=sha1"]);
	tree = git(["mktree"]);
	base = commit("Legacy commit outside the event range");
});

afterEach(() => rmSync(cwd, { force: true, recursive: true }));

function check(event: string, payload: unknown) {
	const path = join(cwd, "payload.json");
	writeFileSync(path, JSON.stringify(payload));
	const result = Bun.spawnSync([process.execPath, "--no-env-file", script], {
		cwd,
		env: { ...env, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: path },
		stderr: "pipe",
	});
	return { status: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

function pullRequest(head: string, fields: Record<string, unknown> = {}) {
	return {
		title: "fix: stop redirect loops",
		base: { sha: base },
		head: { sha: head, ref: "fix/redirect-loop-2" },
		user: { login: "contributor", type: "User" },
		...fields,
	};
}

test("an edited PR validates its diverged event range and allows a conventional merge", () => {
	const baseTip = commit("Another legacy commit outside the range", base);
	const first = commit("feat(api.v2/short-links): add redirects\n\nSome free-form body text.", base);
	const second = commit("test: cover redirects", base);
	const head = commit("chore: merge redirect coverage", first, second);
	const result = check("pull_request", {
		action: "edited",
		pull_request: pullRequest(head, { base: { sha: baseTip } }),
	});
	expect(result.status).toBe(0);
});

test.each(["commit", "merge"])("a synchronize event rejects a nonconventional %s", (kind) => {
	const marker = "::error::UNTRUSTED_CONVENTIONS_DATA";
	const first = commit(kind === "commit" ? marker : "fix: stop redirect loops", base);
	const second = commit("docs: describe redirects", base);
	const head = commit(kind === "merge" ? marker : "chore: merge redirect docs", first, second);
	const result = check("pull_request", { action: "synchronize", pull_request: pullRequest(head) });
	expect(result.status).toBe(1);
	expect(result.output).toContain(kind === "commit" ? first : head);
	expect(result.output).not.toContain(marker);
});

test.each([
	"fix!: remove the legacy route",
	"fix: replace the old route\n\nBREAKING CHANGE: remove the old route",
	"fix: replace the old route\n\nThis uses a new router.\n\nRefs #137\nBREAKING-CHANGE: remove the old route",
])("a breaking commit requires the squash title to carry !", (message) => {
	const first = commit(message, base);
	const head = commit("docs: document the new route", first);
	const result = check("pull_request", { pull_request: pullRequest(head) });
	expect(result.status).toBe(1);
	expect(result.output).toMatch(/PR title.*!/);
	expect(
		check("pull_request", {
			pull_request: pullRequest(head, { title: "feat(api)!: use the new route" }),
		}).status,
	).toBe(0);
});

test("a breaking-change phrase within prose is not a footer", () => {
	const head = commit("docs: explain release notes\n\nThe text BREAKING CHANGE: is a marker.", base);
	expect(check("pull_request", { pull_request: pullRequest(head) }).status).toBe(0);
});

test("a NUL in a raw commit message is not silently stripped before validation", () => {
	const seed = git(["cat-file", "commit", commit("fix: redirects", base)]);
	const head = git(
		["hash-object", "--literally", "-t", "commit", "-w", "--stdin"],
		`${seed}\0\n\nBREAKING CHANGE: remove the old route\n`,
	);
	const result = check("push", { ref: "refs/heads/main", before: base, after: head });
	expect(result.status).toBe(1);
	expect(result.output).toContain(head);
});

test("only the GitHub PR author can qualify for the native Dependabot branch exception", () => {
	const sha = commit("build(deps): bump checkout", base);
	const head = { sha, ref: "dependabot/github_actions/actions/checkout-6.0.2" };
	const bot = { login: "dependabot[bot]", type: "Bot" };
	expect(check("pull_request", { sender: bot, pull_request: pullRequest(sha, { head }) }).status).toBe(
		1,
	);
	expect(check("pull_request", { pull_request: pullRequest(sha, { head, user: bot }) }).status).toBe(0);
});

test.each([
	{ title: "fix: correct routing\n::error::UNTRUSTED_CONVENTIONS_DATA" },
	{ title: "feature: correct routing" },
	{ title: "fix(api..v2): correct routing" },
	{ title: "fix: " },
	{ branch: "fix/redirect--loop" },
	{ branch: "fix/redirect/loop" },
	{ branch: "fix/redirect;UNTRUSTED_CONVENTIONS_DATA" },
])("rejects malformed or injection-shaped PR metadata without echoing it", ({ title, branch }) => {
	const sha = commit("fix: stop redirect loops", base);
	const pr = pullRequest(sha, title !== undefined ? { title } : { head: { sha, ref: branch } });
	const result = check("pull_request", { pull_request: pr });
	expect(result.status).toBe(1);
	expect(result.output).toMatch(title !== undefined ? /PR title/ : /PR branch/);
	expect(result.output).not.toContain("UNTRUSTED_CONVENTIONS_DATA");
});

test("a push checks local history, not the event's supplied commits array", () => {
	const ref = "refs/heads/main";
	const first = commit("No conventional header", base);
	const after = commit("perf: optimize redirects", first);
	const commits = [{ id: after, message: "perf: optimize redirects" }];
	const result = check("push", { ref, before: base, after, commits });
	expect(result.status).toBe(1);
	expect(result.output).toContain(first);
	expect(check("push", { ref, before: first, after, commits }).status).toBe(0);
});

test("push validation rejects empty, unresolved and malformed object ranges", () => {
	const ref = "refs/heads/main";
	const head = commit("fix: stop redirect loops", base);
	for (const [before, after] of [
		[head, base],
		[base, base],
		[base, "a".repeat(40)],
		["0".repeat(40), head],
		["--all UNTRUSTED_CONVENTIONS_DATA", head],
		["HEAD", head],
	]) {
		const result = check("push", { ref, before, after });
		expect(result.status).toBe(1);
		expect(result.output).toMatch(/range|SHA/);
		expect(result.output).not.toContain("UNTRUSTED_CONVENTIONS_DATA");
	}
});

test("a shallow checkout fails closed even when both endpoint commits are present", () => {
	const head = commit("fix: stop redirect loops", base);
	writeFileSync(join(cwd, ".git/shallow"), `${base}\n`);
	const result = check("push", { ref: "refs/heads/main", before: base, after: head });
	expect(result.status).toBe(1);
	expect(result.output).toContain("fetch-depth: 0");
});
