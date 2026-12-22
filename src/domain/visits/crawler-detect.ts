import { crawlers, exclusions } from "./crawler-patterns";

const openPrefix = String.raw`[a-z0-9\-_]*`;
// The open prefix only extends the text of the match. A boolean check
// needs the keyword itself, so there is no need to scan a token twice.
const candidates = crawlers.map((pattern) =>
	pattern.startsWith(openPrefix) ? pattern.slice(openPrefix.length) : pattern,
);
const crawler = new RegExp(`(?:${candidates.join("|")})`, "i");
const excluded = new RegExp(`(?:${exclusions.join("|")})`, "gi");

function phpTrimByte(byte: number) {
	return byte === 0 || byte === 9 || byte === 10 || byte === 11 || byte === 13 || byte === 32;
}

export function isCrawler(userAgent: string): boolean {
	// Match a full ordinary HTTP header without doing unbounded work on larger ones.
	const agent = userAgent.slice(0, 8192).replace(excluded, "");
	let start = 0;
	let end = agent.length;
	while (start < end && phpTrimByte(agent.charCodeAt(start))) start++;
	while (end > start && phpTrimByte(agent.charCodeAt(end - 1))) end--;
	return start < end && crawler.test(agent.slice(start, end));
}
