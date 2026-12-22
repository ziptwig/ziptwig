import { deepStrictEqual, equal, match, ok, rejects } from "node:assert/strict";
import { SQL } from "bun";
import { z } from "zod";
import { observeResponse } from "../../support/contract";
import { withNativePostgres, withPostgres } from "../../support/harness/fixtures";
import { interrupted, localDocker } from "../../support/harness/reference";
import { withPostgresReference } from "./outage";

const api = "/rest/v3/short-urls";
const origin = "https://go.test";
const defaultDomain = new URL(origin).host;
const otherDomain = "other.profile.test";
const visibilityDomain = "visibility.profile.test";
const link = z.looseObject({ shortCode: z.string(), dateCreated: z.string() });
const pagination = z.strictObject({
	currentPage: z.number(),
	pagesCount: z.number(),
	itemsPerPage: z.number(),
	itemsInCurrentPage: z.number(),
	totalItems: z.number(),
});
const listing = z.strictObject({
	shortUrls: z.strictObject({ data: z.array(link), pagination }),
});
type Link = z.infer<typeof link>;
type Fixture = { code: string; title: string; domain: string };
type Database = "postgres" | "shlink";

const markers = [
	["profile-case-A", "A"],
	["profile-case-a", "a"],
	["profile-z", "Z"],
	["profile-ring", "Å"],
	["profile-umlaut", "Ä"],
	["profile-o-umlaut", "Ö"],
	["profile-accent-upper", "É"],
	["profile-accent-lower", "é"],
	["profile-decomposed", "e\u0301"],
	["profile-emoji", "😀"],
].map(([code, title]): Fixture => ({ code, title, domain: defaultDomain }));
const filler = Array.from({ length: 120 }, (_, i): Fixture => {
	const id = String(i).padStart(3, "0");
	return { code: `profile-fill-${id}`, title: `Fixture ${id}`, domain: defaultDomain };
});
const markerByTitle = new Map(markers.map((row) => [row.title, row]));
const profiles = [
	{
		name: "stock-libc",
		icu: false,
		metadata: "c|en_US.utf8|en_US.utf8||read committed",
		titles: ["A", "@filler", "Z", "a", "e\u0301", "Ä", "Å", "É", "Ö", "é", "😀"],
		caseOrder: ["A", "a"],
	},
	{
		name: "icu-sv-SE",
		icu: true,
		metadata: "i|en_US.utf8|en_US.utf8|sv-SE|read committed",
		titles: ["😀", "a", "A", "e\u0301", "é", "É", "@filler", "Z", "Å", "Ä", "Ö"],
		caseOrder: ["a", "A"],
	},
] as const;
type Profile = (typeof profiles)[number];

function marker(title: string) {
	const row = markerByTitle.get(title);
	ok(row, `Unknown catalog marker ${title}`);
	return row;
}

function fulfilled<T>(result: PromiseSettledResult<T>) {
	if (result.status === "rejected") throw result.reason;
	return result.value;
}

type Client = {
	create(row: Fixture): Promise<Link>;
	get(row: Fixture): Promise<unknown>;
	edit(row: Fixture, title: string): Promise<unknown>;
	remove(row: Fixture): Promise<unknown>;
	page(
		domain: string,
		orderBy: "title-ASC" | "shortCode-ASC",
		itemsPerPage: number,
		page?: number,
		searchTerm?: string,
	): Promise<z.infer<typeof listing>["shortUrls"]>;
};

function client(base: URL, apiKey: string, label: string): Client {
	async function request(
		operation: string,
		path: string,
		method = "GET",
		data?: object,
		status = 200,
	): Promise<unknown> {
		const fixture = data && "customSlug" in data ? ` (${data.customSlug})` : "";
		const requestLabel = `${label} ${method} ${path}${fixture}`;
		const response = await fetch(new URL(path, base), {
			method,
			headers: { "X-Api-Key": apiKey, ...(data && { "Content-Type": "application/json" }) },
			body: JSON.stringify(data),
			proxy: false,
			redirect: "manual",
			keepalive: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		}).catch((cause) => {
			throw new Error(requestLabel, { cause });
		});
		equal(response.status, status, requestLabel);
		equal(response.headers.get("location"), null, requestLabel);
		const type = response.headers.get("content-type")?.split(";", 1)[0];
		equal(type, status === 204 ? undefined : "application/json", requestLabel);
		const body: unknown = type ? await response.json() : await response.text();
		observeResponse(operation, status, type, body);
		return body;
	}

	const longUrl = ({ code, domain }: Fixture) => `https://destination.test/${domain}/${code}`;
	const route = ({ code, domain }: Fixture) =>
		domain === defaultDomain ? `${api}/${code}` : `${api}/${code}?${new URLSearchParams({ domain })}`;
	function expected(row: Fixture, dateCreated: string) {
		return {
			shortCode: row.code,
			shortUrl: `https://${row.domain}/${row.code}`,
			longUrl: longUrl(row),
			dateCreated,
			domain: row.domain === defaultDomain ? null : row.domain,
			title: row.title,
			forwardQuery: true,
			tags: [],
			meta: { validSince: null, validUntil: null, maxVisits: null },
			crawlable: false,
			visitsSummary: { total: 0, nonBots: 0, bots: 0 },
			hasRedirectRules: false,
		};
	}
	return {
		async create(row: Fixture) {
			const body = link.parse(
				await request("createShortUrl", api, "POST", {
					customSlug: row.code,
					domain: row.domain,
					title: row.title,
					longUrl: longUrl(row),
				}),
			);
			match(body.dateCreated, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/, label);
			const want = expected(row, body.dateCreated);
			deepStrictEqual(body, want, `${label} create ${row.code}`);
			return want;
		},
		get: (row: Fixture) => request("getShortUrl", route(row)),
		edit: (row: Fixture, title: string) => request("editShortUrl", route(row), "PATCH", { title }),
		remove: (row: Fixture) => request("deleteShortUrl", route(row), "DELETE", undefined, 204),
		async page(
			domain: string,
			orderBy: "title-ASC" | "shortCode-ASC",
			itemsPerPage: number,
			page = 1,
			searchTerm?: string,
		) {
			const query = new URLSearchParams({
				domain: domain === defaultDomain ? "DEFAULT" : domain,
				orderBy,
				itemsPerPage: String(itemsPerPage),
				page: String(page),
			});
			if (searchTerm !== undefined) query.set("searchTerm", searchTerm);
			return listing.parse(await request("listShortUrls", `${api}?${query}`)).shortUrls;
		},
	};
}

function pageMetadata(
	currentPage: number,
	itemsPerPage: number,
	itemsInCurrentPage: number,
	totalItems: number,
) {
	return {
		currentPage,
		pagesCount: Math.max(1, Math.ceil(totalItems / itemsPerPage)),
		itemsPerPage,
		itemsInCurrentPage,
		totalItems,
	};
}

async function checkCatalog(http: Client, profile: Profile, label: string) {
	const inserted = new Map<string, Link>();
	for (const fixture of [...markers, ...filler]) {
		const row = await http.create(fixture);
		inserted.set(row.shortCode, row);
	}
	function expected(rows: Fixture[]) {
		return rows.map(({ code }) => {
			const row = inserted.get(code);
			ok(row, `${label} missing seeded link ${code}`);
			return row;
		});
	}
	const decoy = { ...markers[0], domain: otherDomain };
	const decoyRecord = await http.create(decoy);
	deepStrictEqual(await http.get(decoy), decoyRecord, `${label} shared slug in separate domain`);
	const pages = [];
	const ordered = expected(
		profile.titles.flatMap((title) => (title === "@filler" ? filler : [marker(title)])),
	);
	for (const size of [37, 100, -1]) {
		const itemsPerPage = size === -1 ? ordered.length : size;
		const pageSizes: number[] = [];
		for (let start = 0, page = 1; start < ordered.length; start += itemsPerPage, page++) {
			const want = ordered.slice(start, start + itemsPerPage);
			const result = await http.page(defaultDomain, "title-ASC", size, page);
			deepStrictEqual(
				result,
				{ data: want, pagination: pageMetadata(page, itemsPerPage, want.length, ordered.length) },
				`${label} title page ${page}/${size}`,
			);
			pageSizes.push(result.data.length);
		}
		pages.push({ requestedSize: size, pageSizes });
	}
	const codePair = expected(profile.caseOrder.map(marker));
	const pair = await http.page(defaultDomain, "shortCode-ASC", 20, 1, "profile-case-");
	deepStrictEqual(
		pair,
		{ data: codePair, pagination: pageMetadata(1, 20, 2, 2) },
		`${label} code collation`,
	);
	for (const title of ["A", "a"]) {
		const row = marker(title);
		deepStrictEqual(
			await http.get(row),
			inserted.get(row.code),
			`${label} case-sensitive slug ${row.code}`,
		);
	}
	const searches = [];
	for (const term of ["É", "é", "e\u0301", "😀", "fixture"]) {
		const want = term === "fixture" ? [] : expected([marker(term)]);
		const result = await http.page(defaultDomain, "title-ASC", 20, 1, term);
		deepStrictEqual(
			result,
			{ data: want, pagination: pageMetadata(1, 20, want.length, want.length) },
			`${label} search ${term}`,
		);
		searches.push({ term, codes: result.data.map(({ shortCode }) => shortCode) });
	}
	const filtered = await http.page(defaultDomain, "title-ASC", 43, 3, "Fixture");
	deepStrictEqual(
		filtered,
		{ data: expected(filler.slice(86)), pagination: pageMetadata(3, 43, 34, 120) },
		`${label} large filtered result`,
	);
	searches.push({ term: "Fixture", codes: filtered.data.map(({ shortCode }) => shortCode) });
	return {
		links: ordered.length,
		titleOrder: profile.titles,
		pages,
		searchMatches: searches,
		caseOrder: pair.data.map(({ shortCode }) => shortCode),
	};
}

async function checkVisibility(http: Client, pool: SQL, database: Database, label: string) {
	const row = { code: "visibility-probe", title: "Committed title", domain: visibilityDomain };
	const original = await http.create(row);
	const rolledBack = new Error("Roll back visibility fixture");
	const committedTitle = "New committed title";
	async function assertVisible(expected: Link) {
		const result = await http.page(visibilityDomain, "title-ASC", 20, 1, "visibility-probe");
		deepStrictEqual(
			result,
			{ data: [expected], pagination: pageMetadata(1, 20, 1, 1) },
			`${label} transaction visibility`,
		);
		deepStrictEqual(await http.get(row), expected, `${label} transaction detail visibility`);
	}
	function change(title: string, commit: boolean) {
		return pool.begin(async (tx) => {
			const changed =
				database === "postgres"
					? await tx`UPDATE links SET title = ${title} WHERE code = ${row.code} AND domain = ${row.domain} RETURNING title`
					: await tx`UPDATE short_urls SET title = ${title} WHERE short_code = ${row.code} RETURNING title`;
			deepStrictEqual([...changed], [{ title }], `${label} held row update`);
			await assertVisible(original);
			if (!commit) throw rolledBack;
		});
	}
	await rejects(
		() => change("Uncommitted rollback", false),
		(error) => error === rolledBack,
	);
	await assertVisible(original);
	await change(committedTitle, true);
	await assertVisible({ ...original, title: committedTitle });
	const nextTitle = "Committed during snapshot";
	const readTitle = (tx: SQL) =>
		database === "postgres"
			? tx`SELECT title FROM links WHERE code = ${row.code} AND domain = ${row.domain}`
			: tx`SELECT title FROM short_urls WHERE short_code = ${row.code}`;
	const repeatableRead = await pool.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", async (tx) => {
		const [{ level }] = await tx`SELECT current_setting('transaction_isolation') AS level`;
		equal(level, "repeatable read", label);
		const before = [...(await readTitle(tx))];
		deepStrictEqual(before, [{ title: committedTitle }], `${label} initial database snapshot`);
		const next = { ...original, title: nextTitle };
		deepStrictEqual(await http.edit(row, nextTitle), next, `${label} commit during snapshot`);
		await assertVisible(next);
		const during = [...(await readTitle(tx))];
		deepStrictEqual(during, before, `${label} retained database snapshot`);
		return { level, before: before[0].title, during: during[0].title };
	});
	const after = link.parse(await http.get(row));
	deepStrictEqual(after, { ...original, title: nextTitle }, `${label} post-snapshot detail`);
	return {
		readCommitted: { dirtyReads: 0, rolledBackTitle: original.title, committedTitle },
		repeatableRead: { ...repeatableRead, after: after.title },
	};
}

async function checkConcurrentChanges(http: Client, database: Database, label: string) {
	const [stable, deleted, edited, added] = ["a", "b", "c", "d"].map(
		(suffix): Fixture => ({
			code: `changes-${suffix}`,
			title: `Title ${suffix}`,
			domain: defaultDomain,
		}),
	);
	const initial = await http.create(stable);
	const removed = await http.create(deleted);
	const beforeEdit = await http.create(edited);
	const newTitle = "Edited concurrently";
	const afterEdit = { ...beforeEdit, title: newTitle };
	const page = () => http.page(defaultDomain, "shortCode-ASC", 20, 1, "changes-");
	// Drain in-flight requests before their disposable servers and databases are removed.
	const [newRecord, editedResponse, deletedResponse, ...snapshots] = await Promise.allSettled([
		http.create(added),
		http.edit(edited, newTitle),
		http.remove(deleted),
		...Array.from({ length: 6 }, page),
	] as const);
	const final = [initial, afterEdit, fulfilled(newRecord)];
	deepStrictEqual(fulfilled(editedResponse), afterEdit, `${label} edit response`);
	fulfilled(deletedResponse);
	for (const reply of snapshots) {
		const observed = fulfilled(reply);
		const byCode = new Map(observed.data.map((record) => [record.shortCode, record]));
		// The slice must be a coherent committed state. Shlink runs count and slice as separate queries.
		const intermediate = [
			initial,
			...(byCode.has(deleted.code) ? [removed] : []),
			byCode.get(edited.code)?.title === newTitle ? afterEdit : beforeEdit,
			...(byCode.has(added.code) ? [final[2]] : []),
		];
		const total = database === "shlink" ? observed.pagination.totalItems : intermediate.length;
		ok(total === 2 || total === 3 || total === 4, `${label} concurrent committed total: ${total}`);
		deepStrictEqual(
			observed,
			{ data: intermediate, pagination: pageMetadata(1, 20, intermediate.length, total) },
			`${label} concurrent page`,
		);
	}
	deepStrictEqual(
		await page(),
		{ data: final, pagination: pageMetadata(1, 20, 3, 3) },
		`${label} mixed mutations persisted`,
	);
	return {
		readers: snapshots.length,
		writes: ["create", "edit", "delete"],
		finalCodes: final.map(({ shortCode }) => shortCode),
	};
}

async function checkNativeNewDomain(http: Client, label: string) {
	const domain = "concurrent-new.profile.test";
	const rows = Array.from(
		{ length: 6 },
		(_, index): Fixture => ({
			code: `domain-${index}`,
			title: `Concurrent domain ${index}`,
			domain,
		}),
	);
	const results = await Promise.allSettled(rows.map((row) => http.create(row)));
	const data = results.map(fulfilled);
	deepStrictEqual(
		await http.page(domain, "shortCode-ASC", 20),
		{ data, pagination: pageMetadata(1, 20, rows.length, rows.length) },
		`${label} concurrent creates in a new domain`,
	);
	return { domain, codes: data.map(({ shortCode }) => shortCode) };
}

function psql(container: string, database: string, ...queries: string[]) {
	return localDocker(
		"exec",
		container,
		"psql",
		"-XAt",
		"-v",
		"ON_ERROR_STOP=1",
		"-U",
		"postgres",
		"-d",
		database,
		...queries.flatMap((query) => ["-c", query]),
	);
}

async function checkProfile(profile: Profile) {
	return withPostgres(localDocker, async (container, password) => {
		if (profile.icu) {
			// Recreate the two empty databases in this disposable cluster before either fixture connects.
			await psql(
				container,
				"postgres",
				"ALTER DATABASE template1 RENAME TO original_template1",
				"CREATE DATABASE template1 TEMPLATE template0 LOCALE_PROVIDER icu ICU_LOCALE 'sv-SE' IS_TEMPLATE true",
			);
			await psql(
				container,
				"template1",
				"ALTER DATABASE postgres RENAME TO original_postgres",
				"CREATE DATABASE postgres TEMPLATE template1",
			);
		}
		const apiKey = crypto.randomUUID();
		const options = ["-e", "AUTO_RESOLVE_TITLES=false", "-e", "WEB_WORKER_NUM=4"];
		return withPostgresReference(container, password, apiKey, options, (reference) =>
			withNativePostgres(localDocker, container, password, apiKey, origin, "[]", async (native) => {
				const address = await localDocker("port", container, "5432/tcp");
				match(address, /^127\.0\.0\.1:\d+$/);
				async function run(base: URL, database: Database) {
					const label = `${profile.name}/${database}`;
					const metadata = await psql(
						container,
						database,
						"SELECT datlocprovider, datcollate, datctype, coalesce(datlocale, ''), current_setting('default_transaction_isolation') FROM pg_database WHERE datname=current_database()",
					);
					equal(metadata, profile.metadata, label);
					const http = client(base, apiKey, label);
					const catalog = await checkCatalog(http, profile, label);
					const pool = new SQL(`postgres://postgres:${password}@${address}/${database}`, {
						max: 1,
						connectionTimeout: 5,
					});
					try {
						const isolation = await checkVisibility(http, pool, database, label);
						return {
							metadata,
							catalog,
							isolation,
							concurrency: await checkConcurrentChanges(http, database, label),
						};
					} finally {
						await pool.close();
					}
				}
				const shlink = await run(reference, "shlink");
				const ziptwig = await run(native, "postgres");
				deepStrictEqual(ziptwig, shlink, `${profile.name} database evidence`);
				const nativeNewDomain = await checkNativeNewDomain(
					client(native, apiKey, `${profile.name}/postgres`),
					profile.name,
				);
				return { name: profile.name, shlink, ziptwig, nativeNewDomain };
			}),
		);
	});
}

export async function compareDatabaseProfiles() {
	const postgres = [];
	for (const profile of profiles) postgres.push(await checkProfile(profile));
	return {
		postgres,
		referenceLimitations: [
			"Shlink 5.2.1 RoadRunner can retain a filesystem lock after creating a custom domain and block subsequent creates in that domain. Repeated-create comparisons use the default domain; ZipTwig also exercises concurrent creation in one new custom domain.",
		],
	};
}
