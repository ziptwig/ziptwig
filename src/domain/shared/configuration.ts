import { isDomain } from "./validation";

export function authority(origin: string, value: unknown) {
	if (typeof value !== "string") return null;
	// A bare trailing slash can denote the root, but never reinterpret a path or userinfo.
	const host = value.endsWith("/") ? value.replace(/\/+$/, "") : value;
	if (!isDomain(host)) return null;
	const domain = host.toLowerCase();
	const port = origin.startsWith("https:") ? ":443" : ":80";
	return domain.endsWith(port) ? domain.slice(0, -port.length) : domain;
}

export function validateCredentials(key: string | undefined): asserts key is string {
	if (!key || !/^[\x21-\x7e]{32,}$/.test(key))
		throw new Error("Set API_KEY to at least 32 random printable ASCII characters without spaces.");
}
