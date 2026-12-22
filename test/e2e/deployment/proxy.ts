import { equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { postgres } from "../../../src/infrastructure/bun/database/postgres";
import { withPostgres, withServer } from "../../support/harness/fixtures";
import { localDocker } from "../../support/harness/reference";
import { probeDeployment } from "./proxy-lifecycle";

// Exercise the hosted startup paths, not the cloud control planes. The first
// process exits before the second reads its visit from the same database.
export async function compareProxy() {
	return withPostgres(localDocker, async (container, password) => {
		const address = await localDocker("port", container, "5432/tcp");
		if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected loopback PostgreSQL");
		const url = `postgres://postgres:${password}@${address}/postgres`;
		const db = postgres(url, 1);
		try {
			await db.migrate();
		} finally {
			await db.close();
		}
		return proxyProfiles(url);
	});
}

// A real HTTP hop with a fixed upstream. Never resolve a client-controlled URL.
async function proxyProfiles(database: string) {
	const cwd = await mkdtemp(join(tmpdir(), "ziptwig-proxy-"));
	const key = crypto.randomUUID();
	const mount = "/go";
	const visitor = "192.0.2.19";
	const env = {
		API_KEY: key,
		BASE_PATH: mount,
		DEFAULT_ORIGIN: "https://go.test",
		PORT: "0",
		DATABASE_URL: database,
	};
	const profiles: {
		entry: "lambda-binary" | "vercel-source";
		trust: boolean;
		address: string;
		lifecycle: Awaited<ReturnType<typeof probeDeployment>>;
	}[] = [];
	try {
		for (const trust of [false, true]) {
			const entry = trust ? "vercel-source" : "lambda-binary";
			const settings = {
				...env,
				TRUST_CF_CONNECTING_IP: String(trust),
				...(trust ? { VERCEL: "1" } : { AWS_LAMBDA_FUNCTION_NAME: "fixture" }),
			};
			await withServer(
				cwd,
				settings,
				async (base) => {
					const proxy = Bun.serve({
						port: 0,
						hostname: "127.0.0.1",
						fetch(req) {
							const url = new URL(req.url);
							const headers = new Headers({ Host: "go.test", "CF-Connecting-IP": visitor });
							for (const name of ["X-Api-Key", "Content-Type", "X-Request-Id"]) {
								const value = req.headers.get(name);
								if (value) headers.set(name, value);
							}
							return fetch(`${base.origin}${url.pathname}${url.search}`, {
								method: req.method,
								headers,
								body: req.body,
								proxy: false,
								redirect: "manual",
								signal: AbortSignal.timeout(5000),
							});
						},
					});
					try {
						const root = new URL(mount, proxy.url);
						const lifecycle = await probeDeployment(root, key);
						const path = `${root}/rest/v3/short-urls`;
						async function write(suffix: string, method: string, data: object) {
							const response = await fetch(path + suffix, {
								method,
								headers: { "X-Api-Key": key, "Content-Type": "application/json" },
								body: JSON.stringify(data),
								proxy: false,
								redirect: "error",
								signal: AbortSignal.timeout(5000),
							});
							equal(response.status, 200);
							await response.body?.cancel();
						}
						if (trust) {
							const previous = await fetch(`${path}/first-peer`, {
								headers: { "X-Api-Key": key },
								proxy: false,
								redirect: "error",
								signal: AbortSignal.timeout(5000),
							});
							equal(previous.status, 200);
							z.object({ visitsSummary: z.object({ total: z.literal(1) }) }).parse(
								await previous.json(),
							);
						}
						const customSlug = trust ? "second-peer" : "first-peer";
						await write("", "POST", { customSlug, longUrl: "https://dest.test/unknown" });
						await write(`/${customSlug}/redirect-rules`, "PATCH", {
							redirectRules: [visitor, "127.0.0.1", "192.0.2.1"].map((ip) => ({
								longUrl: `https://dest.test/${ip}`,
								conditions: [{ type: "ip-address", matchValue: ip }],
							})),
						});
						const requestId = crypto.randomUUID();
						const response = await fetch(`${root}/${customSlug}?item=a%2Bb`, {
							headers: {
								"CF-Connecting-IP": "192.0.2.1",
								"X-Forwarded-For": "192.0.2.1",
								"X-Forwarded-Host": "evil.invalid",
								"X-Request-Id": requestId,
							},
							redirect: "manual",
							proxy: false,
							signal: AbortSignal.timeout(5000),
						});
						await response.body?.cancel();
						equal(response.status, 302);
						equal(response.headers.get("X-Request-Id"), requestId);
						const address = trust ? visitor : "127.0.0.1";
						equal(response.headers.get("location"), `https://dest.test/${address}?item=a%2Bb`);
						profiles.push({ entry, trust, address, lifecycle });
					} finally {
						await proxy.stop(true);
					}
				},
				trust ? "source" : "binary",
			);
		}
		return profiles;
	} finally {
		await rm(cwd, { force: true, recursive: true });
	}
}

if (import.meta.main) console.info(await compareProxy());
