import { Buffer } from "node:buffer";

const types = "(?:feat|fix|perf|revert|docs|style|refactor|test|build|ci|chore)";
const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";
const branchPattern = new RegExp(`^${types}/${kebab}$`, "u");
const subjectPattern = new RegExp(`^${types}(?:\\(${kebab}(?:[./]${kebab})*\\))?(!)?: \\S.*$`, "u");
const subjectHelp = "use <type>[(scope)][!]: <summary> (for example, fix(api): stop redirect loops).";
const checkoutHelp = "Run in a full Git checkout (fetch-depth: 0) containing both event commits.";
const gitEnv = { ...Bun.env, GIT_NO_LAZY_FETCH: "1" };

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

function field(value: unknown, key: string): unknown {
	return value !== null && typeof value === "object" && Object.hasOwn(value, key)
		? Reflect.get(value, key)
		: undefined;
}

function objectId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value) &&
		/[1-9a-f]/u.test(value)
	);
}

function nativeDependabotBranch(branch: string, author: unknown) {
	return (
		field(author, "login") === "dependabot[bot]" &&
		field(author, "type") === "Bot" &&
		/^dependabot(?:\/[a-zA-Z\d_@+-][a-zA-Z\d_@.+-]*)+$/u.test(branch) &&
		!branch.includes("..") &&
		!branch.endsWith(".") &&
		!branch.split("/").some((part) => part.endsWith(".lock"))
	);
}

function subject(value: unknown) {
	return typeof value === "string" && !/\p{Cc}/u.test(value) ? subjectPattern.exec(value) : null;
}

function eventRange(event: string, payload: unknown) {
	if (event === "pull_request") {
		const pr = field(payload, "pull_request");
		const title = subject(field(pr, "title"));
		if (!title) fail(`Invalid PR title: ${subjectHelp}`);
		const head = field(pr, "head");
		const branch = field(head, "ref");
		if (
			typeof branch !== "string" ||
			(!branchPattern.test(branch) && !nativeDependabotBranch(branch, field(pr, "user")))
		) {
			fail("Invalid PR branch: use <type>/<kebab-case>, for example fix/redirect-loop-2.");
		}
		return {
			start: field(field(pr, "base"), "sha"),
			end: field(head, "sha"),
			needsBang: title[1] !== "!",
		};
	}
	if (event === "push" && field(payload, "ref") === "refs/heads/main") {
		return { start: field(payload, "before"), end: field(payload, "after"), needsBang: false };
	}
	fail("Contribution policy expects a pull_request or a push to main.");
}

async function readPayload(path: string) {
	try {
		const payload: unknown = await Bun.file(path).json();
		return payload;
	} catch {
		fail("Cannot read the GitHub event JSON. Check GITHUB_EVENT_PATH.");
	}
}

function git(args: string[], stdin?: string) {
	try {
		const result = Bun.spawnSync(["git", "--no-replace-objects", ...args], {
			env: gitEnv,
			stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
			stdout: "pipe",
			stderr: "ignore",
		});
		if (result.success) return result.stdout;
	} catch {
		fail("Cannot start Git. Make sure Git is available on PATH.");
	}
	fail(`Cannot read the Git commit range. ${checkoutHelp}`);
}

function commitIds(start: unknown, end: unknown) {
	if (!objectId(start) || !objectId(end)) {
		fail("Invalid commit range: both event SHAs must be full, nonzero object IDs.");
	}
	if (start === end) fail("Empty commit range: the event endpoints are identical.");
	if (git(["rev-parse", "--is-shallow-repository"]).toString() !== "false\n") fail(checkoutHelp);

	const endpoints = git(["cat-file", "--batch-check=%(objectname) %(objecttype)"], `${start}\n${end}\n`);
	if (endpoints.toString() !== `${start} commit\n${end} commit\n`) {
		fail(`Invalid commit range: each event SHA must identify a local commit. ${checkoutHelp}`);
	}
	const revisions = git(["rev-list", `${start}..${end}`, "--"])
		.toString()
		.trimEnd();
	if (!revisions) fail("Empty commit range: the event does not introduce any commits.");
	const ids = revisions.split("\n");
	if (!ids.every(objectId)) fail("Could not read full commit IDs from the local Git range.");
	return ids;
}

function* commitMessages(ids: string[]) {
	// Use length-framed raw objects so message bytes cannot split or truncate records.
	const objects = git(["cat-file", "--batch"], `${ids.join("\n")}\n`);
	let offset = 0;
	for (const id of ids) {
		const headerEnd = objects.indexOf(10, offset);
		const prefix = `${id} commit `;
		const header = objects.toString("ascii", offset, headerEnd);
		const size = Number(header.slice(prefix.length));
		const end = headerEnd + 1 + size;
		if (
			headerEnd < 0 ||
			!header.startsWith(prefix) ||
			!Number.isSafeInteger(size) ||
			size <= 0 ||
			objects[end] !== 10
		) {
			fail(`Cannot read a commit object in the event range. ${checkoutHelp}`);
		}
		const separator = objects.indexOf("\n\n", headerEnd + 1);
		if (separator < 0 || separator + 2 > end) fail(`Invalid commit object ${id}: no message boundary.`);
		yield { id, message: objects.toString("utf8", separator + 2, end) };
		offset = end + 1;
	}
}

function breakingFooter(details: string) {
	// Conventional footers begin after a blank line and may have multiline values.
	const start = /(?:^|\n)[\t ]*\r?\n(?=(?:BREAKING CHANGE|[\w-]+)(?:: | #))/u.exec(details);
	return start !== null && /(?:^|\n)BREAKING[ -]CHANGE: \S/u.test(details.slice(start.index));
}

const event = Bun.env.GITHUB_EVENT_NAME;
const path = Bun.env.GITHUB_EVENT_PATH;
if (!event || !path) {
	fail("Set GITHUB_EVENT_NAME and GITHUB_EVENT_PATH to the GitHub Actions event and payload file.");
}
const { start, end, needsBang } = eventRange(event, await readPayload(path));
let breakingCommit: string | undefined;
for (const { id, message } of commitMessages(commitIds(start, end))) {
	const newline = message.indexOf("\n");
	const header = subject(newline < 0 ? message : message.slice(0, newline).replace(/\r$/u, ""));
	const details = newline < 0 ? "" : message.slice(newline + 1);
	if (!header || message.includes("\0")) {
		console.error(`Invalid commit ${id}: ${subjectHelp}`);
		process.exitCode = 1;
	} else if (!/^[\t ]*\r?\n/u.test(details) && /\S/u.test(details)) {
		console.error(`Invalid commit ${id}: separate the summary and body or footer with a blank line.`);
		process.exitCode = 1;
	} else if (needsBang && !breakingCommit && (header[1] === "!" || breakingFooter(details))) {
		breakingCommit = id;
	}
}
if (breakingCommit) {
	fail(`PR title needs ! before the colon: commit ${breakingCommit} declares a breaking change.`);
}
