import { deepStrictEqual } from "node:assert/strict";
import { issue, localDocker } from "../../support/harness/reference";
import { type Matrix, parse } from "./matrix";
import {
	type Credential,
	creation,
	type FixtureLink,
	hosts,
	identity,
	list,
	makeLink,
	otherHost,
	type Seeded,
	scopedHost,
} from "./model";
import { link } from "./schemas";

export async function issueKeys(container: string) {
	const roles: Credential[] = [];
	const expired: Credential[] = [];
	for (const authorOnly of [false, true]) {
		for (const domainOnly of [false, true]) {
			for (const noOrphanVisits of [false, true]) {
				const name = `role-${Number(authorOnly)}${Number(domainOnly)}${Number(noOrphanVisits)}`;
				const scope: Pick<Credential, "authorOnly" | "domain" | "noOrphanVisits"> = {
					authorOnly,
					domain: domainOnly ? scopedHost : undefined,
					noOrphanVisits,
				};
				const flags = [
					...(authorOnly ? ["--author-only"] : []),
					...(domainOnly ? [`--domain-only=${scopedHost}`] : []),
					...(noOrphanVisits ? ["--no-orphan-visits"] : []),
				];
				roles.push({ name, key: await issue(container, name, ...flags), ...scope });
				expired.push({
					name: `${name}-expired`,
					key: await issue(container, `${name}-expired`, ...flags, "--expiration-date=2000-01-01"),
					...scope,
					expiresAt: "2000-01-01T00:00:00Z",
				});
			}
		}
	}
	const disabled = {
		name: "disabled",
		key: await issue(container, "disabled"),
		enabled: false,
	} as const;
	await localDocker("exec", container, "shlink", "api-key:disable", "--no-ansi", "disabled");
	return { roles, expired, disabled };
}

export async function seedMatrix(m: Matrix, roles: Credential[]): Promise<Seeded> {
	const links: FixtureLink[] = [];
	for (const actor of roles) {
		for (const host of actor.domain ? [actor.domain] : hosts) {
			const target = makeLink(actor, host, actor.name);
			const label = `create ${target.code} on ${host}`;
			const { body } = await m.compare(label, list, 200, {
				key: actor.key,
				method: "POST",
				data: creation(target, actor.domain ? otherHost : host),
			});
			deepStrictEqual(parse(label, link, body).shortUrl, identity(target), label);
			links.push(target);
		}
	}
	for (const target of links) {
		const { location } = await m.compare(
			`visit ${identity(target)}`,
			`/${target.code}?source=fixture`,
			302,
			{ publicHost: target.host, key: null },
		);
		deepStrictEqual(location, `${target.longUrl}?source=fixture`);
	}
	const missing = "/permission-missing";
	const orphanUrls = [];
	for (const host of hosts) {
		await m.compare(`orphan visit on ${host}`, missing, 404, { publicHost: host, key: null });
		orphanUrls.push(`http://${host}${missing}`);
	}
	return { links, orphanUrls };
}
