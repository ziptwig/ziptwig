import { deepStrictEqual, ok } from "node:assert/strict";
import { type Matrix, parse } from "./matrix";
import {
	type Credential,
	canSee,
	creation,
	detail,
	hosts,
	identity,
	list,
	makeLink,
	otherHost,
	type Seeded,
	scopedHost,
	totals,
} from "./model";
import { link, visits } from "./schemas";

export function rule(suffix: string) {
	return {
		redirectRules: [
			{
				longUrl: `https://dest.test/rule/${suffix}`,
				conditions: [{ type: "query-param", matchKey: "route", matchValue: "rule" }],
			},
		],
	};
}

export async function mutate(m: Matrix, roles: Credential[], { links, orphanUrls }: Seeded) {
	for (const actor of roles) {
		const key = actor.key;
		const own = links.find((entry) => entry.owner === actor);
		ok(own, `${actor.name}: missing owned link`);
		const targets = new Set([own]);
		for (const sameOwner of [false, true]) {
			for (const host of hosts) {
				const target = links.find(
					(entry) => (entry.owner === actor) === sameOwner && entry.host === host,
				);
				if (target) targets.add(target);
			}
		}
		for (const target of targets) {
			const label = `${actor.name} mutate ${identity(target)}`;
			const allowed = canSee(actor, target);
			const before = await m.compare(`${label} state before`, detail(target), 200);
			if (!actor.domain || actor.domain === target.host) {
				const reused = await m.compare(`${label} reuse`, list, allowed ? 200 : 400, {
					key,
					method: "POST",
					data: { ...creation(target), findIfExists: true },
				});
				if (allowed) deepStrictEqual(parse(label, link, reused.body).shortUrl, identity(target), label);
			}
			const beforeRules = await m.compare(
				`${label} rules before`,
				detail(target, "/redirect-rules"),
				200,
			);
			await m.compare(`${label} patch`, detail(target), allowed ? 200 : 404, {
				key,
				method: "PATCH",
				data: { title: `Title ${actor.name}` },
			});
			await m.compare(`${label} read rules`, detail(target, "/redirect-rules"), allowed ? 200 : 404, {
				key,
			});
			await m.compare(`${label} replace rules`, detail(target, "/redirect-rules"), allowed ? 200 : 404, {
				key,
				method: "POST",
				data: rule(actor.name),
			});
			await m.compare(`${label} remove visits`, detail(target, "/visits"), allowed ? 200 : 404, {
				key,
				method: "DELETE",
			});
			if (!allowed)
				await m.compare(`${label} remove link`, detail(target), 404, { key, method: "DELETE" });
			const after = await m.compare(`${label} state after`, detail(target), 200);
			const afterRules = await m.compare(
				`${label} persisted rules`,
				detail(target, "/redirect-rules"),
				200,
			);
			if (!allowed) {
				deepStrictEqual(after, before, `${label}: denied work changed link state`);
				deepStrictEqual(afterRules, beforeRules, `${label}: denied work changed rules`);
			} else {
				const { location } = await m.compare(`${label} redirect`, `/${target.code}?route=rule`, 302, {
					publicHost: target.host,
					key: null,
				});
				deepStrictEqual(location, `https://dest.test/rule/${actor.name}?route=rule`, label);
			}
		}
		const tag = `edit-${actor.name}`;
		const draft = makeLink(actor, scopedHost, tag);
		await m.compare(`${actor.name} draft`, list, 200, {
			key,
			method: "POST",
			data: { ...creation(draft), tags: [tag] },
		});
		const tagAllowed = !actor.authorOnly && !actor.domain;
		await m.compare(`${actor.name} rename tag`, "/tags", tagAllowed ? 204 : 403, {
			key,
			method: "PUT",
			data: { oldName: tag, newName: `${tag}-renamed` },
		});
		await m.compare(
			`${actor.name} delete tag`,
			`/tags?tags[]=${tagAllowed ? `${tag}-renamed` : tag}`,
			tagAllowed ? 204 : 403,
			{ key, method: "DELETE" },
		);
		await m.compare(`${actor.name} delete owned link`, detail(draft), 204, { key, method: "DELETE" });
		await m.compare(`${actor.name} deleted link absent`, detail(draft), 404);
		const domain = actor.domain ?? scopedHost;
		await m.compare(`${actor.name} configure visible domain`, "/domains/redirects", 200, {
			key,
			method: "PATCH",
			data: { domain, baseUrlRedirect: `https://dest.test/domain/${actor.name}` },
		});
		if (actor.domain)
			await m.compare(`${actor.name} cannot configure foreign domain`, "/domains/redirects", 404, {
				key,
				method: "PATCH",
				data: { domain: otherHost, baseUrlRedirect: "https://dest.test/forbidden" },
			});
		const { location } = await m.compare(`${actor.name} domain base redirect`, "/", 302, {
			key: null,
			publicHost: domain,
		});
		deepStrictEqual(location, `https://dest.test/domain/${actor.name}`);
	}
	// Orphan-only permissions must neither change visit reports nor delete their underlying rows.
	// Explicitly seed another orphan before each allowed deletion so zero cannot satisfy this check.
	let orphanCount = orphanUrls.length + roles.length;
	for (const actor of roles) {
		const { body } = await m.compare(`${actor.name} delete orphan visits`, "/visits/orphan", 200, {
			key: actor.key,
			method: "DELETE",
		});
		deepStrictEqual(body, { deletedVisits: actor.noOrphanVisits ? 0 : orphanCount });
		if (!actor.noOrphanVisits) {
			const { location } = await m.compare(`${actor.name} reseed orphan visits`, "/", 302, {
				key: null,
				publicHost: scopedHost,
			});
			ok(location);
			orphanCount = 1;
		}
		const { body: after } = await m.compare(`${actor.name} orphan state`, "/visits", 200);
		deepStrictEqual(parse(actor.name, visits, after).visits.orphanVisits, totals(orphanCount));
	}
}
