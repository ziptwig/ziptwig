import Builder from "fast-xml-builder";
import catalog from "../../../../contract/cli.json";
import { commandFor, type Definition, groups, version } from "./arguments";

const plain = (text: string) => text.replace(/<\/?(?:info|comment|error|question)?>/g, "");

const defaults = (v: unknown) => (v == null || Array.isArray(v) ? "" : { default: v });
function xmlCommand(c: Definition, short = false) {
	const args = Object.values(c.definition.arguments);
	return {
		"@_id": c.name,
		"@_name": c.name,
		"@_hidden": Number(c.hidden),
		usages: short ? "" : { usage: c.usage },
		description: c.description,
		...(short
			? {}
			: {
					help: c.help.replaceAll("\n", "\n "),
					arguments: args.length
						? {
								argument: args.map((a) => ({
									"@_name": a.name,
									"@_is_required": Number(a.is_required),
									"@_is_array": 0,
									description: a.description,
									defaults: defaults(a.default),
								})),
							}
						: "",
					options: {
						option: Object.values(c.definition.options).map((o) => ({
							"@_name": o.name,
							"@_shortcut": o.shortcut.split("|")[0],
							...(o.shortcut.includes("|") ? { "@_shortcuts": o.shortcut } : {}),
							"@_accept_value": Number(o.accept_value),
							"@_is_value_required": Number(o.accept_value),
							"@_is_multiple": Number(o.is_multiple),
							"@_is_deprecated": 0,
							"@_is_hidden": 0,
							description: o.description,
							...(o.accept_value ? { defaults: defaults(o.default) } : {}),
						})),
					},
				}),
	};
}
export function xml(commands: Definition[], list = false, namespace?: string, short = false) {
	const tree = list
		? {
				symfony: {
					"@_name": catalog.application.name,
					"@_version": catalog.application.version,
					commands: {
						...(namespace ? { "@_namespace": namespace } : {}),
						command: commands.map((c) => xmlCommand(c, short)),
					},
					...(!namespace
						? {
								namespaces: {
									namespace: catalog.namespaces.map((n) => ({ "@_id": n.id, command: n.commands })),
								},
							}
						: {}),
				},
			}
		: { command: xmlCommand(commands[0]) };
	const body = new Builder({ ignoreAttributes: false, format: true, suppressEmptyNode: true }).build(
		tree,
	);
	const content = body
		.trimEnd()
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replace(/<(description|help)\/>/g, "<$1></$1>");
	return `<?xml version="1.0" encoding="UTF-8"?>\n${content}`;
}
const yes = (v: boolean) => (v ? "yes" : "no");
const literal = (v: unknown) =>
	v === null ? "NULL" : Array.isArray(v) ? "array ()" : typeof v === "string" ? `'${v}'` : String(v);
const code = (text: string) => `\`${text}\``;
function markdownCommand(c: Definition, short: boolean) {
	const { options, arguments: args } = c.definition;
	const sections = [`${code(c.name)}\n${"-".repeat(c.name.length + 2)}`];
	if (c.description) sections.push(c.description);
	sections.push("### Usage");
	if (short) return `${sections.join("\n\n")}\n\n`;
	const usages = c.usage.map((u) => `* ${code(u)}`).join("\n");
	sections.push(c.help ? `${usages}\n\n${plain(c.help)}` : `${usages}\n`);
	if (Object.keys(args).length) sections.push("### Arguments");
	for (const a of Object.values(args))
		sections.push(
			`#### ${code(a.name)}`,
			a.description,
			`* Is required: ${yes(a.is_required)}\n* Is array: no\n* Default: ${code(literal(a.default))}`,
		);
	sections.push("### Options");
	for (const [name, o] of Object.entries(options)) {
		if (o.description.startsWith("Negate the")) continue;
		const negate = options[`no-${name}`];
		sections.push(
			`#### ${code([o.name, negate?.name, o.shortcut].filter(Boolean).join("|"))}`,
			o.description.replace(/<\/?(?:info|comment|error|question)?>/g, ""),
			`* Accept value: ${yes(o.accept_value)}\n* Is value required: ${yes(o.accept_value)}\n* Is multiple: ${yes(o.is_multiple)}\n* Is negatable: ${yes(!!negate)}\n* Is deprecated: no\n* Is hidden: no\n* Default: ${code(literal(o.default))}`,
		);
	}
	return sections.join("\n\n");
}
export function markdown(commands: Definition[], list = false, namespace?: string, short = false) {
	const sections: string[] = [];
	if (list) {
		sections.push(`${version}\n${"=".repeat(version.length)}`);
		for (const group of catalog.namespaces) {
			if (namespace && group.id !== namespace) continue;
			if (group.id !== "_global") sections.push(`**${group.id}:**`);
			sections.push(
				group.commands
					.filter((name) => commands.some((c) => c.name === name && !c.hidden))
					.map((name) => `* [${code(name)}](#${name.replaceAll(":", "")})`)
					.join("\n"),
			);
		}
	}
	return [
		...sections,
		...commands.filter((c) => !list || !c.hidden).map((c) => markdownCommand(c, short)),
	].join("\n\n");
}

const heading = (text: string, mark: string) => `${text}\n${mark.repeat(text.length)}`;
function rstCommand(c: Definition, short: boolean) {
	const pieces = [short ? `\`\`${c.name}\`\`\n${".".repeat(c.name.length)}` : heading(c.name, ".")];
	if (c.description) pieces.push(c.description);
	pieces.push(heading("Usage", short ? '"' : "^"));
	if (short) return `${pieces.join("\n\n")}\n\n`;
	pieces.push(`- \`\`${c.usage.at(-1)}\`\``);
	if (c.help) pieces.push(plain(c.help));
	const args = Object.keys(c.definition.arguments);
	const globals = commandFor("tag:list").definition.options;
	const options = c.definition.options;
	const local = Object.entries(options).filter(
		([key, o]) => !Object.hasOwn(globals, key) && !o.description.startsWith("Negate the"),
	);
	if (args.length) pieces.push(heading("Arguments", "^"), ...args);
	if (local.length) pieces.push(heading("Options", "^"));
	for (const [key, o] of local) {
		const negate = options[`no-${key}`];
		const name = [o.name, negate?.name, o.shortcut].filter(Boolean).join("|").replaceAll("--", "\\-\\-");
		pieces.push(
			heading(name, '"'),
			plain(o.description),
			[
				`- **Accept value**: ${yes(o.accept_value)}`,
				`- **Is value required**: ${yes(o.accept_value)}`,
				`- **Is multiple**: ${yes(o.is_multiple)}`,
				`- **Is negatable**: ${yes(!!negate)}`,
				"- **Is deprecated**: no",
				"- **Is hidden**: no",
				`- **Default**: \`\`${literal(o.default)}\`\``,
			].join("\n"),
		);
	}
	return pieces.join("\n\n") + (local.length || !args.length ? "\n\n" : "");
}

export function rst(commands: Definition[], list = false, short = false) {
	if (!list) return rstCommand(commands[0], short);
	const toc = [heading(version, "="), heading("Table of Contents", "-"), ""];
	const body = [heading("Commands", "-")];
	const visible = new Set(commands.filter((c) => !c.hidden).map((c) => c.name));
	for (const { id } of catalog.namespaces) {
		const global = id === "_global";
		const names = (
			global
				? ["help", "list"]
				: id === "integration"
					? ["integration:matomo:send-visits"]
					: (groups.get(id) ?? []).map((child) => `${id}:${child}`)
		).filter((name) => visible.has(name));
		if (!names.length) continue;
		const title = heading(global ? "Global" : id, "~");
		if (!global) toc.push(title, "");
		toc.push(names.map((n) => `- ${code(n)}_`).join("\n"));
		body.push(title, ...names.map((n) => rstCommand(commandFor(n), short)));
	}
	return [...toc, ...body, ""].join("\n\n");
}
