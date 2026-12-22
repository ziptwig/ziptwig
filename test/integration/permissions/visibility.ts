import { deepStrictEqual } from "node:assert/strict";
import { type Matrix, parse } from "./matrix";
import {
	type Credential,
	canSee,
	defaultHost,
	detail,
	type FixtureLink,
	hosts,
	identity,
	list,
	orderedTags,
	type Seeded,
	totals,
} from "./model";
import { domainList, link, linkList, stats, tags, visitList, visits } from "./schemas";

export async function visibility(m: Matrix, actor: Credential, { links, orphanUrls }: Seeded) {
	const key = actor.key;
	const expectLinks = links.filter((target) => canSee(actor, target));
	async function listFor(label: string, filter: Record<string, string>, allowed: FixtureLink[]) {
		const path = `${list}?${new URLSearchParams({ orderBy: "longUrl-ASC", itemsPerPage: "100", ...filter })}`;
		const { body } = await m.compare(`${actor.name} ${label}`, path, 200, { key });
		const result = parse(label, linkList, body).shortUrls;
		const sorted = allowed.toSorted((a, b) =>
			a.longUrl < b.longUrl ? -1 : a.longUrl > b.longUrl ? 1 : 0,
		);
		const pageNumber = Number(filter.page ?? 1);
		const size = Number(filter.itemsPerPage ?? 100);
		deepStrictEqual(
			result.data.map((target) => target.shortUrl),
			sorted.slice((pageNumber - 1) * size, pageNumber * size).map(identity),
			label,
		);
		deepStrictEqual(
			result.pagination,
			{
				totalItems: allowed.length,
				currentPage: pageNumber,
				itemsPerPage: size,
				pagesCount: Math.max(1, Math.ceil(allowed.length / size)),
				itemsInCurrentPage: result.data.length,
			},
			label,
		);
	}
	await listFor("unfiltered links", {}, expectLinks);
	await listFor("first page", { itemsPerPage: "1", page: "1" }, expectLinks);
	if (expectLinks.length > 1)
		await listFor("second page", { itemsPerPage: "1", page: "2" }, expectLinks);
	for (const host of hosts)
		await listFor(
			`only ${host}`,
			{ domain: host === defaultHost ? "DEFAULT" : host },
			expectLinks.filter((entry) => entry.host === host),
		);
	await listFor(
		"own author filter",
		{ apiKeyName: actor.name },
		expectLinks.filter((entry) => entry.owner === actor),
	);
	await listFor(
		"foreign author filter",
		{ apiKeyName: "missing-author" },
		actor.authorOnly || actor.domain || actor.noOrphanVisits ? expectLinks : [],
	);
	for (const target of links) {
		const allowed = canSee(actor, target);
		const { body } = await m.compare(
			`${actor.name} lookup ${identity(target)}`,
			detail(target),
			allowed ? 200 : 404,
			{ key },
		);
		if (allowed) deepStrictEqual(parse(actor.name, link, body).shortUrl, identity(target));
	}

	const domainResponse = await m.compare(`${actor.name} domains`, "/domains", 200, { key });
	const domains = new Set(expectLinks.map((target) => target.host));
	if (!actor.domain) domains.add(defaultHost);
	deepStrictEqual(
		parse(actor.name, domainList, domainResponse.body).domains.data.map((row) => row.domain),
		[...domains].sort(),
		`${actor.name} visible domains`,
	);
	const visibleTags = [...new Set(expectLinks.flatMap((entry) => entry.tags))].sort();
	const tagResponse = await m.compare(
		`${actor.name} tag page`,
		`/tags${orderedTags}&itemsPerPage=1`,
		200,
		{ key },
	);
	const tagPage = parse(actor.name, tags, tagResponse.body).tags;
	deepStrictEqual(tagPage.data, visibleTags.slice(0, 1));
	deepStrictEqual(tagPage.pagination.totalItems, visibleTags.length);
	const statResponse = await m.compare(
		`${actor.name} stats`,
		`/tags/stats${orderedTags}&itemsPerPage=100`,
		200,
		{ key },
	);
	const tagStats = visibleTags.map((tag) => {
		const count = expectLinks.filter((entry) => entry.tags.includes(tag)).length;
		return { tag, shortUrlsCount: count, visitsSummary: totals(count) };
	});
	deepStrictEqual(parse(actor.name, stats, statResponse.body).tags.data, tagStats);
	const global = await m.compare(`${actor.name} visit totals`, "/visits", 200, { key });
	deepStrictEqual(parse(actor.name, visits, global.body).visits, {
		nonOrphanVisits: totals(expectLinks.length),
		orphanVisits: totals(actor.noOrphanVisits ? 0 : orphanUrls.length),
	});
	async function report(path: string, expectedUrls: string[], want = 200) {
		const label = `${actor.name} ${path}`;
		const { body } = await m.compare(label, path, want, { key });
		if (want !== 200) return;
		const { data, pagination } = parse(label, visitList, body).visits;
		deepStrictEqual(pagination.totalItems, expectedUrls.length, label);
		deepStrictEqual(
			data.map(({ visitedUrl }) => visitedUrl),
			path.includes("itemsPerPage=1") ? expectedUrls.slice(0, 1) : expectedUrls,
			label,
		);
	}
	const urls = (rows: FixtureLink[]) =>
		rows.map(({ host, code }) => `http://${host}/${code}?source=fixture`).reverse();
	await report("/visits/non-orphan?itemsPerPage=1", urls(expectLinks));
	await report("/visits/orphan", actor.noOrphanVisits ? [] : [...orphanUrls].reverse());
	await report("/tags/shared/visits", urls(expectLinks));
	const foreign = links.find((target) => !canSee(actor, target));
	if (foreign) {
		await report(detail(foreign, "/visits"), [], 404);
		await report(`/tags/${foreign.tags[1]}/visits`, [], 404);
	}
	await report(detail(expectLinks[0], "/visits"), urls(expectLinks.slice(0, 1)));
	for (const host of hosts) {
		// The default host is always addressable; its report still obeys link scope.
		await report(
			`/domains/${host}/visits`,
			urls(expectLinks.filter((entry) => entry.host === host)),
			host === defaultHost || domains.has(host) ? 200 : 404,
		);
	}
}
