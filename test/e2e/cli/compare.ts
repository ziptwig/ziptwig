import { deepStrictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import catalog from "../../../contract/cli.json";
import { withReference } from "../../support/harness/reference";

// Only the installed path of the executable in help examples is host-dependent.
const normalize = (output: string) =>
	output
		.replaceAll("/etc/shlink/bin/cli", "bin/cli")
		.replaceAll("\\/etc\\/shlink\\/bin\\/cli", "bin\\/cli");

async function invoke(command: string[], input: string, env?: Record<string, string>) {
	const child = Bun.spawn(command, {
		env,
		stdin: input ? Buffer.from(input) : "ignore",
		stdout: "pipe",
		stderr: "pipe",
		timeout: 10_000,
	});
	const [status, out, err] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	if (child.signalCode) throw new Error(`CLI process stopped by ${child.signalCode}`);
	return { status, out: normalize(out), err: normalize(err) };
}

export async function compareConsole() {
	const directory = await mkdtemp(join(tmpdir(), "ziptwig-console-"));
	const env = {
		DEFAULT_DOMAIN: "go.test",
		DEFAULT_ORIGIN: "https://go.test",
		AUTO_RESOLVE_TITLES: "false",
		SQLITE_PATH: join(directory, "store.sqlite"),
	};
	try {
		await withReference(
			crypto.randomUUID(),
			["-e", "AUTO_RESOLVE_TITLES=false"],
			async (_, container) => {
				async function compare(args: string[], input = "") {
					// For EOF prompts, leave stdin closed rather than forwarding an empty Docker stream.
					const exec = input ? ["docker", "exec", "-i"] : ["docker", "exec"];
					const [reference, native] = await Promise.all([
						invoke([...exec, container, "bin/cli", ...args], input),
						invoke(["./dist/ziptwig", ...args], input, env),
					]);
					deepStrictEqual(native, reference, args.join(" "));
				}
				for (const { name } of catalog.commands) {
					await compare([name, "--help"]);
					await compare([name, "--nonexistent"]);
				}
				for (const format of ["txt", "json", "xml", "md", "rst"]) {
					await compare(["list", `--format=${format}`]);
					await compare(["list", "--short", `--format=${format}`]);
				}
				await compare(["tag"]);
				await compare(["tag:lst"]);
				await compare(["s:c", "--help", "--ansi"]);
				await compare(["_complete", "-s", "fish", "-i", "cli", "-i", "tag", "-c", "2"]);
				await compare(["env-var:read"], "invalid\nAPP_ENV\n");
				await compare(["short-url:create", "--custom-slug=guide", "-q"], "https://example.test/quiet\n");
				await compare(["short-url:resolve", "--silent"], "guide\n");
				await compare(["list", "-nq"]);
				await compare(["list", "-qn"]);
				for (const input of ["", "no\n"]) {
					await compare(["short-url:delete-expired"], input);
					await compare(["visit:orphan-delete"], input);
					await compare(["visit:locate", "--all", "--retry"], input);
				}
				await compare(
					["short-url:create", "--custom-slug=guide", "--tag=docs"],
					"https://example.test/guide\n",
				);
				await compare(["short-url:resolve", "guide"]);
				await compare(["short-url:edit", "guide", "--long-url=https://example.test/next"]);
				await compare(["short-url:resolve", "guide"]);
				await compare(["tag:rename", "docs", "guides"]);
				await compare(["tag:list"]);
				await compare(["short-url:delete", "guide", "-n"]);
				await compare(["short-url:resolve", "guide"]);
			},
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
