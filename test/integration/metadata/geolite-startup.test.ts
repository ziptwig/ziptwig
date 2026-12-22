import { expect, test } from "bun:test";
import { mkdtemp, rename, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";

const database = Bun.file(new URL("../../support/fixtures/metadata.mmdb", import.meta.url));
const archive = await new Bun.Archive(
	{ "GeoLite2-City.mmdb": await database.bytes() },
	{ compress: "gzip" },
).blob();
const runtime = Bun.env.ZIPTWIG_TEST_BINARY ? "binary" : "source";

async function installation(
	run: (dir: string, env: Record<string, string>, requests: string[]) => Promise<void>,
	response: () => Response | Promise<Response> = () => new Response(archive),
) {
	const dir = await mkdtemp(join(tmpdir(), "ziptwig-geolite-"));
	const requests: string[] = [];
	using source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			requests.push(request.url);
			return response();
		},
	});
	try {
		await run(
			dir,
			{
				PORT: "0",
				SQLITE_PATH: ":memory:",
				API_KEY: crypto.randomUUID(),
				TRUST_CF_CONNECTING_IP: "true",
				GEOLITE_LICENSE_KEY: "synthetic",
				GEOLITE_DOWNLOAD_URL: source.url.href,
			},
			requests,
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function city(base: URL, key: string) {
	const path = crypto.randomUUID();
	await (
		await fetch(new URL(path, base), { headers: { "CF-Connecting-IP": "2001:db8::7" } })
	).body?.cancel();
	const report = await fetch(new URL("rest/v3/visits/orphan", base), { headers: { "X-Api-Key": key } });
	const { visits } = z
		.object({
			visits: z.object({
				data: z.array(
					z.object({ visitedUrl: z.string(), visitLocation: z.object({ cityName: z.string() }) }),
				),
			}),
		})
		.parse(await report.json());
	return visits.data.find((item) => item.visitedUrl.endsWith(path))?.visitLocation.cityName;
}

test("adopts an atomic GeoLite replacement without restarting the HTTP server", async () => {
	await installation(async (dir, env) => {
		const path = join(dir, "city.mmdb");
		await Bun.write(path, database);
		await withServer(
			dir,
			{ ...env, GEOLITE_DB_PATH: path, GEOLITE_DOWNLOAD_URL: "", GEOLITE_LICENSE_KEY: "" },
			async (base) => {
				expect(await city(base, env.API_KEY)).toBe("Montréal");
				// Use a same-length city in this synthetic MMDB to preserve its string offsets.
				const replacement = Buffer.from(await database.arrayBuffer());
				replacement.write("Vancouver", replacement.indexOf("Montréal"));
				await Bun.write(`${path}.new`, replacement);
				await rename(`${path}.new`, path);
				const deadline = Date.now() + 3000;
				while ((await city(base, env.API_KEY)) !== "Vancouver") {
					if (Date.now() >= deadline) throw new Error("Still using the old GeoLite reader");
					await Bun.sleep(75);
				}
			},
			runtime,
		);
	});
});

test("downloads before the first visit, keeps the license off the mirror and reuses a fresh copy", async () => {
	await installation(async (dir, env, requests) => {
		for (let i = 0; i < 2; i++)
			await withServer(
				dir,
				env,
				async (base) => {
					expect(await city(base, env.API_KEY)).toBe("Montréal");
				},
				runtime,
			);
		expect(requests).toEqual([env.GEOLITE_DOWNLOAD_URL]);
	});
});

test("serves visits during deferred download and activates the reader when ready", async () => {
	const gate = Promise.withResolvers<Response>();
	try {
		await installation(
			async (dir, env) => {
				await withServer(
					dir,
					{ ...env, SKIP_INITIAL_GEOLITE_DOWNLOAD: "true" },
					async (base) => {
						expect(await city(base, env.API_KEY)).not.toBe("Montréal");
						gate.resolve(new Response(archive));
						const deadline = Date.now() + 2000;
						while ((await city(base, env.API_KEY)) !== "Montréal") {
							if (Date.now() >= deadline) throw new Error("Deferred database did not activate");
							await Bun.sleep(25);
						}
					},
					runtime,
				);
			},
			() => gate.promise,
		);
	} finally {
		gate.resolve(new Response(null, { status: 503 }));
	}
});

test("ignores a failed download and retains a stale database on failed refresh", async () => {
	await installation(
		async (dir, env, requests) => {
			await withServer(
				dir,
				env,
				async (base) => {
					expect(await city(base, env.API_KEY)).not.toBe("Montréal");
				},
				runtime,
			);
			const path = join(dir, "city.mmdb");
			await Bun.write(path, database);
			await utimes(path, 1, 1);
			await withServer(
				dir,
				{ ...env, GEOLITE_DB_PATH: path },
				async (base) => {
					expect(await city(base, env.API_KEY)).toBe("Montréal");
				},
				runtime,
			);
			expect(requests).toHaveLength(2);
		},
		() => new Response("not a database"),
	);
});

test.each(["DISABLE_TRACKING", "DISABLE_IP_TRACKING"])("does not download with %s", async (flag) => {
	await installation(async (dir, env, requests) => {
		await withServer(
			dir,
			{ ...env, [flag]: "true" },
			async (base) => {
				expect((await fetch(new URL("rest/health", base))).ok).toBe(true);
			},
			runtime,
		);
		expect(requests).toEqual([]);
	});
});
