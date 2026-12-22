// Keep canonical RFC 3986 escapes so even query strings containing non-UTF-8
// bytes can be compared and merged without replacing the original bytes.
export function encodeQueryPart(value: string): string {
	return encodeURIComponent(value).replace(
		/[!'()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
	);
}

function canonicalQueryPart(raw: string): string {
	return raw.replace(/%([\dA-Fa-f]{2})|\+|[^A-Za-z\d._~-]/gu, (part, hex: string | undefined) => {
		if (!hex) return part === "+" ? "%20" : encodeQueryPart(part);
		const char = String.fromCharCode(Number.parseInt(hex, 16));
		return /^[A-Za-z\d._~-]$/.test(char) ? char : `%${hex.toUpperCase()}`;
	});
}

export function* queryPairs(raw: string): Iterable<[string, string | null]> {
	if (!raw) return;
	for (const pair of raw.split("&")) {
		const eq = pair.indexOf("=");
		yield [
			canonicalQueryPart(eq < 0 ? pair : pair.slice(0, eq)),
			eq < 0 ? null : canonicalQueryPart(pair.slice(eq + 1)),
		];
	}
}
