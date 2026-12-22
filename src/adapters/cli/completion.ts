import { appendFileSync, lstatSync, mkdirSync } from "node:fs";
import { watch } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import catalog from "../../../contract/cli.json";
import bash from "./completion/completion.bash" with { type: "text" };
import fish from "./completion/completion.fish" with { type: "text" };
import zsh from "./completion/completion.zsh" with { type: "text" };
import { commandFor, commands, groups, type Input } from "./console/arguments";
import type { Context } from "./console/context";

const shells = new Map(Object.entries({ bash, fish, zsh }));
function debugFile() {
	const uid = process.getuid?.();
	const directory = join(tmpdir(), `ziptwig-completion-${uid ?? "user"}`);
	mkdirSync(directory, { recursive: true, mode: 0o700 });
	const info = lstatSync(directory);
	if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077) !== 0)))
		throw new Error("Unsafe completion log directory.");
	return join(directory, "sf_ziptwig.log");
}

// Keep command operands (including API keys and private destinations) out of logs.
async function followDebug(io: Pick<Context, "print">) {
	const path = debugFile();
	appendFileSync(path, "", { mode: 0o600 });
	let offset = 0;
	async function flush(initial = false) {
		const file = Bun.file(path);
		const end = file.size;
		if (end === offset) return;
		const chunk = await file.slice(end < offset ? 0 : offset, end).text();
		offset = end;
		const text = chunk.trimEnd();
		if (text) io.print(initial ? text.split("\n").slice(-10).join("\n") : text);
	}
	const changes = watch(path);
	await flush(true);
	for await (const _ of changes) await flush();
	return 0;
}

function suggestions(input: Input, shell: string, current: number) {
	const words = input.values("input");
	const word = words[current] ?? "";
	const describe = (name: string, description?: string) =>
		shell !== "bash" && description
			? `${name}\t${description.replace(/<\/?(?:info|comment|error|question)?>/g, "")}`
			: name;
	const before = words.slice(1, current).filter((token) => !token.startsWith("-"));
	let path = before.shift();
	while (path && groups.has(path) && before.length) path += `:${before.shift()}`;
	const cmd = commands.find((c) => c.name === path);
	const options = Object.values((cmd ?? commandFor("tag:list")).definition.options);
	const option =
		word.startsWith("--") && word.includes("=") ? word.split("=", 1)[0] : words[current - 1];
	const value = options.find((o) => o.accept_value && (o.name === option || o.shortcut === option));
	const choices = (text: string) => text.match(/\[possible values: ([^\]]+)\]/)?.[1].split(", ") ?? [];
	if (value) {
		if (value.name === "--format" && (path === "list" || path === "help"))
			return ["txt", "xml", "json", "md", "rst"];
		return choices(value.description);
	}
	if (word.startsWith("-"))
		return options.map((o) =>
			describe(
				o.name,
				o.description.startsWith("Negate the")
					? options.find((v) => `--no-${v.name.slice(2)}` === o.name)?.description
					: o.description,
			),
		);
	if (!path) {
		if (word && !groups.has(word)) {
			try {
				return [commandFor(word).name];
			} catch {
				/* An incomplete command needs the full list. */
			}
		}
		// Symfony completes in registration order, with already-resolved matches first.
		const names = ["help", "list", "completion"];
		if (word && !word.includes(":"))
			names.push(...commands.filter((c) => !c.hidden && c.name.includes(word)).map((c) => c.name));
		for (const group of ["short-url", "visit", "api-key", "tag", "domain"]) {
			for (const child of groups.get(group) ?? [])
				if (child !== "manage-rules") names.push(`${group}:${child}`);
		}
		names.push("short-url:manage-rules", "integration:matomo:send-visits");
		return [...new Set(names)].map((name) => describe(name, commandFor(name).description));
	}
	const children = groups.get(path);
	if (children)
		return [...children]
			.sort()
			.map((child) => describe(child, commands.find((c) => c.name === `${path}:${child}`)?.description));
	if (!cmd || before.length) return [];
	if (path === "completion") return [...shells.keys()];
	if (path === "list") return catalog.namespaces.map((n) => n.id);
	if (path === "help") return commands.filter((c) => !c.hidden).map((c) => c.name);
	return choices(Object.values(cmd.definition.arguments)[0]?.description ?? "");
}

export function complete(input: Input, io: Pick<Context, "print" | "error">) {
	if (input.command.name === "completion") {
		if (input.flag("debug")) return followDebug(io);
		const shell = input.args[0] ?? Bun.env.SHELL?.split("/").pop() ?? "";
		const template = shells.get(shell);
		if (!template) {
			if (!input.quiet)
				io.error(
					shell
						? `Detected shell "${shell}", which is not supported by Symfony shell completion (supported shells: "bash", "fish", "zsh").`
						: 'Shell not detected, Symfony shell completion only supports "bash", "fish", "zsh").',
				);
			return 2;
		}
		if (!input.quiet)
			process.stdout.write(
				template.replaceAll("{{ COMMAND_NAME }}", "ziptwig").replaceAll("{{ VERSION }}", "2"),
			);
		return 0;
	}
	const shell = input.value("shell") ?? "";
	const current = input.value("current") ?? "";
	if (!shells.has(shell) || !/^\d+$/.test(current) || !Number(current)) return 2;
	const results = suggestions(input, shell, Number(current));
	if (/^(1|true|yes|on)$/i.test(Bun.env.SYMFONY_COMPLETION_DEBUG ?? ""))
		appendFileSync(
			debugFile(),
			`Suggestions:\n  ${results.join(" ") || "No suggestions were provided"}\n`,
			{ mode: 0o600 },
		);
	if (!input.quiet) process.stdout.write(results.join("\n") + (shell === "fish" ? "" : "\n"));
	return 0;
}
