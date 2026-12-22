import { createInterface } from "node:readline";
import Table from "cli-table3";
import type { Input } from "./arguments";
import type { QuestionOptions, TableOptions } from "./context";

export function decorated(argv: string[]) {
	const delimiter = argv.indexOf("--");
	const options = delimiter < 0 ? argv : argv.slice(0, delimiter);
	return (
		options.includes("--ansi") ||
		(!options.includes("--no-ansi") && !!process.stdout.isTTY && !Bun.env.NO_COLOR)
	);
}

export function color(text: string, code: string, enabled: boolean) {
	return enabled ? `\x1b[${code}m${text}\x1b[${code.includes(";") ? "39;49" : "39"}m` : text;
}

const columns = () => Number(Bun.env.COLUMNS) || process.stdout.columns || 80;

export function exception(message: string, usage: string | undefined, ansi: boolean, trace?: string) {
	const width = Math.max(1, columns() - 5);
	const lines = message
		.trim()
		.split(/\r?\n/)
		.flatMap((line) => {
			if (Bun.stringWidth(line) <= width) return [line];
			return Bun.wrapAnsi(line, width, { hard: true })
				.split("\n")
				.map((part) => part.padEnd(width));
		});
	const size = Math.max(...lines.map((line) => Bun.stringWidth(line)));
	const rows = ["", ...lines, ""].map((line) =>
		color(`  ${line}${" ".repeat(size - Bun.stringWidth(line))}  `, "37;41", ansi),
	);
	const detail = trace ? `Exception trace:\n${trace}\n\n` : "";
	return `\n${rows.join("\n")}\n\n${detail}${usage ? `${color(usage, "32", ansi)}\n\n` : ""}`;
}

const styles = { OK: "30;42", ERROR: "37;41", WARNING: "30;43", INFO: "32" };

export function block(level: keyof typeof styles, text: string) {
	const ansi = decorated(Bun.argv.slice(2));
	const prefix = ` [${level}] `;
	const width = Math.min(columns(), 120);
	const lines = Bun.wrapAnsi(text, Math.max(1, width - prefix.length)).split("\n");
	if (ansi) {
		lines.unshift("");
		lines.push("");
	}
	return `\n${lines
		.map((line, index) => {
			const content = (index === Number(ansi) ? prefix : " ".repeat(prefix.length)) + line;
			const pad = Math.max(0, width - Bun.stringWidth(content));
			const fill = ansi && pad ? `\x1b[${pad}X\x1b[${pad}C` : " ".repeat(pad);
			return color(content + fill, styles[level], ansi);
		})
		.join("\n")}\n`;
}

function caption(border: string, text: string) {
	const start = Math.floor((border.length - text.length - 2) / 2);
	return `${border.slice(0, start)} ${text} ${border.slice(start + text.length + 2)}`;
}

function table(headers: string[], rows: unknown[][], ansi: boolean, options: TableOptions = {}) {
	const plain = options.style === "default";
	const junction = plain ? " " : "+";
	const edge = plain ? " " : "|";
	const layout = new Table({
		head: headers,
		style: { head: [], border: [], compact: !options.separators },
		chars: {
			top: "-",
			"top-mid": junction,
			"top-left": junction,
			"top-right": junction,
			bottom: "-",
			"bottom-mid": junction,
			"bottom-left": junction,
			"bottom-right": junction,
			left: edge,
			right: edge,
			middle: edge,
			mid: "-",
			"left-mid": junction,
			"right-mid": junction,
			"mid-mid": junction,
		},
	});
	for (const row of rows) layout.push(row.map((cell) => String(cell ?? "")));
	const rendered = layout.toString();
	if (!options.title && !options.footer && !ansi) return rendered;
	const lines = rendered.split("\n");
	if (ansi && lines[1]) {
		let offset = 0;
		lines[1] = lines[0].replace(/-+|./g, (cell) => {
			const start = offset;
			offset += cell.length;
			return color(lines[1].slice(start, offset), "32", cell.startsWith("-"));
		});
	}
	const label = (border: string, text: string) => {
		const result = caption(border, text);
		return ansi ? result.replace(` ${text} `, `\x1b[1m ${text} \x1b[22m`) : result;
	};
	if (options.title) lines[0] = label(lines[0], options.title);
	if (options.footer) lines[lines.length - 1] = label(lines[lines.length - 1], options.footer);
	return lines.join("\n");
}
export function terminal(input: Input) {
	const ansi = input.ansi;
	let afterPrompt = false;
	let defaultAtEof = false;
	let answeredConfirmation = false;
	// A submitted answer terminates the prompt. EOF only needs spacing if another block follows.
	function separateDefault() {
		if (defaultAtEof) process.stdout.write("\n");
		defaultAtEof = false;
		answeredConfirmation = false;
	}
	let afterBlock = false;
	const print = (s: string) => {
		separateDefault();
		afterPrompt = false;
		afterBlock = s.endsWith("\n") && (s.startsWith("\n") || s.startsWith(" ["));
		if (!input.quiet) console.log(s);
	};
	const error = (s: string) => {
		if (!input.flag("silent")) console.error(s);
	};
	let lines: AsyncIterator<string> | undefined;
	async function ask(question: string, fallback = "", options: QuestionOptions = {}) {
		if (!input.interactive) return fallback;
		separateDefault();
		const { choices = [], keys, first = 0, retry } = options;
		const width = keys
			? Math.max(...keys.map((key) => key.length))
			: String(first + choices.length - 1).length;
		const menu = choices
			.map(
				(name, i) =>
					`  [${color((keys?.[i] ?? String(first + i)).padEnd(width), "33", ansi)}] ${name}\n`,
			)
			.join("");
		const hint = fallback ? ` [${color(fallback, "33", ansi)}]` : "";
		const label = question.endsWith(" (yes/no)")
			? color(question.slice(0, -9), "33", ansi) + color(" (yes/no)", "32", ansi)
			: color(question, "32", ansi);
		if (!input.quiet)
			process.stdout.write(`${retry || afterBlock ? "" : "\n"} ${label}${hint}:\n${menu} > `);
		afterBlock = false;
		afterPrompt = true;
		lines ??= createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })[
			Symbol.asyncIterator
		]();
		const line = await lines.next();
		if (line.done) {
			if (fallback && !retry) {
				defaultAtEof = true;
				return fallback;
			}
			throw new Error("Aborted.");
		}
		return line.value.trim() || fallback;
	}
	async function confirm(question: string, fallback = true) {
		const answer = await ask(`${question} (yes/no)`, fallback ? "yes" : "no");
		answeredConfirmation = input.interactive && !defaultAtEof;
		return /^y/i.test(answer);
	}
	return {
		print,
		error,
		ask,
		confirm,
		finish() {
			if (answeredConfirmation) process.stdout.write("\n");
		},
		table(headers: string[], rows: unknown[][], options?: TableOptions) {
			if (input.quiet) return;
			const rendered = table(headers, rows, ansi, options);
			print(options?.style === "default" ? (afterPrompt ? `\n${rendered}` : `${rendered}\n`) : rendered);
		},
	};
}
