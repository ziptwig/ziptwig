import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { parse } from "csv-parse";
import { iso, parseLinkDate } from "../../../domain/shared/dates";
import { isRecord } from "../../../domain/shared/validation";
import { trim } from "../../http/links/input";
import { CommandError, type Context } from "../console/context";
import { block } from "../console/terminal";
export type Row = Record<string, unknown>;
export interface Imported {
	longUrl: string;
	code: string;
	domain?: string | null;
	title?: string | null;
	tags?: string[];
	validUntil?: string | null;
	validSince?: string | null;
	maxVisits?: number | null;
	crawlable?: boolean;
	forwardQuery?: boolean;
	created?: string;
	visits?: AsyncIterable<Row>;
	rules?: unknown;
}
export interface ImportData {
	links: AsyncIterable<Imported>;
	orphans?: AsyncIterable<Row>;
	generate?: boolean;
	finish?: () => Promise<void>;
}

export class SourceError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		readonly continueToken?: string,
	) {
		super(message);
	}
}

export function text(value: unknown, fallback = "") {
	return typeof value === "string" ? value : fallback;
}
export function stringArray(value: unknown) {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
export function date(value: unknown, fallback: string, timeZone = "UTC") {
	if (typeof value !== "string" || !value) return fallback;
	const parsed = parseLinkDate(value, timeZone);
	return Number.isFinite(parsed.getTime()) ? iso(parsed) : fallback;
}

export async function choose<V extends string>(
	ctx: Context,
	question: string,
	choices: readonly (readonly [V, string])[],
	defaultValue: V,
) {
	const fallback = choices.find(([key]) => key === defaultValue)?.[1];
	for (;;) {
		const answer = await ctx.ask(question, fallback, {
			choices: choices.map(([, label]) => label),
			keys: choices.map(([key]) => key),
		});
		const choice = choices.find(([key, label]) => key === answer || label === answer);
		if (choice) return choice[0];
		ctx.print(`\n${block("ERROR", `Value "${answer}" is invalid`)}`);
	}
}

export function rows(data: unknown) {
	if (!Array.isArray(data) || !data.every(isRecord)) throw new SourceError("Invalid import response.");
	return data;
}
export function object(data: unknown) {
	if (!isRecord(data)) throw new SourceError("Invalid import response.");
	return data;
}
export async function remote(url: string, headers: Record<string, string>) {
	const parsed = URL.parse(url);
	if (!parsed) throw new SourceError("Invalid import source URL.");
	if (
		parsed.protocol !== "https:" &&
		!(parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname))
	)
		throw new SourceError("Use HTTPS for remote imports.");
	const response = await fetch(parsed, {
		headers,
		redirect: "error",
		signal: AbortSignal.timeout(30000),
	}).catch(() => {
		throw new SourceError("Could not reach import source.");
	});
	if (!response.ok)
		throw new SourceError(`Import source returned HTTP ${response.status}`, response.status);
	const payload: unknown = await response.json().catch(() => {
		throw new SourceError("Invalid import response.");
	});
	return object(payload);
}
export async function csv(ctx: Context): Promise<ImportData> {
	let file: string;
	for (;;) {
		file = await ctx.ask("What's the path for the CSV file you want to import");
		if (!ctx.interactive) break;
		if (
			file &&
			(await stat(file).then(
				(info) => info.isFile(),
				() => false,
			))
		)
			break;
		const message = file
			? `The file "${file}" does not seem to exist. Try another one.`
			: "The path of the file is required.";
		ctx.print(`\n${block("ERROR", message)}`);
	}
	const delimiter = await choose(
		ctx,
		"What's the delimiter used to separate values?",
		[
			[",", "Comma"],
			[";", "Semicolon"],
		],
		",",
	);
	const created = iso();
	async function* links(): AsyncGenerator<Imported> {
		if (!file) throw new CommandError("Path must not be empty", 255);
		const input = createReadStream(file);
		let hasHeader = false;
		const records = parse({
			bom: true,
			skip_empty_lines: true,
			delimiter,
			relax_column_count: true,
			relax_quotes: true,
			columns: (cols: string[]) => {
				hasHeader = true;
				if (new Set(cols).size !== cols.length)
					throw new Error("The header record contains duplicate column names.");
				return cols.map((c) => c.toLowerCase().replaceAll(" ", ""));
			},
		});
		input.on("error", (error) => records.destroy(error)).pipe(records);
		records.on("close", () => input.destroy());
		for await (const row of records) {
			const origin = text(row.shorturl);
			const parsed = URL.parse(origin.startsWith("//") ? `https:${origin}` : origin);
			const path = (parsed?.pathname ?? origin.split(/[?#]/, 1)[0]).slice(1);
			if (typeof row.longurl !== "string") throw new Error('The CSV row has no "Long URL" value.');
			const tags = trim(text(row.tags));
			yield {
				longUrl: row.longurl,
				code: text(row.shortcode, path),
				domain: row.domain === undefined ? parsed?.hostname : nonEmpty(row.domain),
				title: nonEmpty(row.title),
				tags: tags.split(tags.includes(",") ? "," : "|").filter((tag) => tag && tag !== "0"),
				created,
			};
		}
		if (!hasHeader) throw new Error("The header record does not exist or is empty at offset: `0`");
	}
	return { links: links() };
}

function nonEmpty(value: unknown) {
	const str = trim(text(value));
	return str && str !== "0" ? str : null;
}

export async function kutt(ctx: Context): Promise<ImportData> {
	const base = (await ctx.ask("What is your Kutt.it instance base URL?")).replace(/\/+$/, "");
	const key = await ctx.ask("What is your Kutt.it instance API key?");
	const all = await ctx.confirm("Do you want to import URLs created anonymously?", false);
	const now = iso();
	const timeZone = ctx.env.TIMEZONE || "UTC";
	async function* links(): AsyncGenerator<Imported> {
		for (let skip = 0; ; skip += 50) {
			const page = await remote(`${base}/api/v2/links?limit=50&skip=${skip}&all=${all}`, {
				"X-Api-Key": key,
				Accept: "application/json",
			});
			for (const row of rows(page.data))
				yield {
					longUrl: text(row.target),
					code: text(row.address),
					domain: text(row.domain) || null,
					title: typeof row.description === "string" ? row.description : null,
					created: date(row.created_at, now, timeZone),
					validUntil: date(row.expire_in, "", timeZone) || null,
				};
			if (!(Number(page.total) > skip + 50)) break;
		}
	}
	return { links: links() };
}

export async function yourls(ctx: Context): Promise<ImportData> {
	const visits = await ctx.confirm("Do you want to import each short URL's visits too?");
	const base = (await ctx.ask("What is your YOURLS instance base URL?")).replace(/\/+$/, "");
	const username = await ctx.ask("What is your YOURLS instance username?");
	const password = await ctx.ask("What is your YOURLS instance password?");
	const domain = await ctx.ask(
		"To what domain do you want the URLs to be linked? (leave empty to link them to default domain)",
	);
	const now = iso();
	const timeZone = ctx.env.TIMEZONE || "UTC";
	async function fetchRows(action: string, shortCode = "") {
		const query = new URLSearchParams({ format: "json", action, shortCode, username, password });
		const result = (await remote(`${base}/yourls-api.php?${query}`, {})).result ?? [];
		return rows(Array.isArray(result) ? result : Object.values(object(result)));
	}
	async function* details(code: string) {
		for (const v of await fetchRows("shlink-link-visits", code))
			yield {
				referer: v.referrer === "direct" ? "" : text(v.referrer),
				userAgent: text(v.user_agent),
				date: date(v.click_time, now, timeZone),
				visitLocation: { countryCode: text(v.country_code) },
			};
	}
	async function* links(): AsyncGenerator<Imported> {
		for (const row of await fetchRows("shlink-list")) {
			const code = text(row.keyword);
			yield {
				longUrl: text(row.url),
				domain: domain || null,
				code,
				title: typeof row.title === "string" ? row.title : null,
				created: date(row.timestamp, now, timeZone),
				visits: visits ? details(code) : undefined,
			};
		}
	}
	return { links: links() };
}
