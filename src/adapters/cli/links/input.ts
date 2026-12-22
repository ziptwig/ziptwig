import { iso, parseLinkDate } from "../../../domain/shared/dates";
import { isUrl } from "../../../domain/shared/validation";
import { CommandError, type Context } from "../console/context";
import { block } from "../console/terminal";

export function integer(value: string, name: string) {
	const number = Number(value);
	if (
		!/^[\t\n\v\f\r ]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[\t\n\v\f\r ]*$/i.test(value) ||
		!Number.isSafeInteger(number)
	) {
		throw new CommandError(
			`The value "${value}" is not valid for the "${name}" option. Expected a value of type "int".`,
		);
	}
	return number;
}

export function linkData(ctx: Context) {
	const data: Record<string, unknown> = {};
	const title = ctx.value("title");
	if (title !== undefined) data.title = title;
	const maxVisits = ctx.value("max-visits");
	if (maxVisits !== undefined) data.maxVisits = integer(maxVisits, "max-visits");
	const tags = ctx.values("tag");
	if (tags.length) data.tags = tags;
	if (ctx.flag("crawlable")) data.crawlable = true;
	if (ctx.flag("no-crawlable")) data.crawlable = false;
	// Shlink 5.2.1 maps no-forward-query to noForwardQuery, which neither write model consumes.
	return data;
}

export function mappingError(model: string, path: string, message: string): never {
	throw new CommandError(
		`Could not map type \`Shlinkio\\Shlink\\Core\\ShortUrl\\Model\\${model}\`.\nAn error occurred at path ${path}: ${message}`,
	);
}

export function consoleDate(value: string | undefined, timeZone: string) {
	if (value === undefined) return null;
	const date = parseLinkDate(value, timeZone);
	const year = date.getUTCFullYear();
	if (!(year >= 0 && year <= 9999)) throw new CommandError(`Failed to parse time string (${value})`);
	return iso(date);
}

export function mapLinkData(ctx: Context, data: Record<string, unknown>, model: string) {
	if (data.longUrl !== undefined && data.longUrl !== null && !isUrl(data.longUrl))
		mappingError(model, "longUrl", "Provided value does not match a loose URI pattern");
	for (const [option, field] of [
		["valid-since", "validSince"],
		["valid-until", "validUntil"],
	] as const) {
		const value = ctx.value(option);
		if (value !== undefined) data[field] = consoleDate(value, ctx.env.TIMEZONE ?? "UTC");
	}
}

export function linkPath(code: string, domain: string) {
	return `/short-urls/${encodeURIComponent(code)}${domain === "" ? "" : `?${new URLSearchParams({ domain })}`}`;
}

export async function longUrlArgument(ctx: Context) {
	const supplied = ctx.args[0];
	if (supplied !== undefined) return supplied;
	if (!ctx.interactive) throw new CommandError('Not enough arguments (missing: "long-url").');
	while (true) {
		const answer = await ctx.ask("Which URL do you want to shorten?");
		ctx.print("");
		if (answer) return answer;
		ctx.print(block("ERROR", 'The "long-url" argument requires a value.'));
	}
}

export async function codeArgument(ctx: Context, prompt?: string) {
	let code: string | undefined = ctx.args[0];
	if (code === undefined && prompt && ctx.interactive) {
		code = (await ctx.ask(prompt)) || undefined;
		ctx.print("");
	}
	if (code === undefined) throw new CommandError('Not enough arguments (missing: "short-code").');
	return code;
}

export function success(ctx: Context, message: string) {
	ctx.print(block("OK", message));
}

export function failure(ctx: Context, message: string): never {
	ctx.print(block("ERROR", message));
	throw new CommandError("", 1);
}

export interface SerializedLink {
	shortUrl: string;
	longUrl: string;
}
