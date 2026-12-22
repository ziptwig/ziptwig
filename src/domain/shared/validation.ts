export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isDomain(value: unknown): value is string {
	if (typeof value !== "string" || value.length > 259) return false;
	const authority =
		/^(localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9_][a-z0-9_-]{1,62})(?::([1-9]\d{0,4}))?$/i.exec(
			value,
		);
	if (!authority) return false;
	const [, host, port] = authority;
	// Shlink permits one non-overlapping double hyphen per label before the final label.
	if (host.length > 253 || /--[^.]*--[^.]*\./.test(host) || (port && Number(port) > 65_535))
		return false;
	// Do not accept IPv4 spellings the URL parser would translate to a different address.
	return (
		!/^(?:\d+|0x[\da-f]*)(?:\.(?:\d+|0x[\da-f]*))+$/i.test(host) ||
		URL.parse(`http://${host}`)?.hostname === host
	);
}

export function isUrl(value: unknown): value is string {
	if (typeof value !== "string" || /\p{Cc}/u.test(value)) return false;
	// Shlink checks for a loose URI rather than parsing or canonicalizing the destination.
	const scheme = /^ *([a-z][a-z\d+.-]*):.+$/is.exec(value)?.[1]?.toLowerCase();
	return !!scheme && scheme !== "javascript" && scheme !== "data" && scheme !== "vbscript";
}
