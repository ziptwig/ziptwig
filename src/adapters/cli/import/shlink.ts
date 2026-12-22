import { iso } from "../../../domain/shared/dates";
import type { Context } from "../console/context";
import { importDomains } from "./domains";
import { prepareAccess } from "./shlink-access";
import {
	date,
	type ImportData,
	type Imported,
	object,
	type Row,
	remote,
	rows,
	SourceError,
	stringArray,
	text,
} from "./sources";

const visitsPerPage = 300;

export async function shlink(ctx: Context): Promise<ImportData> {
	const linked = await ctx.confirm("Do you want to import each short URL's visits too?");
	const orphan = await ctx.confirm("Do you want to import orphan visits too?");
	const base = `${(await ctx.ask("What is your Shlink instance base URL?")).replace(/\/+$/, "")}/rest/v3`;
	const headers = {
		"X-Api-Key": await ctx.ask("What is your Shlink instance API key?"),
		Accept: "application/json",
	};
	const now = iso();
	const timeZone = ctx.env.TIMEZONE || "UTC";
	const extended = ctx.flag("extended");
	const domains = extended && (await ctx.confirm("Import domain-level redirects?", false));
	const access =
		extended && (await ctx.confirm("Import API keys and permissions?", false))
			? await prepareAccess(ctx, headers["X-Api-Key"], timeZone)
			: undefined;
	const load = (path: string, params = new URLSearchParams()) =>
		remote(`${base + path}?${params}`, headers);
	async function page(path: string, key: string, n: number, size: number, domain?: string) {
		const params = new URLSearchParams({ page: String(n), itemsPerPage: String(size) });
		if (domain) params.set("domain", domain);
		const result = object((await load(path, params))[key]);
		const pagination = object(result.pagination ?? {});
		if (Number(pagination.currentPage ?? n) !== n) throw new SourceError("Invalid import page.");
		return result;
	}
	async function* visits(path: string, count: unknown, domain?: string) {
		let last = typeof count === "number" ? Math.ceil(count / visitsPerPage) : undefined;
		let first: Row | undefined;
		if (last === undefined) {
			// Older responses without the aggregate counts can supply the last page via pagination.
			first = await page(path, "visits", 1, visitsPerPage, domain);
			last = Number(object(first.pagination).pagesCount);
		}
		if (!Number.isSafeInteger(last) || last < 0) throw new SourceError("Invalid import pagination.");
		for (let n = last; n >= 1; n--) {
			const result = n === 1 && first ? first : await page(path, "visits", n, visitsPerPage, domain);
			const pagination = object(result.pagination ?? {});
			if (typeof count === "number" && Number(pagination.totalItems ?? count) !== count)
				throw new SourceError("Shlink visit count changed during import. Retry after pausing traffic.");
			for (const visit of rows(result.data).reverse())
				yield { ...visit, date: date(visit.date, now, timeZone) };
		}
	}
	async function* orphanVisits() {
		const result = object((await remote(`${base}/visits`, headers)).visits);
		const summary = object(result.orphanVisits ?? {});
		yield* visits("/visits/orphan", result.orphanVisitsCount ?? summary.total);
	}
	async function redirectRules(path: string, domain: string | undefined, advertised: unknown) {
		if (advertised === false) return [];
		try {
			const params = new URLSearchParams(domain ? { domain } : {});
			return rows((await load(`${path}/redirect-rules`, params)).redirectRules);
		} catch (error) {
			if (advertised === undefined && error instanceof SourceError && error.status === 404) return [];
			throw error;
		}
	}
	async function* links(): AsyncGenerator<Imported> {
		for (let n = 1; ; n++) {
			const result = await page("/short-urls", "shortUrls", n, 50);
			const records = rows(result.data);
			for (const row of records) {
				const meta = object(row.meta ?? {});
				const domain = text(row.domain) || undefined;
				const code = text(row.shortCode);
				if (!code || /[\\\p{Cc}]|(^|\/)\.{1,2}(\/|$)/u.test(code))
					throw new SourceError("Invalid Shlink short code.");
				access?.observe(code, domain, text(row.longUrl));
				const path = `/short-urls/${encodeURIComponent(code)}`;
				const count = row.visitsCount ?? object(row.visitsSummary ?? {}).total;
				yield {
					longUrl: text(row.longUrl),
					code,
					domain,
					title: typeof row.title === "string" ? row.title : null,
					crawlable: row.crawlable === true,
					forwardQuery: row.forwardQuery !== false,
					tags: stringArray(row.tags),
					created: date(row.dateCreated, now, timeZone),
					validSince: date(meta.validSince, "", timeZone) || null,
					validUntil: date(meta.validUntil, "", timeZone) || null,
					maxVisits: typeof meta.maxVisits === "number" ? meta.maxVisits : null,
					visits: linked && count !== 0 ? visits(`${path}/visits`, count, domain) : undefined,
					rules: await redirectRules(path, domain, row.hasRedirectRules),
				};
			}
			const last = Number(object(result.pagination).pagesCount);
			if (!Number.isSafeInteger(last) || last < 0) throw new SourceError("Invalid import pagination.");
			if (n >= last) break;
		}
	}
	return {
		links: links(),
		orphans: orphan ? orphanVisits() : undefined,
		async finish() {
			if (domains) await importDomains(ctx, base, headers);
			await access?.save();
		},
	};
}
