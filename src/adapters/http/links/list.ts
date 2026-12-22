import { domainFilter, linkOrder, visibleAuthor } from "../../../domain/links/filter";
import { iso } from "../../../domain/shared/dates";
import { readLinks } from "../../../infrastructure/database/links/list";
import { arrayIndex, type FormFields, parseFields } from "../request/form";
import { type Context, invalid, normalizeTag, page, pageWindow } from "../shared/context";
import { linkFlag, queryDate, trim } from "./input";

function asciiLower(value: string) {
	return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

function* tagFields(query: URLSearchParams) {
	for (const entry of query) {
		if (/^ *(?:tags|excludeTags)(?:\[|$)/.test(entry[0])) yield entry;
	}
}

function tagSet(query: URLSearchParams, fields: FormFields, name: string, errors: (string | number)[]) {
	const entries = fields.get(name);
	const tags = new Set<string>();
	if (typeof entries === "string") errors.push(name);
	else if (entries) {
		for (const [key, value] of entries) {
			if (typeof value === "string") tags.add(normalizeTag(value));
			else errors.push(arrayIndex(key) ?? key);
		}
	}
	const mode = query.get(`${name}Mode`) ?? "any";
	if (mode !== "any" && mode !== "all") errors.push(`${name}Mode`);
	return { all: mode === "all", values: tags };
}

export async function listLinks(c: Context) {
	const query = c.url.searchParams;
	const fields = parseFields(tagFields(query));
	if (fields === null) invalid("tags");
	const errors: (string | number)[] = [];
	const tags = tagSet(query, fields, "tags", errors);
	const order = linkOrder(query.get("orderBy"));
	if (!order) errors.push("orderBy");
	const start = queryDate(c, "startDate");
	const end = queryDate(c, "endDate");
	const excludeMax = linkFlag(
		query.get("excludeMaxVisitsReached") ?? false,
		"excludeMaxVisitsReached",
		errors,
	);
	const excludePast = linkFlag(
		query.get("excludePastValidUntil") ?? false,
		"excludePastValidUntil",
		errors,
	);
	const excluded = tagSet(query, fields, "excludeTags", errors);
	if (errors.length || !order) invalid(...errors);
	const requestedDomain = query.get("domain");
	const domain = domainFilter(c.origin, requestedDomain === null ? null : trim(requestedDomain));
	const search = trim(query.get("searchTerm") ?? "");
	const window = pageWindow(c, 10);
	const result = await readLinks(
		c.db,
		c.scope,
		{
			order,
			tags,
			excluded,
			start,
			end,
			excludeMax,
			domain,
			search,
			validAt: excludePast ? iso() : null,
			author: visibleAuthor(c.scope, c.keyName, query.get("apiKeyName")),
			includeDefaultDomain:
				domain === null && !!search && asciiLower(c.domain).includes(asciiLower(search)),
		},
		window,
	);
	return page(window, result);
}
