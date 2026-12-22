import { domainFilter } from "../../../domain/links/filter";
import { responseDate } from "../../../domain/shared/dates";
import { deleteVisits } from "../../../infrastructure/database/reports";
import {
	readVisits,
	type VisitSelection,
	visibleDomain,
	visibleTag,
	visitTotals,
} from "../../../infrastructure/database/visits/reports";
import { queryDate } from "../links/input";
import {
	type Context,
	domainKey,
	getLink,
	invalid,
	json,
	page,
	pageWindow,
	streamPage,
	summary,
} from "../shared/context";
import { missingDomain } from "./domains";
import { missingTag } from "./tags";

async function globalVisits(c: Context): Promise<Response> {
	const totals = await visitTotals(c.db, c.scope);
	return json({
		visits: {
			nonOrphanVisits: summary(Number(totals.linked), Number(totals.linkedBots)),
			orphanVisits: summary(Number(totals.orphan), Number(totals.orphanBots)),
		},
	});
}

async function reportDomain(c: Context): Promise<string> {
	const authority = c.path.slice("/domains/".length, -"/visits".length);
	const domain = authority === "DEFAULT" ? "" : domainKey(c, authority);
	if (domain === null) missingDomain(authority);
	const assigned = domain === c.scope.domain && c.scope.author === undefined;
	if (domain && !assigned && !(await visibleDomain(c.db, c.scope, domain))) missingDomain(authority);
	return domain;
}

export async function visits(c: Context): Promise<Response> {
	if (c.path === "/visits") return globalVisits(c);
	const orphan = c.path === "/visits/orphan";
	const link = c.path.startsWith("/short-urls/")
		? await getLink(c, c.path.slice("/short-urls/".length, -"/visits".length))
		: null;
	if (c.method === "DELETE") {
		if (orphan && c.scope.noOrphanVisits) return json({ deletedVisits: 0 });
		return json({ deletedVisits: await deleteVisits(c.db, link?.id ?? null) });
	}

	const query = c.url.searchParams;
	let selection: VisitSelection | null;
	if (link) {
		selection = { kind: "link", id: link.id };
	} else if (orphan) {
		const type = query.get("type");
		if (type !== null && !["base_url", "regular_404", "invalid_short_url"].includes(type))
			invalid("type");
		const domain = query.get("domain");
		selection = domain?.includes("\0")
			? null
			: { kind: "orphan", type, domain: domain === "DEFAULT" ? c.domain : domain };
	} else if (c.path.startsWith("/domains/")) {
		selection = { kind: "linked", tag: null, domain: await reportDomain(c) };
	} else {
		const tag = c.path.startsWith("/tags/") ? c.path.slice("/tags/".length, -"/visits".length) : null;
		if (tag !== null && !(await visibleTag(c.db, c.scope, tag))) missingTag(tag);
		const domain = domainFilter(c.origin, query.get("domain"));
		selection = domain === undefined ? null : { kind: "linked", tag, domain };
	}

	const filter = {
		excludeBots: query.has("excludeBots"),
		start: queryDate(c, "startDate"),
		end: queryDate(c, "endDate"),
	};
	const window = pageWindow(c);
	if (selection === null) return json({ visits: page(window, { data: [], total: 0 }) });
	return streamPage(
		window,
		await readVisits(c.db, c.scope, selection, filter, window),
		"visits",
		({ id: _id, location, potentialBot, type, ...visit }) => ({
			...visit,
			date: responseDate(visit.date, c.env.TIMEZONE),
			visitLocation: JSON.parse(location),
			potentialBot: Boolean(potentialBot),
			...(orphan ? { type } : {}),
		}),
	);
}
