import { z } from "zod";
import { observeResponse, operations, values } from "../test/support/contract";

const warmup = 5;
const requests = 32;
const rounds = 3;
const versions = values("createShortUrl", "version");
const deleted = z.object({ deletedVisits: z.number().positive() });
const subscription = z.object({ token: z.string().min(1) });
const decoder = new TextDecoder();

export type Server = { image: string; base: string; backend: string };
type Case = { id: string; method: string; path: string; version: string };

// Run reads on populated reports, then mutate the same fixtures on each server.
function* cases(mercure: boolean) {
	const preflights = new Set<string>();
	const first = ["shortUrl", "trackShortUrl"];
	const last = [
		"createShortUrl",
		"renameTag",
		"deleteTags",
		"deleteShortUrl",
		"deleteShortUrlVisits",
		"deleteOrphanVisits",
	];
	const middle = [...operations.keys()].filter((id) => !first.includes(id) && !last.includes(id));
	for (const id of [...first, ...middle, ...last]) {
		const op = operations.get(id);
		if (!op) throw new Error(`Unknown operation ${id}`);
		if ((id === "mercureInfo") !== mercure) continue;
		const targets = op.path.includes("{version}")
			? values(id, "version")
			: id === "health"
				? ["", ...versions]
				: [""];
		for (const version of targets) {
			const path =
				id === "health" && version ? `/rest/v${version}/health` : op.path.replace("{version}", version);
			const route = { id, path, version, method: op.method };
			yield route;
			if (id === "setShortUrlRedirectRules") yield { ...route, method: "PATCH" };
			if (op.method === "GET") yield { ...route, method: "HEAD" };
			if (path.startsWith("/rest/") && !preflights.has(path)) {
				preflights.add(path);
				yield { ...route, method: "OPTIONS" };
			}
		}
	}
}

function input(
	{ id, method, version }: Case,
	index: number,
	destination: string,
	key: string,
): { code?: string; query?: string; data?: object } {
	if (method === "OPTIONS") return {};
	const slug = `sample-${version}-${index}`;
	const longUrl = `${destination}/${slug}`;
	switch (id) {
		case "createShortUrl":
			return { data: { customSlug: slug, longUrl, tags: [slug] } };
		case "deleteShortUrl":
			return { code: slug };
		case "editShortUrl":
			return { data: { title: slug } };
		case "shortenUrl":
			return { query: new URLSearchParams({ apiKey: key, longUrl }).toString() };
		case "setShortUrlRedirectRules":
			return {
				data: {
					redirectRules: [
						{
							longUrl,
							conditions: [{ type: "query-param", matchKey: "campaign", matchValue: "winter" }],
						},
					],
				},
			};
		case "setDomainRedirects":
			return { data: { domain: "go.test", baseUrlRedirect: longUrl } };
		case "renameTag":
			return { data: { oldName: slug, newName: `renamed-${slug}` } };
		case "deleteTags":
			return { query: `tags[]=renamed-${slug}` };
		default:
			return {};
	}
}

export async function benchmarkApi(
	servers: Server[],
	mercure: boolean,
	destination: string,
	key: string,
	request: (url: string, init?: RequestInit) => Promise<Response>,
) {
	const headers = {
		Host: "go.test",
		"User-Agent": "Mozilla/5.0",
		"Content-Type": "application/json",
		"X-Api-Key": key,
	};
	async function seed(base: string, orphan: boolean) {
		const response = await request(base + (orphan ? "/missing" : "/bench"));
		await response.arrayBuffer();
		if (response.status !== (orphan ? 404 : 302))
			throw new Error(`Visit setup failed (${response.status})`);
	}
	if (!mercure) for (const { base } of servers) await seed(base, true);
	for (const route of cases(mercure)) {
		const { id, method, path } = route;
		const workload = `${method} ${path}`;
		const expected =
			method === "OPTIONS" || id === "deleteShortUrl" || id === "deleteTags" || id === "renameTag"
				? 204
				: id === "shortUrl"
					? 302
					: 200;
		for (let round = 0; round <= rounds; round++) {
			const count = round ? requests : warmup;
			for (let i = 0; i < servers.length; i++) {
				const { base, image, backend } = servers[(i + round) % servers.length];
				const samples = new Float64Array(count);
				let elapsed = 0;
				for (let j = 0; j < count; j++) {
					// Every timed delete removes actual visits; setup is outside the clock.
					if (method === "DELETE" && (id === "deleteShortUrlVisits" || id === "deleteOrphanVisits"))
						await seed(base, id === "deleteOrphanVisits");
					const { code = "bench", query, data } = input(route, round * requests + j, destination, key);
					const url =
						base +
						path.replace("{shortCode}", code).replace("{tag}", "bench").replace("{domain}", "go.test") +
						(query ? `?${query}` : "");
					const init: RequestInit = { method, body: JSON.stringify(data) };
					if (
						method !== "OPTIONS" &&
						path.startsWith("/rest/v") &&
						id !== "shortenUrl" &&
						id !== "health"
					)
						init.headers = headers;
					const start = performance.now();
					const response = await request(url, init);
					const bytes = await response.bytes();
					samples[j] = performance.now() - start;
					elapsed += samples[j];
					if (response.status !== expected)
						throw new Error(`${image} ${workload}: expected ${expected}, got ${response.status}`);
					if (method === "OPTIONS" || method === "HEAD") continue;
					const type = response.headers.get("content-type")?.split(";", 1)[0];
					const body: unknown = type?.endsWith("json")
						? JSON.parse(decoder.decode(bytes))
						: bytes.length
							? bytes
							: "";
					observeResponse(id, response.status, type, body);
					if (id === "mercureInfo") subscription.parse(body);
					if (id === "deleteShortUrlVisits" || id === "deleteOrphanVisits") deleted.parse(body);
					if (id === "shortUrl" && response.headers.get("location") !== destination)
						throw new Error("Wrong redirect destination");
				}
				samples.sort();
				if (round)
					console.log(
						JSON.stringify({
							image,
							backend,
							workload,
							id,
							round,
							rps: (1000 * count) / elapsed,
							p50: samples[Math.ceil(count * 0.5) - 1],
							p95: samples[Math.ceil(count * 0.95) - 1],
						}),
					);
			}
		}
	}
}
