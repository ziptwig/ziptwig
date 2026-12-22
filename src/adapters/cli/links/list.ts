import { type LinkFilter, linkOrder } from "../../../domain/links/filter";
import { iso, responseDate } from "../../../domain/shared/dates";
import { basePath } from "../../../domain/shared/deployment";
import { readLinks } from "../../../infrastructure/database/links/list";
import { consoleLinkDomain } from "../../../infrastructure/database/links/maintenance";
import { shortUrl } from "../../http/links/handlers";
import { normalizeInputTag, trim } from "../../http/links/input";
import { CommandError, type Context } from "../console/context";
import { consoleDate, integer, mappingError, success } from "./input";

const model = "ShortUrlsParams";

function filter(ctx: Context, timeZone: string): LinkFilter {
	const orderValue = ctx.value("order-by") ?? null;
	const order = linkOrder(orderValue);
	if (!order) {
		const field = orderValue?.split("-", 1)[0] ?? "";
		mappingError(
			model,
			"orderBy",
			field && linkOrder(field)
				? 'Resolved order direction has to be one of ["ASC", "DESC"]'
				: 'Resolved order field is not one of ["longUrl", "shortCode", "dateCreated", "title", "visits", "nonBotVisits"]',
		);
	}
	const requestedDomain = ctx.value("domain");
	const domain =
		requestedDomain === undefined
			? null
			: requestedDomain === "DEFAULT"
				? ""
				: consoleLinkDomain(requestedDomain);
	const search = trim(ctx.value("search-term") ?? "");
	return {
		order,
		domain,
		search,
		includeDefaultDomain:
			domain === null &&
			!!search &&
			new URL(ctx.origin).host.includes(search.replace(/[A-Z]/g, (char) => char.toLowerCase())),
		author: ctx.value("api-key-name") ?? null,
		start: consoleDate(ctx.value("start-date"), timeZone),
		end: consoleDate(ctx.value("end-date"), timeZone),
		excludeMax: ctx.flag("exclude-max-visits-reached"),
		validAt: ctx.flag("exclude-past-valid-until") ? iso() : null,
		tags: {
			all: ctx.flag("tags-all"),
			values: new Set(ctx.values("tag").map(normalizeInputTag)),
		},
		excluded: {
			all: ctx.flag("exclude-tags-all"),
			values: new Set(ctx.values("exclude-tag").map(normalizeInputTag)),
		},
	};
}

export async function listShortUrls(ctx: Context) {
	let page = integer(ctx.value("page") ?? "1", "page");
	if (page <= 0) mappingError(model, "page", `Value ${page} is not a valid positive integer.`);
	const all = ctx.flag("all");
	const timeZone = ctx.env.TIMEZONE ?? "UTC";
	const path = basePath(ctx.env.BASE_PATH ?? "");
	const conditions = filter(ctx, timeZone);
	const showTags = ctx.flag("show-tags");
	const showDomain = ctx.flag("show-domain");
	const showApiKey = ctx.flag("show-api-key");
	const headers = ["Short Code", "Title", "Short URL", "Long URL", "Date created", "Visits count"];
	if (showTags) headers.push("Tags");
	if (showDomain) headers.push("Domain");
	if (showApiKey) headers.push("API Key Name");
	const size = all ? null : 10;
	while (true) {
		const { data, total } = await readLinks(
			ctx.db,
			{},
			conditions,
			{ currentPage: page, size, offset: Math.min((page - 1) * (size ?? 0), Number.MAX_SAFE_INTEGER) },
			showApiKey,
		);
		const pagesCount = size === null ? 1 : Math.max(1, Math.ceil(total / size));
		if (page > pagesCount)
			throw new CommandError(
				`Page "${page}" does not exist. The currentPage must be inferior to "${pagesCount}"`,
			);
		ctx.table(
			headers,
			data.map((link) => {
				const row: unknown[] = [
					link.code,
					link.title,
					shortUrl(ctx.origin, path, link),
					link.long_url,
					responseDate(link.created_at, timeZone),
					link.total,
				];
				if (showTags) {
					const tags: string[] = JSON.parse(link.tags);
					row.push(tags.sort().join(", "));
				}
				if (showDomain) row.push(link.domain || "DEFAULT");
				if (showApiKey) row.push(link.managed_author_name ?? link.api_key_name);
				return row;
			}),
			all ? undefined : { footer: `Page ${page} of ${pagesCount}` },
		);
		if (page >= pagesCount) break;
		const proceed = await ctx.confirm(`Continue with page ${page + 1}?`, false);
		ctx.print("");
		if (!proceed) break;
		page += 1;
	}
	success(ctx, "Short URLs properly listed");
}
