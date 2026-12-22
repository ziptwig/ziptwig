import catalog from "../../../../contract/cli.json";
import {
	commandFor,
	commands,
	type Definition,
	groups,
	type Input,
	namespaceFor,
	type Option,
	unknownNamespace,
	version,
} from "./arguments";
import type { Context } from "./context";
import { markdown, rst, xml } from "./descriptors";
import { color } from "./terminal";

const globalOptions = commandFor("tag:list").definition.options;
const json = (value: unknown) => JSON.stringify(value).replaceAll("/", "\\/");
const markup = (text: string, ansi: boolean) =>
	text.replace(/<(info|comment|error|question)>([\s\S]*?)<\/\w*>/g, (_, tag, content) =>
		color(content, tag === "comment" ? "33" : "32", ansi),
	);
function row(label: string, text: string, width: number, ansi: boolean) {
	return `  ${color(label, "32", ansi)}${" ".repeat(Math.max(0, width - label.length))}${text}`;
}
function optionRows(options: Record<string, Option>, ansi: boolean) {
	const rows: string[][] = [];
	for (const [key, option] of Object.entries(options)) {
		if (option.description.startsWith("Negate the")) continue;
		const alias = option.shortcut.replaceAll("|-", "|");
		const suffix = option.accept_value
			? `=${key.toUpperCase()}`
			: options[`no-${key}`]
				? `|--no-${key}`
				: "";
		const label = (alias ? `${alias}, ` : "    ") + option.name + suffix;
		const extra = option.is_multiple
			? " (multiple values allowed)"
			: option.accept_value && option.default != null
				? ` [default: ${JSON.stringify(option.default)}]`
				: "";
		rows.push([label, markup(option.description, ansi) + (extra ? color(extra, "33", ansi) : "")]);
	}
	// Symfony groups multi-character shortcuts after the single-character ones.
	const longAlias = ([label]: string[]) => /^-\w{2,},/.test(label);
	const rank = (row: string[]) => (row[0].startsWith("-v|") ? 2 : Number(longAlias(row)));
	return rows.sort((a, b) => rank(a) - rank(b));
}
function describe(command: Definition, ansi: boolean, raw: boolean) {
	const { options, arguments: args } = command.definition;
	const positional = Object.values(args).map((a) => [
		a.name,
		a.description +
			(a.default == null ? "" : color(` [default: ${JSON.stringify(a.default)}]`, "33", ansi)),
	]);
	const hasOptions = Object.keys(options).some((key) => !Object.hasOwn(globalOptions, key));
	const usage = [
		command.name,
		hasOptions ? "[options]" : "",
		hasOptions && positional.length ? "[--]" : "",
		...Object.values(args).map((a) => {
			const name = raw ? "\\" : `<${a.name}>`;
			return a.is_required ? name : `[${name}]`;
		}),
	]
		.filter(Boolean)
		.join(" ");
	const rows = optionRows(options, ansi);
	const width = Math.max(...[...rows, ...positional].map(([label]) => label.length)) + 2;
	const section = (name: string, lines: string[][]) => [
		"",
		color(`${name}:`, "33", ansi),
		...lines.map(([label, text]) => row(label, text, width, ansi)),
	];
	return [
		color("Description:", "33", ansi),
		`  ${command.description}`,
		"",
		color("Usage:", "33", ansi),
		`  ${usage}`,
		...(positional.length ? section("Arguments", positional) : []),
		...section("Options", rows),
		...(command.help === command.description
			? []
			: [
					"",
					color("Help:", "33", ansi),
					...markup(command.help, ansi)
						.split("\n")
						.map((s) => `  ${s}`),
				]),
	].join("\n");
}
function namespaceHelp(name: string, children: string[], format: string, ansi: boolean) {
	const definition: Definition = {
		name,
		description: "",
		usage: [name],
		help: "",
		definition: { arguments: [], options: globalOptions },
		hidden: false,
	};
	if (format === "json") return json(definition);
	if (format === "rst") return rst([definition]);
	if (format === "xml") return xml([definition]);
	if (format === "md") return markdown([definition]);
	const width = Math.max(...children.map((child) => child.length)) + 2;
	return [
		color("Usage:", "33", ansi),
		`  ${name}`,
		"",
		color("Options:", "33", ansi),
		...optionRows(globalOptions, ansi).map(([k, v]) => row(k, v, 22, ansi)),
		...(children.length ? ["", color("Available sub-commands:", "33", ansi)] : []),
		...children.map((child) => {
			const path = `${name}:${child}`;
			return row(child, groups.has(path) ? "" : commandFor(path).description, width, ansi);
		}),
	].join("\n");
}

export function discovery(input: Input, io: Pick<Context, "print">) {
	const { command, args, flag, value, ansi } = input;
	const title = ansi
		? `${catalog.application.name} ${color(catalog.application.version, "32", true)}`
		: version;
	if (flag("version")) return title;
	const format = value("format") ?? "txt";
	if (flag("help") || command.name === "help") {
		if (input.namespace)
			return namespaceHelp(
				input.namespace,
				[...(groups.get(input.namespace) ?? [])].sort(),
				format,
				ansi,
			);
		const group = args[0] && groups.get(args[0]);
		if (group && command.name === "help") return namespaceHelp(args[0], group, format, ansi);
		const target = flag("help") ? command : commandFor(args[0] ?? "help");
		if (format === "json") return json(target);
		if (format === "rst") return rst([target]);
		if (format === "xml") return xml([target]);
		if (format === "md") return markdown([target]);
		if (format !== "txt") throw new Error(`Unsupported format "${format}".`);
		return describe(target, ansi, flag("raw"));
	}
	if (command.name !== "list") return;
	const namespace = args[0];
	const resolved = namespace && namespaceFor(namespace);
	const selected = commands.filter((c) => !namespace || (resolved && c.name.startsWith(`${resolved}:`)));
	const header = () => [
		title,
		"",
		color("Usage:", "33", ansi),
		"  command [options] [arguments]",
		"",
		color("Options:", "33", ansi),
		...optionRows(globalOptions, ansi).map(([k, v]) => row(k, v, 22, ansi)),
		"",
	];
	if (!selected.length) {
		if (!input.namespace && format === "txt" && !flag("raw")) io.print(header().join("\n"));
		throw unknownNamespace(namespace);
	}
	const short = flag("short");
	if (format === "xml") return xml(selected, true, namespace, short);
	if (format === "md") return markdown(selected, true, resolved, short);
	if (format === "rst") return rst(selected, true, short);
	if (format !== "txt" && format !== "json") throw new Error(`Unsupported format "${format}".`);
	if (format === "json") {
		const items = short
			? selected.map(({ name, description, hidden }) => ({ name, description, usage: [], hidden }))
			: selected;
		return json(
			namespace
				? { application: catalog.application, commands: items, namespace }
				: { ...catalog, commands: items },
		);
	}
	const visible = selected.filter((c) => !c.hidden);
	const width = Math.max(...visible.map((c) => c.name.length));
	if (flag("raw")) return visible.map((c) => c.name.padEnd(width + 3) + c.description).join("\n");
	const lines = [
		...header(),
		color(
			namespace ? `Available commands for the "${namespace}" namespace:` : "Available commands:",
			"33",
			ansi,
		),
	];
	let group = "";
	for (const c of visible) {
		const next = c.name.includes(":") ? c.name.split(":")[0] : "";
		if (next !== group && !namespace) lines.push(` ${color(next, "33", ansi)}`);
		group = next;
		lines.push(row(c.name, c.description, width + 2, ansi));
	}
	return lines.join("\n");
}
