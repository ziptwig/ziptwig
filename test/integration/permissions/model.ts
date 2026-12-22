export const origin = "https://go.test";
export const defaultHost = "go.test";
export const scopedHost = "links.test";
export const otherHost = "other.test";
export const hosts = [defaultHost, scopedHost, otherHost] as const;
export const list = "/short-urls";
export const orderedLinks = "?orderBy=longUrl-ASC";
export const orderedTags = "?orderBy=tag-ASC";

export type Host = (typeof hosts)[number];
export type Credential = {
	name: string;
	key: string;
	authorOnly?: boolean;
	domain?: typeof scopedHost;
	noOrphanVisits?: boolean;
	expiresAt?: string;
	enabled?: false;
};
export type FixtureLink = {
	owner: Credential;
	host: Host;
	code: string;
	longUrl: string;
	tags: string[];
};

export type Seeded = { links: FixtureLink[]; orphanUrls: string[] };

export function canSee(actor: Credential, target: FixtureLink) {
	return (
		(!actor.authorOnly || actor.name === target.owner.name) &&
		(!actor.domain || actor.domain === target.host)
	);
}

export function detail(target: FixtureLink, suffix = "") {
	const params = new URLSearchParams();
	if (target.host !== defaultHost) params.set("domain", target.host);
	return `${list}/${target.code}${suffix}${params.size ? `?${params}` : ""}`;
}
export function identity({ host, code }: FixtureLink) {
	return `https://${host}/${code}`;
}
export function makeLink(owner: Credential, host: Host, code: string): FixtureLink {
	return {
		owner,
		host,
		code,
		longUrl: `https://dest.test/${owner.name}/${host}/${code}`,
		tags: ["shared", `tag-${owner.name}-${host}`],
	};
}
export function creation(target: FixtureLink, domain = target.host) {
	return {
		customSlug: target.code,
		longUrl: target.longUrl,
		...(domain !== defaultHost ? { domain } : {}),
		tags: target.tags,
	};
}
export function totals(total: number) {
	return { total, nonBots: total, bots: 0 };
}
