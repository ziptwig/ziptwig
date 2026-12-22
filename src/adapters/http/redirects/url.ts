import { encodeQueryPart, queryPairs } from "../../../domain/redirects/query";

function parseQuery(raw: string) {
	const params = new Map<string, (string | null)[]>();
	for (const [key, value] of queryPairs(raw)) {
		const entries = params.get(key);
		if (entries) entries.push(value);
		else params.set(key, [value]);
	}
	return params;
}

function splitTarget(target: string) {
	const hash = target.indexOf("#");
	const fragment = hash < 0 ? "" : target.slice(hash);
	const base = hash < 0 ? target : target.slice(0, hash);
	const question = base.indexOf("?");
	return {
		path: question < 0 ? base : base.slice(0, question),
		query: question < 0 ? "" : base.slice(question + 1),
		fragment,
	};
}

const defaultPorts: Record<string, number> = {
	http: 80,
	https: 443,
	ftp: 21,
	gopher: 70,
	nntp: 119,
	news: 119,
	telnet: 23,
	tn3270: 23,
	imap: 143,
	pop: 110,
	ldap: 389,
};
const userInfoEscape = /[^A-Za-z\d._~!$&'()*+,;=%:-]|%(?![\dA-Fa-f]{2})/gu;
const pathEscape = /[^A-Za-z\d._~!$&'()*+,;=%:@/-]|%(?![\dA-Fa-f]{2})/gu;
const queryEscape = /[^A-Za-z\d._~!$&'()*+,;=%:@/?-]|%(?![\dA-Fa-f]{2})/gu;

const upper = /[A-Z]/g;
function normalizePath(path: string, extraPath: string): string {
	const [, rawScheme, authority, pathname] = /^( *[a-z][a-z\d+.-]*:)(?:\/\/([^/]*))?(.*)$/is.exec(
		path,
	) ?? ["", "", undefined, path];
	const scheme = rawScheme.replace(upper, (char) => char.toLowerCase());
	let filteredPath = (pathname + extraPath).replace(pathEscape, encodeQueryPart);
	// An authority-less deep link must not acquire an authority from a visitor's path.
	if (authority === undefined && filteredPath.startsWith("//")) {
		filteredPath = `/%2F${filteredPath.slice(2)}`;
	}
	if (authority === undefined || (authority === "" && scheme === "file:"))
		return scheme + (authority === "" ? "//" : "") + filteredPath;
	const parts = /^(?:(.*)@)?(\[[^\]]+\]|[^:]+)(?::(\d*))?$/s.exec(authority);
	if (!parts || (parts[3] && Number(parts[3]) > 65_535)) throw new TypeError("Invalid redirect URI");
	const [, credentials, hostname, rawPort] = parts;
	const port = rawPort ? Number(rawPort) : undefined;
	const suffix = port === undefined || port === defaultPorts[scheme.slice(0, -1)] ? "" : `:${port}`;
	const userInfo = credentials ? `${credentials.replace(userInfoEscape, encodeQueryPart)}@` : "";
	const host = hostname.replace(upper, (char) => char.toLowerCase());
	return `${scheme}//${userInfo}${host}${suffix}${filteredPath}`;
}

function mergeQuery(query: string, incoming: string, trackParam: string): string {
	if (!query && !incoming) return "";
	const params = parseQuery(query);
	const omit = trackParam && encodeQueryPart(trackParam);
	for (const [key, values] of parseQuery(incoming)) {
		if (omit && key === omit) continue;
		// Duplicate keys become arrays and overwrite destination values by index.
		const existing = params.get(key);
		if (existing && values.length > 1 && existing.length > values.length) {
			for (let i = 0; i < values.length; i++) existing[i] = values[i];
		} else params.set(key, values);
	}
	const pairs: string[] = [];
	for (const [key, values] of params) {
		for (const value of values) pairs.push(value === null ? key : `${key}=${value}`);
	}
	return pairs.join("&");
}

export function forwardQuery(
	target: string,
	incoming: string | undefined,
	trackParam: string,
	extraPath = "",
): string {
	const { path, query, fragment } = splitTarget(target);
	const search =
		incoming === undefined
			? query.replace(queryEscape, encodeQueryPart)
			: mergeQuery(query, incoming, trackParam);
	const hash = fragment.slice(1).replace(queryEscape, encodeQueryPart);
	return normalizePath(path, extraPath) + (search ? `?${search}` : "") + (hash ? `#${hash}` : "");
}

export function expandRedirect(url: URL, target: string): string {
	const { path, query, fragment } = splitTarget(target);
	const prefix = path.match(/^[a-z][a-z\d+.-]*:\/\/[^/]+/i)?.[0] ?? "";
	const pathname = path
		.slice(prefix.length)
		.replace(/\{DOMAIN\}|%7BDOMAIN%7D/g, () => url.host)
		.replace(/\{ORIGINAL_PATH\}|%7BORIGINAL_PATH%7D/g, () => url.pathname)
		.replaceAll("//", "/");
	const search = query
		.replace(/\{DOMAIN\}|%7BDOMAIN%7D/g, () => encodeQueryPart(url.host))
		.replace(/\{ORIGINAL_PATH\}|%7BORIGINAL_PATH%7D/g, () => encodeQueryPart(url.pathname));
	return prefix + pathname + (search ? `?${search}` : "") + fragment;
}
