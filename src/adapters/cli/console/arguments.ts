import { Command, CommanderError } from "commander";
import { distance } from "fastest-levenshtein";
import catalog from "../../../../contract/cli.json";
import { decorated } from "./terminal";

export interface Option {
	name: string;
	shortcut: string;
	description: string;
	accept_value: boolean;
	is_multiple: boolean;
	default: unknown;
}
interface Argument {
	name: string;
	description: string;
	is_required: boolean;
	default: unknown;
}
export interface Definition {
	name: string;
	hidden: boolean;
	description: string;
	help: string;
	usage: string[];
	definition: { options: Record<string, Option>; arguments: Record<string, Argument> | never[] };
}
// TypeScript adds absent keys as optional undefined to the heterogeneous JSON
// union. The pinned catalog only contains concrete entries in each option map.
export const commands = catalog.commands as unknown as Definition[];
export const version = `${catalog.application.name} ${catalog.application.version}`;
// Symfony exposes namespace help in registration order, not list's alphabetical order.
export const groups = new Map<string, string[]>([
	["tag", ["list", "rename", "delete", "visits"]],
	[
		"short-url",
		[
			"import",
			"create",
			"edit",
			"resolve",
			"list",
			"visits",
			"delete",
			"visits-delete",
			"delete-expired",
			"manage-rules",
		],
	],
	["api-key", ["generate", "disable", "delete", "list", "initial", "rename"]],
	["domain", ["list", "redirects", "visits"]],
	["visit", ["locate", "download-db", "orphan", "orphan-delete", "non-orphan"]],
	["integration", ["matomo"]],
	["integration:matomo", ["send-visits"]],
]);

export function namespaceFor(name: string) {
	if (groups.has(name)) return name;
	const parts = name.split(":");
	const matches = [...groups.keys()].filter((candidate) => {
		const words = candidate.split(":");
		return words.length === parts.length && parts.every((part, i) => part && words[i].startsWith(part));
	});
	return matches.length === 1 ? matches[0] : undefined;
}

function suggestions(name: string, candidates: string[]) {
	const parts = name.split(":");
	const matches = candidates
		.filter((candidate) => {
			const words = candidate.split(":");
			return (
				parts.some(
					(part, i) =>
						part && words[i] && (words[i].includes(part) || distance(part, words[i]) <= part.length / 3),
				) ||
				candidate.includes(name) ||
				distance(name, candidate) <= name.length / 3
			);
		})
		.sort();
	return matches.length
		? `\n\nDid you mean ${matches.length === 1 ? "this" : "one of these"}?\n    ${matches.join("\n    ")}`
		: "";
}

export function unknownNamespace(name: string) {
	return new Error(
		`There are no commands defined in the "${name}" namespace.${suggestions(name, [...groups.keys()])}`,
	);
}

export class InputError extends Error {
	constructor(
		message: string,
		readonly usage: string,
	) {
		super(message);
	}
}

export function commandFor(name: string) {
	const exact = commands.find((c) => c.name === name);
	if (exact) return exact;
	const parts = name.split(":");
	const matches = commands.filter((c) => {
		const words = c.name.split(":");
		return (
			!c.hidden &&
			words.length === parts.length &&
			parts.every((part, i) => words[i].startsWith(part.toLowerCase()))
		);
	});
	if (matches.length === 1) return matches[0];
	if (matches.length) {
		const length = Math.max(...matches.map((c) => c.name.length));
		const width = Math.max(4, (Number(Bun.env.COLUMNS) || process.stdout.columns || 80) - 10);
		const options = matches.map((c) => {
			const entry = `${c.name.padEnd(length)} ${c.description}`;
			return entry.length > width ? `${entry.slice(0, width - 3)}...` : entry;
		});
		throw new Error(
			`Command "${name}" is ambiguous.\nDid you mean one of these?\n    ${options.join("\n    ")}`,
		);
	}
	const namespace = parts.slice(0, -1).join(":");
	if (namespace && !namespaceFor(namespace)) throw unknownNamespace(namespace);
	throw new Error(
		`Command "${name}" is not defined.${suggestions(
			name,
			commands.filter((c) => !c.hidden).map((c) => c.name),
		)}`,
	);
}
// Output and interactivity are configured before binding, even on parse errors.
export function verbosity(argv: string[]) {
	let level = Number(Bun.env.SHELL_VERBOSITY);
	if (![-2, -1, 1, 2, 3].includes(level)) level = 0;
	let quiet = false,
		verbose = false;
	for (const token of argv) {
		if (token === "--") break;
		if (token === "--silent") return -2;
		if (token === "--quiet" || token.startsWith("-q")) quiet = true;
		if (token === "--verbose" || token.startsWith("-v")) verbose = true;
	}
	return quiet ? -1 : verbose ? 1 : level;
}

export function parse(argv: string[]) {
	const delimiter = argv.indexOf("--");
	const leading = delimiter < 0 ? argv : argv.slice(0, delimiter);
	const ansi = decorated(argv);
	const level = verbosity(leading);
	const interactive = level >= 0 && !leading.some((v) => v === "--no-interaction" || v.startsWith("-n"));
	if (leading.includes("--version") || leading.includes("-V"))
		argv = leading.filter((token) => ["--version", "-V", "-q", "--quiet", "--silent"].includes(token));
	const index = argv.findIndex((v) => !v.startsWith("-"));
	let name = index < 0 ? "list" : argv[index];
	let last = index;
	while (groups.has(name) || name === "db" || name === "env-var") {
		const word = argv[last + 1];
		if (!word || word.startsWith("-")) break;
		const child = `${name}:${word}`;
		if (!groups.has(child) && !commands.some((c) => c.name === child))
			throw new Error(
				`There is no command "${word}" under "${name}".${suggestions(word, groups.get(name) ?? []).replaceAll("\n    ", `\n    ${name}:`)}`,
			);
		name = child;
		last++;
	}
	const namespace = namespaceFor(name) ?? (name === "db" || name === "env-var" ? name : undefined);
	const command = commandFor(namespace ? "list" : name);
	const abbreviatedGroup = namespace && namespace !== name;
	const help = !abbreviatedGroup && (leading.includes("--help") || leading.includes("-h"));
	const { options } = namespace
		? commandFor("tag:list").definition
		: help
			? commandFor("help").definition
			: command.definition;
	const usage = namespace ?? command.usage[0];
	const parser = new Command(command.name)
		.exitOverride()
		.helpOption(false)
		.configureOutput({ writeErr: () => {} });
	// ZipTwig-only import switch. Keep Shlink's pinned help and catalog unchanged.
	if (command.name === "short-url:import" && !help)
		parser.option("--extended", "Ask about Shlink redirects, keys and ownership.");
	const shortcuts = new Map<string, Option>();
	const values = new Map<string, string[]>();
	for (const opt of Object.values(options)) {
		const short = opt.shortcut.split("|")[0];
		if (short.length === 2) shortcuts.set(short, opt);
		const flags =
			(short.length === 2 ? `${short}, ` : "") + opt.name + (opt.accept_value ? " <value>" : "");
		parser.option(flags, opt.description);
		const key = opt.name.slice(2);
		// Symfony distinguishes absent switches from explicit negations, including --no-no-forward-query.
		parser.on(`option:${key}`, (value?: string) => {
			if (opt.default === null)
				values.delete(key.startsWith("no-") && !options[`no-${key}`] ? key.slice(3) : `no-${key}`);
			if (value === undefined) values.set(key, []);
			else if (opt.is_multiple && values.has(key)) values.get(key)?.push(value);
			else values.set(key, [value]);
		});
	}
	const tokens = argv.filter((_, i) => i < index || i > last);
	// Symfony binds help separately and ignores the target's operands.
	if (help && !namespace) {
		const format =
			index < 0 ? undefined : leading.findIndex((v) => v === "--format" || v.startsWith("--format="));
		tokens.splice(
			0,
			tokens.length,
			"--help",
			...leading.filter((v) => ["--quiet", "-q", "--silent", "--raw"].includes(v)),
		);
		if (format !== undefined && format >= 0) {
			tokens.push(leading[format]);
			if (leading[format] === "--format" && leading[format + 1] !== undefined)
				tokens.push(leading[format + 1]);
		}
	}
	// Symfony's help command tolerates binding errors and uses whatever it
	// successfully parsed before the first invalid token.
	if (command.name === "help" && !help) {
		for (let i = 0; i < tokens.length && tokens[i] !== "--"; i++) {
			const token = tokens[i];
			if (!token.startsWith("-")) continue;
			const key = token.split("=", 1)[0];
			const opt = key.startsWith("--") ? options[key.slice(2)] : shortcuts.get(key);
			if (
				!opt ||
				(opt.accept_value && token === key && (!tokens[i + 1] || tokens[i + 1].startsWith("-")))
			) {
				tokens.length = i;
				break;
			}
			if (opt.accept_value && token === key) i++;
		}
	}
	// Commander accepts an option-like token as a detached value. Symfony requires
	// an attached value for these, even when the value is a negative number.
	for (let i = 0; i < tokens.length && tokens[i] !== "--"; i++) {
		const token = tokens[i];
		const key = token.split("=", 1)[0];
		const opt = key.startsWith("--") ? options[key.slice(2)] : shortcuts.get(key);
		if (!opt) continue;
		if (token !== key) {
			if (!opt.accept_value)
				throw new InputError(`The "${opt.name}" option does not accept a value.`, usage);
		} else if (opt.accept_value) {
			if (tokens[i + 1] === undefined || tokens[i + 1].startsWith("-"))
				throw new InputError(`The "${opt.name}" option requires a value.`, usage);
			i++;
		}
	}
	try {
		parser.allowExcessArguments().parse(tokens, { from: "user" });
	} catch (error) {
		if (!(error instanceof CommanderError)) throw error;
		const option = error.message.match(/unknown option '([^'=]+)/)?.[1];
		if (option) throw new InputError(`The "${option}" option does not exist.`, namespace ? "" : usage);
		throw new InputError(error.message, usage);
	}
	if (parser.opts().extended) values.set("extended", []);
	if (abbreviatedGroup) values.delete("help");
	if (level === -2) values.set("silent", []);
	if (level > 0) values.set("verbose", []);
	const args = parser.args;
	const positional = Object.values(command.definition.arguments);
	if (command.name === "help") args.splice(1);
	if (namespace && args.length)
		throw new InputError(`There is no command "${args[0]}" under "${namespace}".`, "");
	if (args.length > positional.length)
		throw new InputError(
			positional.length
				? `Too many arguments to "${name}" command, expected arguments "${positional.map((a) => a.name).join('" "')}".`
				: `No arguments expected for "${name}" command, got "${args[0]}".`,
			usage,
		);
	if (namespace) args.push(namespace);
	const missing = positional.slice(args.length).filter((a) => a.is_required);
	if (missing.length && !help && (!interactive || name === "tag:rename" || name === "api-key:initial"))
		throw new InputError(
			`Not enough arguments (missing: "${missing.map((a) => a.name).join(", ")}").`,
			usage,
		);
	return {
		command,
		ansi,
		namespace,
		args,
		flag: (key: string) => values.has(key),
		value: (key: string) => values.get(key)?.at(-1),
		values: (key: string) => values.get(key) ?? [],
		interactive,
		quiet: level < 0,
	};
}
export type Input = ReturnType<typeof parse>;
