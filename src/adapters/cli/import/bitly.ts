import { iso } from "../../../domain/shared/dates";
import { CommandError, type Context } from "../console/context";
import {
	date,
	type ImportData,
	type Imported,
	object,
	remote,
	rows,
	SourceError,
	stringArray,
	text,
} from "./sources";

export async function bitly(ctx: Context): Promise<ImportData> {
	const codes = await ctx.confirm(
		"Do you want to import short-codes/slugs as they are? Otherwise, new unique short-codes will be generated for every imported URL.",
	);
	const token = await ctx.ask(
		"What is your Bit.ly's API access token? (you can generate one here https://bitly.is/accesstoken)",
	);
	const tags = await ctx.confirm("Do you want to import tags?");
	const domains = await ctx.confirm(
		"Do you want to import custom domains? (any domain other than bit.ly)",
		false,
	);
	const dates = await ctx.confirm(
		"Do you want to keep the original creation date? Otherwise, all imported URLs will have current date as its creation date",
	);
	const archived = await ctx.confirm("Do you want to ignore archived URLs?", false);
	const provided = await ctx.ask(
		'If you already run this command once and a warning was displayed, you might have been provided with a "continue token". If that\'s the case, paste it here. If this is the first time you run this command, ignore this',
	);
	if (!token) throw new CommandError("A Bit.ly API access token is required.", 255);
	const now = iso();
	const origin = "https://api-ssl.bitly.com";
	const headers = { Authorization: `Bearer ${token}` };
	async function* links(): AsyncGenerator<Imported> {
		let started = !provided;
		let start = "",
			before = "";
		if (provided) {
			try {
				[start, before = ""] = atob(provided).split("__");
			} catch {
				throw new SourceError("Invalid Bitly continue token.");
			}
		}
		let lastGroup = "",
			lastDate = "";
		async function load(path: string) {
			const url = URL.parse(
				path.startsWith("/") && !path.startsWith("/v4/") ? `/v4${path}` : path,
				origin,
			);
			if (url?.origin !== origin) throw new SourceError("Invalid Bitly pagination URL.");
			try {
				return await remote(url.href, headers);
			} catch (error) {
				if (!(error instanceof SourceError) || error.status === undefined) throw error;
				const resume =
					lastGroup &&
					btoa(lastDate ? `${lastGroup}__${Math.floor(Date.parse(lastDate) / 1000) - 1}` : lastGroup);
				throw new SourceError(error.message, error.status, resume || provided || undefined);
			}
		}
		for (const group of rows((await load("/groups")).groups)) {
			const id = text(group.guid);
			started ||= id === start;
			if (!started) continue;
			const params = new URLSearchParams({
				archived: archived ? "off" : "both",
				created_before: id === start ? before : "",
			});
			let next = `/groups/${encodeURIComponent(id)}/bitlinks?${params}`;
			while (next) {
				const page = await load(next);
				lastGroup = id;
				for (const item of rows(page.links)) {
					const longUrl = text(item.long_url);
					if (!longUrl || longUrl === "0") continue;
					const short = text(stringArray(item.custom_bitlinks)[0] ?? item.link);
					const url = URL.parse(short.includes("://") ? short : `https://${short}`);
					const created = date(item.created_at, now);
					if (item.created_at) lastDate = created;
					yield {
						longUrl,
						code: url?.pathname.replace(/^\/+/, "") ?? "",
						domain: domains && url && url.hostname !== "bit.ly" ? url.hostname : null,
						created: dates ? created : now,
						tags: tags ? stringArray(item.tags) : undefined,
						title: typeof item.title === "string" ? item.title : null,
					};
				}
				next = text(object(page.pagination ?? {}).next);
			}
		}
	}
	return { links: links(), generate: !codes };
}
