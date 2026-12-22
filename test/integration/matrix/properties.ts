import { deepStrictEqual, equal } from "node:assert/strict";
import { z } from "zod";
import type { Options } from "./sequences";

type Check = (id: string, options?: Options) => Promise<{ body: unknown; location: string | null }>;

// A stable integer stream only for generating synthetic requests. Never seed credentials.
function stream(seed: number) {
	return (limit: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return Math.floor((seed / 2 ** 32) * limit);
	};
}

const seedText = process.env.ZIPTWIG_SEED ?? "521";
if (!/^\d{1,10}$/.test(seedText) || Number(seedText) > 0xffffffff)
	throw new Error("ZIPTWIG_SEED must be a uint32");
const initialSeed = Number(seedText);
export const seeds = [initialSeed, (initialSeed ^ 0x9e3779b9) >>> 0];

const link = z.object({
	shortCode: z.string(),
	longUrl: z.string(),
	title: z.string().nullable(),
	tags: z.array(z.string()),
	forwardQuery: z.boolean(),
	visitsSummary: z.object({ total: z.number() }),
	hasRedirectRules: z.boolean(),
});

export async function properties(
	seed: number,
	check: Check,
	splitTitle: (code: string, title: string, previous: unknown) => Promise<void>,
) {
	const random = stream(seed);
	const pick = <T>(values: T[]) => values[random(values.length)];
	const counts = { valid: 0, malformed: 0, boundary: 0 };
	const params = { shortCode: `generated-input-${seed}` };
	await check("createShortUrl", {
		data: { customSlug: params.shortCode, longUrl: "https://dest.test/input" },
	});
	for (let index = 0; index < 2048; index++) {
		const token = `${index}-${random(1_000_000)}`;
		const longUrl = `https://d${random(128)}.test/${token}?x=${pick(["a%20b", "42", "%2F", "a+b"])}#anchor`;
		const version = String(1 + random(3));
		const customSlug = `prop-${seed}-${token}`;
		try {
			switch (index % 8) {
				case 0: {
					const data = {
						longUrl,
						customSlug,
						tags: [`tag-${random(10)}`, `Group ${random(20)}`],
						crawlable: !!random(2),
						forwardQuery: !!random(2),
						maxVisits: 1 + random(10000),
						validSince: `${2000 + random(24)}-0${1 + random(9)}-0${1 + random(9)}T12:34:56Z`,
					};
					const created = await check("createShortUrl", { params: { version }, data });
					equal(link.parse(created.body).shortCode, customSlug);
					counts.valid++;
					break;
				}
				case 1: {
					const data = pick([
						`{"longUrl":"${longUrl}"`,
						`{"x":${index},}`,
						`{"title":"${token}\\ud800"}`,
						`[${index},`,
						`{"x":0${index}}`,
					]);
					await check("createShortUrl", { params: { version }, data, status: 400 });
					counts.malformed++;
					break;
				}
				case 2: {
					const unit = pick(["é", "界", "x"]);
					const size = new TextEncoder().encode(unit).length;
					const count = Math.floor((512 - token.length) / size) + random(5) - 2;
					const title = token + unit.repeat(count);
					const limit = Math.floor((512 - token.length) / size);
					const prefix = token + unit.repeat(Math.min(count, limit));
					const split = count > limit && (512 - token.length) % size !== 0;
					const data = { title: split ? prefix : title, maxVisits: pick([null, 1, 2, 2147483647]) };
					const edited = await check("editShortUrl", { params, data });
					equal(link.parse(edited.body).title, prefix);
					if (split) {
						await splitTitle(params.shortCode, title, edited.body);
						// Repair the disposable reference before exercising independent operations.
						await check("editShortUrl", { params, data });
					}
					counts.boundary++;
					break;
				}
				case 3: {
					const query = {
						searchTerm: [token, `prop-${seed}-${random(2048)}-`],
						page: String(1 + random(3)),
						itemsPerPage: String(1 + random(5)),
						orderBy: pick(["shortCode-ASC", "shortCode-DESC", "longUrl-ASC"]),
						excludePastValidUntil: pick(["true", "false"]),
					};
					// The second search term selects at most one generated slug.
					const outOfRange = query.page !== "1";
					await check("listShortUrls", { params: { version }, query, status: outOfRange ? 500 : 200 });
					if (outOfRange) counts.boundary++;
					else counts.valid++;
					break;
				}
				case 4: {
					const invalid = pick([
						{ longUrl: false },
						{ longUrl: [] },
						{ title: false },
						{ title: { text: token } },
						{ tags: false },
						{ maxVisits: `${index}.5` },
					]);
					await check("createShortUrl", { data: { longUrl, customSlug, ...invalid }, status: 400 });
					counts.malformed++;
					break;
				}
				case 5: {
					const flags = ["0", "1", 0, 1, false, true];
					const data = {
						longUrl,
						title: ` \t${token}  `,
						maxVisits: ` +${257 + random(10000)} `,
						crawlable: pick(flags),
						forwardQuery: pick(flags),
						validSince: 946684800 + random(315360000),
					};
					const edited = await check("editShortUrl", { params: { ...params, version }, data });
					equal(link.parse(edited.body).title, token);
					counts.boundary++;
					break;
				}
				case 6: {
					const domain = pick([
						`d${index}.test:0${100 + random(900)}`,
						`d${index}.test:${65536 + random(30000)}`,
						`user@d${index}.test`,
						` d${index}.test `,
					]);
					await check("createShortUrl", { data: { customSlug, longUrl, domain }, status: 400 });
					counts.malformed++;
					break;
				}
				case 7: {
					const query = { src: token, q: pick(["a b", "a+b", "A/B", "café", "a&b", "東京"]) };
					await check("shortUrl", { params, query, status: 302 });
					counts.valid++;
				}
			}
		} catch (cause) {
			throw new Error(`ZIPTWIG_SEED=${seed} property ${index}: ${String(cause)}`);
		}
	}
	return counts;
}

const commands = [
	"edit",
	"invalid",
	"conflict",
	"forbidden",
	"rules",
	"visit",
	"clear",
	"delete",
	"retag",
	"pixel",
] as const;
function fresh(id: string) {
	return {
		shortCode: `state-${id}`,
		longUrl: `https://dest.test/state-${id}`,
		tags: [`tag-${id}`],
		title: `Item ${id}`,
		forwardQuery: false,
		visits: 0,
		rule: "",
	};
}

type Model = ReturnType<typeof fresh>;
function snapshot({ visits, rule, ...fields }: Model) {
	return {
		...fields,
		visitsSummary: { total: visits },
		hasRedirectRules: !!rule,
	};
}

async function readBack(check: Check, state: Model) {
	const { shortCode, rule, longUrl } = state;
	const params = { shortCode };
	const result = await check("getShortUrl", { params });
	deepStrictEqual(link.parse(result.body), snapshot(state));
	const rules = await check("listShortUrlRedirectRules", { params });
	deepStrictEqual(rules.body, {
		defaultLongUrl: longUrl,
		redirectRules: rule
			? [
					{
						priority: 1,
						longUrl: rule,
						conditions: [{ type: "query-param", matchKey: "src", matchValue: "mail" }],
					},
				]
			: [],
	});
}

export async function stateMachine(seed: number, check: Check, restricted: string) {
	const random = stream(seed ^ 0x92be1345);
	const slots = new Map<number, Model>();
	const counts = new Map<string, number>();
	const count = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
	const listing = z.object({ shortUrls: z.object({ data: z.array(link) }) });
	async function checkVisibility() {
		const query = { searchTerm: `state-${seed}-`, orderBy: "shortCode-ASC", itemsPerPage: "10" };
		const visible = await check("listShortUrls", { query });
		const hidden = await check("listShortUrls", { query, key: restricted });
		const expected = Array.from(slots.values(), snapshot).sort((a, b) =>
			a.shortCode < b.shortCode ? -1 : a.shortCode > b.shortCode ? 1 : 0,
		);
		deepStrictEqual(listing.parse(visible.body).shortUrls.data, expected);
		deepStrictEqual(listing.parse(hidden.body).shortUrls.data, []);
	}
	for (let step = 0; step < 160; step++) {
		const slot = random(5);
		const state = slots.get(slot);
		const command = commands[random(commands.length)];
		try {
			if (step && step % 10 === 0) await checkVisibility();
			if (!state) {
				const next = fresh(`${seed}-${step}`);
				const { shortCode, longUrl, tags, title, forwardQuery } = next;
				await check("createShortUrl", {
					data: { customSlug: shortCode, longUrl, tags, title, forwardQuery },
				});
				slots.set(slot, next);
				count("create");
				await readBack(check, next);
				continue;
			}
			const params = { shortCode: state.shortCode };
			const longUrl = `https://dest.test/change-${step}`;
			count(command);
			switch (command) {
				case "edit": {
					const data = { title: `Revision ${step}`, longUrl };
					await check("editShortUrl", { params, data });
					Object.assign(state, data);
					break;
				}
				case "retag": {
					const tags = [`changed-${step}`, `slot-${slot}`];
					await check("editShortUrl", { params, data: { tags } });
					state.tags = tags;
					break;
				}
				case "invalid":
					await check("editShortUrl", {
						params,
						data: { title: "rejected", longUrl: false, tags: [] },
						status: 400,
					});
					break;
				case "conflict":
					await check("createShortUrl", { data: { customSlug: state.shortCode, longUrl }, status: 400 });
					break;
				case "forbidden":
					await check("editShortUrl", { params, key: restricted, data: { longUrl }, status: 404 });
					await check("getShortUrl", { params, key: restricted, status: 404 });
					break;
				case "rules": {
					state.rule = state.rule ? "" : longUrl;
					const redirectRules = state.rule
						? [{ longUrl, conditions: [{ type: "query-param", matchKey: "src", matchValue: "mail" }] }]
						: [];
					await check("setShortUrlRedirectRules", { params, data: { redirectRules } });
					break;
				}
				case "visit": {
					const src = random(2) ? "mail" : "other";
					const { location } = await check("shortUrl", { params, query: { src }, status: 302 });
					equal(location, src === "mail" && state.rule ? state.rule : state.longUrl);
					state.visits++;
					break;
				}
				case "pixel":
					await check("trackShortUrl", { params });
					state.visits++;
					break;
				case "clear": {
					const removed = await check("deleteShortUrlVisits", { params });
					deepStrictEqual(removed.body, { deletedVisits: state.visits });
					state.visits = 0;
					break;
				}
				case "delete": {
					const allowed = state.visits < 15;
					await check("deleteShortUrl", { params, status: allowed ? 204 : 422 });
					if (allowed) {
						slots.delete(slot);
						await check("getShortUrl", { params, status: 404 });
						continue;
					}
				}
			}
			await readBack(check, state);
		} catch (cause) {
			throw new Error(
				`ZIPTWIG_SEED=${seed} transition ${step} slot ${slot} ${state ? command : "create"}: ${String(cause)}`,
			);
		}
	}
	await checkVisibility();
	for (const state of slots.values()) await readBack(check, state);
	for (const name of commands)
		if (!counts.has(name)) throw new Error(`ZIPTWIG_SEED=${seed} missed ${name}`);
	return Object.fromEntries(counts);
}
