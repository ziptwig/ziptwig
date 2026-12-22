import { operations, values } from "../../support/contract";

export type Options = {
	status?: number;
	query?: Record<string, string | string[]>;
	data?: unknown;
	key?: string | null;
	params?: Record<string, string>;
	agent?: string;
	accept?: string;
	method?: "HEAD" | "OPTIONS";
};
type Check = (id: string, options?: Options) => Promise<unknown>;

const range = { startDate: "2000-01-01", endDate: "2099-12-31" };
const page = { page: "1", itemsPerPage: "1" };
const domain = { domain: "go.test" };

async function filters(check: Check, code: string, tag: string) {
	for (const orderBy of values("listShortUrls", "orderBy")) {
		// Independently issued writes may fall on opposite sides of a second boundary.
		const searchTerm = orderBy.startsWith("dateCreated") ? code : "matrix-";
		await check("listShortUrls", {
			query: { ...page, ...range, searchTerm, orderBy, domain: "DEFAULT" },
		});
	}
	const tags = [tag, "secondary"];
	for (const name of ["tags", "excludeTags"]) {
		for (const mode of values("listShortUrls", `${name}Mode`)) {
			await check("listShortUrls", {
				query: {
					[`${name}[]`]: tags,
					[`${name}Mode`]: mode,
					orderBy: "shortCode-ASC",
				},
			});
		}
	}
	for (const name of ["excludeMaxVisitsReached", "excludePastValidUntil"]) {
		for (const flag of values("listShortUrls", name)) {
			await check("listShortUrls", { query: { [name]: flag, orderBy: "shortCode-ASC" } });
		}
	}
	for (const id of ["listTags", "tagsWithStats"]) {
		for (const orderBy of values(id, "orderBy")) {
			await check(id, { query: { ...page, orderBy, searchTerm: tag } });
		}
	}
	await check("listShortUrls", { query: { ...page, page: ["1", "2"], orderBy: "shortCode-ASC" } });
	await check("listShortUrls", { query: { searchTerm: ["absent", code] } });
}

async function lifecycle(check: Check, version: string) {
	const tag = `source-${version}`;
	const renamed = `renamed-${version}`;
	const shortCode = `matrix-${version}`;
	const params = { shortCode, version, tag };
	const run: Check = (id, opts) => check(id, { ...opts, params: { ...params, ...opts?.params } });
	const data = {
		longUrl: `https://dest.test/${shortCode}`,
		pathPrefix: "matrix-",
		customSlug: version,
		tags: [tag, "secondary"],
		title: "Zürich",
		maxVisits: 2,
		findIfExists: false,
		forwardQuery: false,
		crawlable: true,
		shortCodeLength: 6,
	};
	await run("createShortUrl", { data });
	await run("getShortUrl", { method: "HEAD" });
	await run("getShortUrl", { query: domain });
	await run("editShortUrl", {
		query: domain,
		data: {
			longUrl: `${data.longUrl}/edited`,
			forwardQuery: true,
			maxVisits: 1,
		},
	});
	await run("editShortUrl", { data: { longUrl: false, title: "must not persist" }, status: 400 });
	await run("getShortUrl");
	await run("setShortUrlRedirectRules", {
		query: domain,
		data: {
			redirectRules: [
				{
					longUrl: "https://dest.test/matched",
					conditions: [{ type: "query-param", matchKey: "a", matchValue: "b" }],
				},
			],
		},
	});
	await run("listShortUrlRedirectRules", { query: domain });
	await run("shortUrl", { query: { a: "b" }, status: 302 });
	await run("setDomainRedirects", {
		data: {
			...domain,
			baseUrlRedirect: null,
			regular404Redirect: null,
			invalidShortUrlRedirect: "https://dest.test/miss",
		},
	});
	await run("shortUrl", { params: { shortCode: `missing-${version}` }, status: 302 });
	await run("listDomains");
	await run("getGlobalVisits");
	const report = { ...page, ...range, excludeBots: "true" };
	await run("getShortUrlVisits", { query: { ...report, ...domain } });
	await run("getDomainVisits", { query: report });
	for (const id of ["getTagVisits", "getNonOrphanVisits"]) {
		await run(id, { query: { ...report, domain: "DEFAULT" } });
	}
	for (const type of values("getOrphanVisits", "type")) {
		await run("getOrphanVisits", { query: { ...report, type, domain: "DEFAULT" } });
	}
	await run("deleteOrphanVisits");
	const second = `matrix-old-${version}`;
	await run("createShortUrl", {
		data: {
			longUrl: `https://dest.test/${second}`,
			customSlug: second,
			tags: [tag],
			title: "Alpha",
			validUntil: "2000-01-01",
		},
	});
	if (version === "3") await filters(run, shortCode, tag);
	else {
		for (const id of ["listShortUrls", "listTags", "tagsWithStats"]) {
			await run(id, { query: { searchTerm: id === "listShortUrls" ? shortCode : tag } });
		}
	}
	await run("renameTag", { data: { oldName: tag, newName: "secondary" }, status: 409 });
	await run("renameTag", { data: { oldName: tag, newName: renamed }, status: 204 });
	await run("getShortUrl");
	await run("deleteTags", { query: { "tags[]": [renamed, "secondary"] }, status: 204 });
	await run("deleteShortUrlVisits", { query: domain });
	await run("getShortUrl");
	await run("deleteShortUrl", { params: { shortCode: second }, status: 204 });
	await run("deleteShortUrl", { query: domain, status: 204 });
	await run("getShortUrl", { status: 404 });
	await run("mercureInfo", { status: 501 });
}

export async function sequences(check: Check, apiKey: string) {
	const paths = new Set<string>();
	for (const [id, { path }] of operations) {
		if (!path.startsWith("/rest/")) continue;
		if (!paths.has(path)) {
			await check(id, { method: "OPTIONS", key: null, status: 204 });
			paths.add(path);
		}
		if (id !== "health") await check(id, { key: null, status: 401 });
	}
	for (const version of values("createShortUrl", "version")) await lifecycle(check, version);
	await check("renameTag", { status: 400, data: {} });
	await check("renameTag", { status: 404, data: { oldName: "absent", newName: "other" } });
	await check("renameTag", { status: 500, data: { oldName: false, newName: "other" } });
	await check("setDomainRedirects", { status: 400, data: {} });
	const params = { shortCode: "threshold" };
	await check("createShortUrl", {
		data: { customSlug: params.shortCode, longUrl: "https://dest.test/limit" },
	});
	for (let i = 0; i < 15; i++) await check("trackShortUrl", { params });
	await check("deleteShortUrl", { params, status: 422 });
	await check("deleteShortUrlVisits", { params });
	await check("deleteShortUrl", { params, status: 204 });
	for (const accept of [
		"application/xml",
		"application/problem+xml",
		"text/plain, application/json",
		"application/json;profile=v1,application/xml;q=.01",
		"application/xml;q=.2,application/xml;q=.9,application/json;q=.5",
		"application/vnd.example+xml, application/json;q=.1",
		"application/*+xml, application/*+json",
		"application/xml, */*",
		"*/xml",
		"application/json;q=0, */*;q=1, application/xml;q=.9",
	]) {
		await check("getShortUrl", { params: { shortCode: "a&b" }, status: 404, accept });
	}
	await check("createShortUrl", { data: {}, status: 400, accept: "application/xml" });
	await check("renameTag", { data: {}, status: 400, accept: "application/xml" });
	await check("getShortUrl", {
		params: { shortCode: "<tag>" },
		status: 404,
		accept: "application/xml;q=1, application/json;q=0.1",
	});
	await check("shortenUrl", {
		query: { apiKey, longUrl: "invalid" },
		status: 400,
		accept: "text/plain",
	});
	for (const version of values("shortenUrl", "version")) {
		await check("shortenUrl", {
			key: null,
			params: { version },
			query: {
				apiKey,
				longUrl: `https://dest.test/text-${version}`,
				format: "txt",
			},
		});
	}
	await check("shortenUrl", {
		key: null,
		accept: "text/plain",
		query: { apiKey, longUrl: "https://dest.test/text" },
	});
}
