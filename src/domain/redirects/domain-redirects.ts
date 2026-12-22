export const redirectFields = [
	"baseUrlRedirect",
	"regular404Redirect",
	"invalidShortUrlRedirect",
] as const;
export type DomainRedirects = Record<(typeof redirectFields)[number], string | null>;

export function safeRedirect(value: unknown, origin: string): value is string | null {
	if (value === null) return true;
	if (typeof value !== "string" || /[\r\n]/.test(value) || value.includes("\0")) return false;
	const protocol = URL.parse(value, origin)?.protocol;
	return protocol === "http:" || protocol === "https:";
}
