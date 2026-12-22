import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { z } from "zod";

const pagination = z.object({
	currentPage: z.number(),
	pagesCount: z.number(),
	itemsPerPage: z.number(),
	itemsInCurrentPage: z.number(),
	totalItems: z.number(),
});
const createdLink = z.object({ shortCode: z.string(), shortUrl: z.url() });
const endpoints = {
	"short-urls": z
		.object({ shortUrls: z.object({ data: z.array(z.object({ shortCode: z.string() })), pagination }) })
		.transform(({ shortUrls }) => ({
			...shortUrls,
			ids: shortUrls.data.map(({ shortCode }) => shortCode),
		})),
	tags: z
		.object({ tags: z.object({ data: z.array(z.string()), pagination }) })
		.transform(({ tags }) => ({ ...tags, ids: tags.data })),
	"tags/stats": z
		.object({
			tags: z.object({
				data: z.array(
					z.object({
						tag: z.string(),
						shortUrlsCount: z.number(),
						visitsSummary: z.object({ total: z.number(), bots: z.number(), nonBots: z.number() }),
					}),
				),
				pagination,
			}),
		})
		.transform(({ tags }) => ({ ...tags, ids: tags.data.map(({ tag }) => tag) })),
};
type Endpoint = keyof typeof endpoints;
type Client = { name: string; url: URL };

export async function compareSearch(
	reference: URL,
	targets: Record<string, URL>,
	apiKey: string,
	dialect: "sqlite" | "postgres",
) {
	const clients = [
		{ name: "Shlink", url: reference },
		...Object.entries(targets).map(([name, url]) => ({ name, url })),
	];
	ok(clients.length > 1, "Search parity needs at least one target");
	const prefix = `srch-${crypto.randomUUID().slice(0, 8)}`;
	const domain = `${prefix}.search.test`;
	const tieDomain = `${prefix}.ties.test`;
	const selectTag = `${prefix}-pick`;
	const otherTag = `${prefix}-needle`;
	const upperTag = `${prefix}-MiXeD`;
	const longPrefix = `${prefix}-${"search".repeat(10)}`;
	const longSuffix = "é".repeat(28);
	const longTerm = `${longPrefix}%←_${longSuffix}`;
	const defaultTag = `default-${prefix}`;
	const boundary = "u".repeat(47);
	const longTag = `${longPrefix}←😀wrong←😀${longSuffix}`;
	const longTagDecoy = `${longPrefix}←😀😀${longSuffix}`;
	const longTagLiteral = `${longPrefix}%_${longSuffix}`;
	const destination = "https://destination.test/";
	let observations = 0;
	let tiedPages = 0;

	async function request(client: Client, path: string, method = "GET", body?: object, status = 200) {
		const label = `${dialect} ${client.name} ${method} ${path}`;
		const response = await fetch(new URL(`/rest/v3/${path}`, client.url), {
			method,
			headers: { "X-Api-Key": apiKey, ...(body && { "Content-Type": "application/json" }) },
			body: JSON.stringify(body),
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.timeout(5000),
		}).catch((cause) => {
			throw new Error(label, { cause });
		});
		equal(response.status, status, label);
		equal(response.headers.get("Location"), null, label);
		if (status === 204) return null;
		equal(response.headers.get("Content-Type")?.split(";", 1)[0], "application/json", label);
		return response.json();
	}

	const linkRows = [
		["accent-lower", "élan", [selectTag]],
		["accent-upper", "Élan", [selectTag, otherTag]],
		["case", "MiXeD story", [selectTag, upperTag.toLowerCase(), "0"]],
		["long-match", "A", [longTag]],
		["long-decoy", "B", [longTagDecoy]],
		["long-literal", "C", [longTagLiteral]],
	] as const;
	const allLinks = linkRows.map(([name]) => `${prefix}-${name}`).sort();
	const tieNames = ["delta", "alpha", "echo", "bravo", "charlie"].map(
		(suffix) => `${prefix}-tie-${suffix}`,
	);
	const tieTitle = `${prefix} shared title`;
	const hosts = await Promise.all(
		clients.map(async (client) => {
			for (const [name, title, tags] of linkRows) {
				const customSlug = `${prefix}-${name}`;
				const longUrl = `${destination}${customSlug}${name === "long-match" ? `/${boundary}xZ-tail` : ""}`;
				const created = createdLink.parse(
					await request(client, "short-urls", "POST", { domain, title, tags, customSlug, longUrl }),
				);
				equal(created.shortCode, customSlug, client.name);
			}
			await request(client, "tags", "PUT", { oldName: upperTag.toLowerCase(), newName: upperTag }, 204);
			const defaultLink = createdLink.parse(
				await request(client, "short-urls", "POST", {
					customSlug: `${prefix}-default`,
					longUrl: `${destination}${prefix}-default`,
					title: "Default link",
					tags: [defaultTag],
				}),
			);
			return new URL(defaultLink.shortUrl).host;
		}),
	);

	async function compare(endpoint: Endpoint, query: URLSearchParams, ids?: readonly string[]) {
		const path = `${endpoint}?${query}`;
		const [expected, ...actual] = await Promise.all(
			clients.map(async (client) => endpoints[endpoint].parse(await request(client, path))),
		);
		if (ids) deepStrictEqual(expected.ids, ids, `Shlink ${dialect} ${path}`);
		for (const [index, response] of actual.entries()) {
			deepStrictEqual(response, expected, `${clients[index + 1].name} ${dialect} ${path}`);
		}
		observations++;
		return expected;
	}

	const linkQuery = (searchTerm: string, orderBy = "shortCode-ASC") =>
		new URLSearchParams({ domain, searchTerm, orderBy, itemsPerPage: "20" });
	const sqlite = dialect === "sqlite";
	for (const [term, expected] of [
		["", allLinks],
		["0", allLinks],
		[" 0 ", allLinks],
		["%", allLinks],
		["_", allLinks],
		["mixed story", sqlite ? [`${prefix}-case`] : []],
		[" MiXeD story ", [`${prefix}-case`]],
		["Élan", [`${prefix}-accent-upper`]],
		["élan", [`${prefix}-accent-lower`]],
		["_lan", [`${prefix}-accent-lower`, `${prefix}-accent-upper`]],
		[`${boundary}_`, [`${prefix}-long-match`]],
		[`${boundary}_Z`, [`${prefix}-long-match`]],
		[longTerm, [`${prefix}-long-match`]],
		[`${longPrefix}←😀wrong`, [`${prefix}-long-match`]],
		[`${longPrefix}\\%\\_${longSuffix}`, sqlite ? [] : [`${prefix}-long-literal`]],
		["no 'matching' search", []],
	] as const)
		await compare("short-urls", linkQuery(term), expected);

	await compare(
		"short-urls",
		linkQuery("%", "title-ASC"),
		["long-match", "long-decoy", "long-literal", "case", "accent-upper", "accent-lower"].map(
			(name) => `${prefix}-${name}`,
		),
	);
	const [defaultHost] = hosts;
	for (const host of hosts) equal(host, defaultHost, "Default domain fixture");
	const defaultQuery = new URLSearchParams({
		searchTerm: ` ${defaultHost.toUpperCase()} `,
		"tags[]": defaultTag,
	});
	await compare("short-urls", defaultQuery, [`${prefix}-default`]);
	defaultQuery.set("searchTerm", `_${defaultHost.slice(1)}`);
	await compare("short-urls", defaultQuery, []);
	await compare("short-urls", linkQuery(`${domain.slice(0, -1)}_`), allLinks);
	const any = linkQuery(otherTag);
	any.append("tags[]", selectTag);
	await compare("short-urls", any, []);
	any.append("tags[]", otherTag);
	await compare("short-urls", any, [`${prefix}-accent-upper`]);
	any.set("tagsMode", "all");
	await compare("short-urls", any, []);

	for (const endpoint of ["tags", "tags/stats"] as const) {
		for (const [term, expected] of [
			[longTerm, [longTag]],
			[`${longPrefix}←😀wrong`, [longTag]],
			[`${longPrefix}\\%\\_${longSuffix}`, sqlite ? [] : [longTagLiteral]],
			[`${prefix}-mixed`, sqlite ? [upperTag] : []],
			[`${prefix}-MiXeD`, [upperTag]],
			[`${prefix}-p%k`, [selectTag]],
			[`${prefix}-p_ck`, [selectTag]],
			[` ${selectTag} `, []],
		] as const)
			await compare(endpoint, new URLSearchParams({ searchTerm: term }), expected);
		const zero = await compare(endpoint, new URLSearchParams({ searchTerm: "0", itemsPerPage: "500" }));
		ok(zero.ids.includes("0"), "Tag search for zero must find the zero tag");
	}
	const tagSort = { searchTerm: `${prefix}-%`, itemsPerPage: "20", orderBy: "shortUrlsCount-DESC" };
	const otherTags = [otherTag, upperTag, longTag, longTagDecoy, longTagLiteral];
	// The reference fixes ties in statistics by tag ASC even when the primary key is descending.
	await compare("tags/stats", new URLSearchParams(tagSort), [selectTag, ...otherTags.sort()]);
	await compare("tags", new URLSearchParams(tagSort), [selectTag, ...otherTags].sort().reverse());

	// A separate dataset avoids depending on by-second timestamps or reference tie order.
	await Promise.all(
		clients.map(async (client) => {
			for (const customSlug of tieNames) {
				await request(client, "short-urls", "POST", {
					customSlug,
					domain: tieDomain,
					title: tieTitle,
					longUrl: `${destination}${customSlug}`,
					tags: [customSlug],
				});
			}
		}),
	);
	for (const orderBy of ["title-ASC", "title-DESC", "visits-DESC"]) {
		for (const client of clients) {
			const seen: string[] = [];
			for (let page = 1; page <= 3; page++) {
				const query = new URLSearchParams({
					domain: tieDomain,
					searchTerm: tieTitle,
					orderBy,
					itemsPerPage: "2",
					page: String(page),
				});
				const path = `short-urls?${query}`;
				const label = `${client.name} ${dialect} ${path}`;
				const report = endpoints["short-urls"].parse(await request(client, path));
				deepStrictEqual(
					report.pagination,
					{
						currentPage: page,
						pagesCount: 3,
						itemsPerPage: 2,
						itemsInCurrentPage: page === 3 ? 1 : 2,
						totalItems: 5,
					},
					label,
				);
				deepStrictEqual(endpoints["short-urls"].parse(await request(client, path)), report, label);
				seen.push(...report.ids);
				tiedPages++;
				observations++;
			}
			deepStrictEqual(
				seen.sort(),
				[...tieNames].sort(),
				`${client.name} ${dialect} ${orderBy}: tied pages`,
			);
		}
	}
	for (let page = 1; page <= 3; page++) {
		const query = new URLSearchParams({
			searchTerm: `${prefix}-tie-%`,
			orderBy: "shortUrlsCount-DESC",
			page: String(page),
			itemsPerPage: "2",
		});
		const report = await compare(
			"tags/stats",
			query,
			[...tieNames].sort().slice((page - 1) * 2, page * 2),
		);
		equal(report.pagination.totalItems, tieNames.length);
		tiedPages++;
	}
	return { dialect, observations, targets: Object.keys(targets), tiedPages };
}
