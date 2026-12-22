import { createLink } from "../../../application/links/create";
import { editLink } from "../../../application/links/edit";
import { iso, responseDate } from "../../../domain/shared/dates";
import {
	deleteStoredLink,
	findReusableLink,
	insertLink,
	updateStoredLink,
} from "../../../infrastructure/database/links/store";
import { codeGenerator } from "../../../infrastructure/services/short-code";
import { resolveTitle } from "../../../infrastructure/services/title";
import { publish } from "../events/mercure";
import {
	body,
	type Context,
	flag,
	getLink,
	internalError,
	json,
	type Link,
	linkDomain,
	missingLink,
	problem,
	summary,
} from "../shared/context";
import { creation, patchFields } from "./input";
import { listLinks } from "./list";

export function shortUrl(defaultOrigin: string, basePath: string, link: Link) {
	const origin = link.domain ? `${new URL(defaultOrigin).protocol}//${link.domain}` : defaultOrigin;
	return `${origin}${basePath}/${link.code.replaceAll("%", "%25")}`;
}

function sortedTags(encoded: string) {
	const values: string[] = JSON.parse(encoded);
	return values.sort();
}

export function serialize(c: Context, link: Link, tags?: string[] | Record<string, string>) {
	const timeZone = c.env.TIMEZONE;
	return {
		shortUrl: shortUrl(c.origin, c.env.BASE_PATH, link),
		shortCode: link.code,
		longUrl: link.long_url,
		dateCreated: responseDate(link.created_at, timeZone),
		tags: tags ?? sortedTags(link.tags),
		meta: {
			validSince: link.valid_since === null ? null : responseDate(link.valid_since, timeZone),
			validUntil: link.valid_until === null ? null : responseDate(link.valid_until, timeZone),
			maxVisits: link.max_visits,
		},
		domain: link.domain || null,
		title: link.title,
		crawlable: Boolean(link.crawlable),
		forwardQuery: Boolean(link.forward_query),
		visitsSummary: summary(link.total, link.bots),
		hasRedirectRules: link.rules !== "[]",
	};
}

function titleResolver(c: Context) {
	const origins = c.env.TITLE_ALLOWED_ORIGINS;
	if (origins && flag(c.env.AUTO_RESOLVE_TITLES)) {
		return (url: string) => resolveTitle(url, origins, c.env.fetchTitle);
	}
}

async function create(c: Context, { command, tags }: ReturnType<typeof creation>) {
	const result = await createLink(
		command,
		{ createdAt: iso(), keyName: c.keyName },
		{
			generate: codeGenerator(c.env.SHORT_URL_MODE),
			insert: (attempt) => insertLink(c.db, attempt, c.scope, c.managedKeyId),
			findReusable: (creation) => findReusableLink(c.db, creation, c.scope),
			resolveTitle: titleResolver(c),
		},
	);
	if (result.kind === "exhausted") internalError();
	if (result.kind === "conflict") {
		const { code } = result;
		const { domain } = command;
		const suffix = domain ? ` for domain "${domain}"` : "";
		problem(
			400,
			"non-unique-slug",
			"Invalid custom slug",
			`Provided slug "${code}" is already in use${suffix}.`,
			{ customSlug: code, ...(domain && { domain }) },
		);
	}
	if (result.kind === "created" && (c.env.MERCURE_PUBLIC_HUB_URL || c.env.brokers?.length)) {
		publish(c, ["new-short-url"], {
			shortUrl: serialize(c, result.link, tags),
		});
	}
	return { link: result.link, tags: result.kind === "created" ? tags : undefined };
}

async function shorten(c: Context) {
	const query = c.url.searchParams;
	const { link } = await create(c, creation(c, { longUrl: query.get("longUrl") }));
	const format = query.get("format");
	const text =
		format !== null
			? format.toLowerCase() === "txt"
			: c.request.headers.get("accept")?.split(",", 1)[0].toLowerCase().includes("text/plain");
	return text
		? new Response(shortUrl(c.origin, c.env.BASE_PATH, link), {
				headers: { "content-type": "text/plain" },
			})
		: json(serialize(c, link));
}

async function updateLink(c: Context, code: string): Promise<Response> {
	const { fields, tags } = patchFields(await body(c), c.env.TIMEZONE);
	const domain = linkDomain(c, code);
	const link = await editLink(fields, {
		get: () => getLink(c, code),
		update: (changes) => updateStoredLink(c.db, domain, code, changes, c.scope),
		resolveTitle: titleResolver(c),
	});
	return json(serialize(c, link ?? missingLink(code, domain || undefined), tags));
}

async function deleteLink(c: Context, code: string): Promise<Response> {
	const domain = linkDomain(c, code);
	const configured = c.env.DELETE_SHORT_URL_THRESHOLD;
	const threshold = configured ? Number(configured) : null;
	const deleted = await deleteStoredLink(c.db, domain, code, threshold, c.scope);
	if (deleted) return new Response(null, { status: 204 });
	if (threshold === null) missingLink(code, domain || undefined);
	await getLink(c, code);
	const suffix = domain ? ` for domain "${domain}"` : "";
	problem(
		422,
		"invalid-short-url-deletion",
		"Cannot delete short URL",
		`Impossible to delete short URL with short code "${code}"${suffix}, since it has more than "${threshold}" visits.`,
		{ shortCode: code, threshold, ...(domain && { domain }) },
	);
}

export async function links(c: Context): Promise<Response> {
	if (c.path === "/short-urls") {
		if (c.method === "POST") {
			const input = await body(c);
			const { link, tags } = await create(c, creation(c, input));
			return json(serialize(c, link, tags));
		}
		const { data, pagination } = await listLinks(c);
		return json({ shortUrls: { data: data.map((link) => serialize(c, link)), pagination } });
	}
	if (c.path === "/short-urls/shorten" && c.method === "GET") return shorten(c);
	const code = c.path.slice("/short-urls/".length);
	if (c.method === "DELETE") return deleteLink(c, code);
	if (c.method === "PATCH") return updateLink(c, code);
	return json(serialize(c, await getLink(c, code)));
}
