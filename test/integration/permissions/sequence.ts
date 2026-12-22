import { deepStrictEqual } from "node:assert/strict";
import { z } from "zod";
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
	orderedLinks,
} from "./model";
import { rule } from "./mutations";
import { linkList, visitList } from "./schemas";

export const seeds = [0x1a2b3c4d, 0x6ab23c31, 0x3c77a19f] as const;
const stepsPerSeed = 18;

export type SequenceEvidence = {
	seed: number;
	steps: number;
	denied: number;
	operations: Record<string, number>;
};

function randomFor(seed: number) {
	let state = seed;
	return (length: number) => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) % length;
	};
}
export async function sequence(m: Matrix, roles: Credential[], seed: number): Promise<SequenceEvidence> {
	const pick = randomFor(seed);
	const prefix = `seq-${seed.toString(16)}`;
	const state = Array.from({ length: 5 }, (_, i) => ({
		target: makeLink(roles[pick(roles.length)], hosts[i % hosts.length], `${prefix}-${i}`),
		exists: false,
		visitCount: 0,
		ruleCount: 0,
	}));
	const operations: Record<string, number> = {};
	let denied = 0;
	for (let index = 0; index < stepsPerSeed; index++) {
		const slot = state[pick(state.length)];
		const actor = pick(2) === 0 ? slot.target.owner : roles[pick(roles.length)];
		const key = actor.key;
		const label = `${prefix} step ${index}`;
		const before = await m.compare(
			`${label} state before`,
			`${list}${orderedLinks}&searchTerm=${prefix}`,
			200,
		);
		let operation: string;
		let allowed: boolean;
		if (!slot.exists) {
			const target = makeLink(actor, actor.domain ?? slot.target.host, slot.target.code);
			await m.compare(`${label} create`, list, 200, { key, method: "POST", data: creation(target) });
			slot.target = target;
			slot.exists = allowed = true;
			slot.visitCount = 1;
			slot.ruleCount = 0;
			const { location } = await m.compare(`${label} track new link`, `/${target.code}`, 302, {
				publicHost: target.host,
				key: null,
			});
			deepStrictEqual(location, target.longUrl, label);
			operation = "create";
		} else {
			allowed = canSee(actor, slot.target);
			const path = detail(slot.target);
			switch (pick(4)) {
				case 0:
					operation = "edit";
					await m.compare(`${label} edit`, path, allowed ? 200 : 404, {
						key,
						method: "PATCH",
						data: { title: label, tags: [prefix] },
					});
					break;
				case 1:
					operation = "rules";
					await m.compare(
						`${label} rules`,
						detail(slot.target, "/redirect-rules"),
						allowed ? 200 : 404,
						{ key, method: "POST", data: rule(`${prefix}-${index}`) },
					);
					if (allowed) slot.ruleCount = 1;
					break;
				case 2:
					operation = "clear-visits";
					{
						const { body } = await m.compare(
							`${label} visits`,
							detail(slot.target, "/visits"),
							allowed ? 200 : 404,
							{ key, method: "DELETE" },
						);
						if (allowed) {
							deepStrictEqual(body, { deletedVisits: slot.visitCount }, label);
							slot.visitCount = 0;
						}
					}
					break;
				default:
					operation = "delete";
					await m.compare(`${label} delete`, path, allowed ? 204 : 404, { key, method: "DELETE" });
					if (allowed) slot.exists = false;
			}
		}
		operations[operation] = (operations[operation] ?? 0) + 1;
		const after = await m.compare(
			`${label} persisted links`,
			`${list}${orderedLinks}&searchTerm=${prefix}`,
			200,
		);
		const actual = parse(label, linkList, after.body)
			.shortUrls.data.map((entry) => entry.shortUrl)
			.sort();
		deepStrictEqual(
			actual,
			state
				.filter((entry) => entry.exists)
				.map((entry) => identity(entry.target))
				.sort(),
			label,
		);
		if (!allowed) {
			denied++;
			deepStrictEqual(after, before, `${label}: denied operation changed persisted state`);
		}
		if (slot.exists) {
			const { body: ruleState } = await m.compare(
				`${label} persisted rules`,
				detail(slot.target, "/redirect-rules"),
				200,
			);
			deepStrictEqual(
				parse(label, z.object({ redirectRules: z.array(z.unknown()) }), ruleState).redirectRules.length,
				slot.ruleCount,
				label,
			);
			const { body: visitState } = await m.compare(
				`${label} persisted traffic`,
				detail(slot.target, "/visits"),
				200,
			);
			deepStrictEqual(
				parse(label, visitList, visitState).visits.pagination.totalItems,
				slot.visitCount,
				label,
			);
		}
	}
	return { seed, steps: stepsPerSeed, denied, operations };
}
