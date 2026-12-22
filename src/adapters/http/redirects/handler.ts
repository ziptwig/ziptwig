import { resolveRedirect } from "../../../application/redirects/resolve";
import { iso } from "../../../domain/shared/dates";
import {
	crawlableCodes,
	findDomainRedirects,
	findExtraPathRedirectLink,
	findRedirectLink,
} from "../../../infrastructure/database/redirects";
import { type Context, defaultRedirects, domainKey } from "../shared/context";
import { resolveTarget } from "./rules";
import { type OrphanType, recordVisit } from "./tracking";
import { expandRedirect, forwardQuery } from "./url";

const pixelBytes = Uint8Array.from(
	atob("R0lGODlhAQABAJAAAP8AAAAAACH5BAUQAAAALAAAAAABAAEAAAICBAEAOw=="),
	(c) => c.charCodeAt(0),
);
const text = new TextEncoder();

function robots(c: Context) {
	const agents = (c.env.ROBOTS_USER_AGENTS.trim() || "*").split(",");
	const header =
		"# For more information about the robots.txt standard, see:\n# https://www.robotstxt.org/orig.html\n\n" +
		agents.map((agent) => `User-agent: ${agent.trim()}\n`).join("");
	const headers = { "Content-Type": "text/plain" };
	if (c.env.ROBOTS_ALLOW_ALL_SHORT_URLS === "true")
		return new Response(`${header}Disallow: /rest/`, { headers });
	let after = "";
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const results = await crawlableCodes(c.db, after, c.env.queryCache);
			let chunk = after ? "" : header;
			for (const { code } of results) chunk += `Allow: /${code}\n`;
			if (results.length < 1000) {
				controller.enqueue(text.encode(`${chunk}Disallow: /`));
				controller.close();
			} else {
				after = results[results.length - 1].code;
				controller.enqueue(text.encode(chunk));
			}
		},
	});
	return new Response(stream, { headers });
}

function redirectLocation(target: string) {
	// Keep the stored spelling, including deep-link schemes and hosts without a trailing slash.
	return target.replace(/[^\x21-\x7e]|[<>"`{}]|%(?![\da-f]{2})/giu, (char) => encodeURIComponent(char));
}

function redirectResponse(c: Context, status: number, location: string) {
	const headers = new Headers({ Location: location });
	if (status === 301 || status === 308) {
		const visibility = c.env.REDIRECT_CACHE_VISIBILITY === "public" ? "public" : "private";
		const lifetime = Number(c.env.REDIRECT_CACHE_LIFETIME);
		const maxAge = Number.isSafeInteger(lifetime) && lifetime > 0 ? lifetime : 30;
		headers.set("Cache-Control", `${visibility},max-age=${maxAge}`);
	}
	return new Response(null, { status, headers });
}

async function notFound(c: Context, type: OrphanType, status: number) {
	// Never issue a redirect that might forward the request body to a third party.
	if (c.request.body === null) {
		const defaults = defaultRedirects(c);
		const host = c.url.host;
		const domain = await findDomainRedirects(c.db, domainKey(c, host) ?? host);
		const target =
			type === "base_url"
				? (domain?.base_url_redirect ?? defaults.baseUrlRedirect)
				: type === "regular_404"
					? (domain?.regular_404_redirect ?? defaults.regular404Redirect)
					: (domain?.invalid_short_url_redirect ?? defaults.invalidShortUrlRedirect);
		if (target) {
			const location = redirectLocation(expandRedirect(c.url, target));
			await recordVisit(c, type, location);
			return redirectResponse(c, status, location);
		}
	}
	await recordVisit(c, type, null);
	const invalid = type === "invalid_short_url";
	const title = invalid ? "Invalid Short URL" : "Not Found";
	const message = invalid
		? `<h1>Oops!</h1><hr><p>This short URL doesn't seem to be valid.</p><p>Make sure you included all the characters, with no extra punctuation.</p>`
		: "<h1>404</h1><hr><h3>Page not found.</h3><p>The page you requested could not be found.</p>";
	return new Response(
		`<!DOCTYPE html><html lang="en"><head><title>${title} | ZipTwig</title><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{display:grid;place-items:center;min-height:100vh;margin:0;font:1rem/1.5 system-ui,sans-serif}main{width:min(90%,70rem)}hr{border:0;border-top:1px solid #ccc}</style></head><body><main>${message}</main></body></html>`,
		{
			status: 404,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		},
	);
}

const trackSuffix = "/track";

function exactLink(path: string, multi: boolean, trailingSlash: boolean) {
	const code = path.slice(1);
	if (code.length > trackSuffix.length && code.endsWith(trackSuffix)) {
		const tracked = code.slice(0, -trackSuffix.length);
		if (multi || !tracked.includes("/")) return { code: tracked, pixel: true };
	}
	const slug = trailingSlash ? code.replace(multi ? /\/+$/u : /\/$/u, "") : code;
	return { code: slug && (multi || !slug.includes("/")) ? slug : null, pixel: false };
}

async function findExtraPathLink(
	c: Context,
	exact: string | null,
	multi: boolean,
	host: string,
	loose: boolean,
	now: string,
) {
	// The fallback, unlike an exact route, matches the URI's raw prefix and
	// treats encoded slashes as data. Trim outside slashes as the reference does.
	const path = c.url.pathname.slice(c.env.BASE_PATH.length).replace(/^\/+|\/+$/gu, "");
	// Keep SQL work within the maximum routable path size across deployments.
	if (!path || path.length > 16_384) return null;
	const first = path.indexOf("/");
	if (!multi || first === -1) {
		if (path === exact) return null;
		const size = first === -1 ? path.length : first;
		const link = await findRedirectLink(c.db, host, path.slice(0, size), loose, now);
		return link && { link, extraPath: path.slice(size) };
	}
	// A full raw code can differ from what the route already tried (e.g. escaped
	// spelling or a disabled trailing slash). Avoid retrying identical misses.
	const link = await findExtraPathRedirectLink(c.db, host, path, path !== exact, loose, now);
	return link && { link, extraPath: path.slice(link.size) };
}

export async function redirect(c: Context): Promise<Response> {
	const configured = Number(c.env.REDIRECT_STATUS_CODE);
	const status = [301, 302, 307, 308].includes(configured) ? configured : 302;
	if (c.method === "GET" && c.path === "/robots.txt") return robots(c);
	if (/^\/+$/u.test(c.path)) return notFound(c, "base_url", status);
	if (c.method !== "GET") return notFound(c, "regular_404", status);

	const multi = c.env.MULTI_SEGMENT_SLUGS_ENABLED === "true";
	const { code, pixel } = exactLink(c.path, multi, c.env.SHORT_URL_TRAILING_SLASH === "true");
	const mode = c.env.REDIRECT_EXTRA_PATH_MODE;
	const useExtraPath = (mode === "append" || mode === "ignore") && (multi || code === null);
	if (code === null && !useExtraPath) return notFound(c, "regular_404", status);
	const authority = c.url.host;
	const host = domainKey(c, authority) ?? authority;
	const loose = c.env.SHORT_URL_MODE === "loose";
	const now = iso();
	const location = await resolveRedirect(
		{
			findLink: (code) => findRedirectLink(c.db, host, code, loose, now),
			findExtraPathLink: useExtraPath
				? () => findExtraPathLink(c, code, multi, host, loose, now)
				: undefined,
			destinationFor: (link, extraPath) => {
				const target = resolveTarget(c, link);
				return forwardQuery(
					target,
					link.forward_query ? c.url.search.slice(1) : undefined,
					c.env.DISABLE_TRACK_PARAM,
					mode === "append" ? extraPath : undefined,
				);
			},
			recordVisit: (id, destination) => recordVisit(c, id, destination),
		},
		code,
		pixel,
	);
	if (pixel) {
		return new Response(pixelBytes, { headers: { "Content-Type": "image/gif" } });
	}
	return location === null
		? notFound(c, code === null ? "regular_404" : "invalid_short_url", status)
		: redirectResponse(c, status, location);
}
