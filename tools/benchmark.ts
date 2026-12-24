import { z } from "zod";
import { withEdge, withPostgres } from "../test/support/harness/fixtures";
import { digest, interrupted, localDocker, readyServer } from "../test/support/harness/reference";
import { benchmarkApi, type Server } from "./benchmark-api";

const destination = "https://destination.test/page";
const api = "/rest/v3/short-urls";
const clients = 8;
const warmup = 200;
const requests = 1000;
const rounds = 5;
const key = crypto.randomUUID();
const headers = { Host: "go.test", "User-Agent": "Mozilla/5.0" };
const authorized = { ...headers, "X-Api-Key": key, "Content-Type": "application/json" };
const link = z.object({
	shortCode: z.literal("bench"),
	longUrl: z.literal(destination),
	visitsSummary: z.object({ total: z.number().int() }),
});

async function request(url: string, init: RequestInit = {}) {
	interrupted.signal.throwIfAborted();
	return fetch(url, {
		headers,
		...init,
		proxy: false,
		redirect: "manual",
		signal: AbortSignal.timeout(5000),
	});
}

type Storage = { network: string; container: string; password: string };

async function start(image: string, settings: Record<string, string>, storage?: Storage) {
	const reference = image === digest;
	const variables = reference
		? [
				"DEFAULT_DOMAIN=go.test",
				"IS_HTTPS_ENABLED=true",
				"WEB_WORKER_NUM=1",
				"TASK_WORKER_NUM=1",
				"SKIP_INITIAL_GEOLITE_DOWNLOAD=true",
			]
		: ["DEFAULT_ORIGIN=https://go.test"];
	const args = ["--pull=never", "--rm", "--env-file", credentials];
	if (storage) {
		args.push("--network", storage.network);
		const name = `bench${containers.length}`;
		await localDocker("exec", storage.container, "createdb", "-U", "postgres", name);
		if (reference) {
			variables.push(
				"DB_DRIVER=postgres",
				"DB_HOST=storage",
				"DB_USER=postgres",
				`DB_NAME=${name}`,
				`DB_PASSWORD=${storage.password}`,
			);
		} else {
			variables.push(`DATABASE_URL=postgres://postgres:${storage.password}@storage:5432/${name}`);
		}
	}
	variables.push(`${reference ? "INITIAL_API_KEY" : "API_KEY"}=${key}`);
	for (const [name, value] of Object.entries(settings)) variables.push(`${name}=${value}`);
	await Bun.write(credentials, `${variables.join("\n")}\n`);
	if (storage && !reference) await localDocker("run", ...args, image, "migrate:pg");
	const id = await localDocker("run", ...args, "-d", "-p", "127.0.0.1::8080", image);
	containers.push(id);
	return (await readyServer(id)).origin;
}

async function seed(base: string) {
	const created = await request(base + api, {
		method: "POST",
		headers: authorized,
		body: JSON.stringify({ customSlug: "bench", longUrl: destination, tags: apiMode ? ["bench"] : [] }),
	});
	if (created.status !== 200 || link.parse(await created.json()).visitsSummary.total !== 0)
		throw new Error(`Failed to seed link (${created.status})`);
}

async function readLink(base: string) {
	const response = await request(`${base}${api}/bench`, { headers: authorized });
	if (response.status !== 200) throw new Error(`Lookup failed (${response.status})`);
	return link.parse(await response.json()).visitsSummary.total;
}

const workloads = ["tracked", "opt-out", "lookup"] as const;
async function measure(base: string, workload: (typeof workloads)[number], count: number) {
	const url = `${base}/bench${workload === "opt-out" ? "?no_track=1" : ""}`;
	const samples = new Float64Array(count);
	let next = 0;
	async function worker() {
		while (next < count) {
			const index = next++;
			const start = performance.now();
			if (workload === "lookup") await readLink(base);
			else {
				const response = await request(url);
				await response.arrayBuffer();
				if (response.status !== 302 || response.headers.get("location") !== destination)
					throw new Error(`Invalid ${workload} redirect (${response.status})`);
			}
			samples[index] = performance.now() - start;
		}
	}
	const start = performance.now();
	await Promise.all(Array.from({ length: clients }, worker));
	const rps = (1000 * count) / (performance.now() - start);
	samples.sort();
	return { rps, p50: samples[Math.ceil(count * 0.5) - 1], p95: samples[Math.ceil(count * 0.95) - 1] };
}

const args = Bun.argv.slice(2);
const apiMode = args[0] === "--api";
if (apiMode) args.shift();
const backend = args[0] === "--local-d1" ? "local-d1" : args[0] === "--postgres" ? "postgres" : "sqlite";
if (backend !== "sqlite") args.shift();
if (
	backend === "local-d1"
		? args.length
		: !args.length || args.length > 2 || args.some((name) => name.startsWith("-") || name === digest)
)
	throw new Error("Usage: tools/benchmark.ts [--api] (--local-d1 | [--postgres] IMAGE [BASELINE])");

async function run(servers: (Server & { expected: number })[], mercure: boolean) {
	if (!mercure) for (const { base } of servers) await seed(base);
	if (apiMode) return benchmarkApi(servers, mercure, destination, key, request);
	for (const workload of workloads) {
		for (let round = 0; round <= rounds; round++) {
			const count = round === 0 ? warmup : requests;
			for (let i = 0; i < servers.length; i++) {
				const server = servers[(round + i) % servers.length];
				const result = await measure(server.base, workload, count);
				if (workload === "tracked") server.expected += count;
				if ((await readLink(server.base)) !== server.expected)
					throw new Error(`Wrong visit count for ${server.image} after ${workload}`);
				if (round)
					console.log(JSON.stringify({ backend, image: server.image, workload, round, ...result }));
			}
		}
	}
}

async function launch(mercure: boolean, storage?: Storage) {
	const settings: Record<string, string> = {
		AUTO_RESOLVE_TITLES: "false",
		DISABLE_TRACK_PARAM: "no_track",
		TRACK_ORPHAN_VISITS: "true",
	};
	if (mercure) {
		settings.MERCURE_PUBLIC_HUB_URL = "https://hub.test";
		settings.MERCURE_INTERNAL_HUB_URL = "https://hub.test";
		settings.MERCURE_JWT_SECRET = crypto.randomUUID();
	}
	if (backend === "local-d1") {
		return withEdge(
			key,
			"[]",
			(base) => run([{ image: "workerd", backend, base: base.origin, expected: 0 }], mercure),
			settings,
		);
	}
	const servers = [];
	for (const image of [...args, digest]) {
		interrupted.signal.throwIfAborted();
		servers.push({ image, backend, base: await start(image, settings, storage), expected: 0 });
	}
	await run(servers, mercure);
}

const containers: string[] = [];
const credentials = (await Bun.$`mktemp`.text()).trim();
async function compare(storage?: Storage) {
	try {
		await launch(false, storage);
		// Isolate token issuance so mutation timings never include hub delivery.
		if (apiMode) await launch(true, storage);
	} finally {
		if (containers.length) await localDocker("rm", "-f", ...containers);
	}
}
try {
	if (backend === "postgres") {
		const network = await localDocker("network", "create", `ziptwig-bench-${crypto.randomUUID()}`);
		try {
			await withPostgres(localDocker, async (container, password) => {
				await localDocker("network", "connect", "--alias", "storage", network, container);
				await compare({ container, password, network });
			});
		} finally {
			await localDocker("network", "rm", network);
		}
	} else await compare();
} finally {
	await Bun.file(credentials).delete();
}
