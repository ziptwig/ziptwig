import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { z } from "zod";
import { withServiceFixture } from "../../integration/services/fixture";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, withReference } from "../../support/harness/reference";

const links = "/rest/v3/short-urls";
const origin = "https://go.test";
const ui = "https://ui.test";
const key = crypto.randomUUID();
const native = { API_KEY: key, DEFAULT_ORIGIN: origin, PORT: "0", SQLITE_PATH: ":memory:" };
const link = z.object({
	shortUrl: z.string(),
	title: z.string().nullable(),
	visitsSummary: z.object({ total: z.number() }),
});
function client(base: URL) {
	return async (path: string, method = "GET", status = 200, data?: unknown, browser?: string) => {
		const headers = new Headers({ Host: "go.test", "User-Agent": "ZipTwig-Profile" });
		if (path.includes("/rest/") && method !== "OPTIONS") headers.set("X-Api-Key", key);
		if (browser) headers.set("Origin", browser);
		if (data) headers.set("Content-Type", "application/json");
		if (method === "OPTIONS") {
			headers.set("Access-Control-Request-Headers", "X-Api-Key, Content-Type");
			headers.set("Access-Control-Request-Method", "POST");
		}
		const response = await fetch(new URL(path, base), {
			headers,
			method,
			body: JSON.stringify(data),
			proxy: false,
			redirect: "manual",
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		});
		equal(response.status, status, `${method} ${path}: expected ${status}, received ${response.status}`);
		return response;
	};
}

async function defaults(base: URL, http: string, reference: boolean, aligned: boolean) {
	const send = client(base);
	const title = async (slug: string) => {
		const longUrl = `${http}/${slug}`;
		const response = await send(links, "POST", 200, { customSlug: slug, longUrl });
		const result = link.parse(await response.json());
		equal(result.shortUrl, `${origin}/${slug}`);
		return result.title;
	};
	const earlyTitle = await title("http-title");
	const lateTitle = await title("late-title");
	equal(earlyTitle, reference || aligned ? "HTTP & HTML" : null);
	equal(lateTitle, reference ? "Late" : null);
	for (let visit = 0; visit < 15; visit++) {
		const response = await send("/http-title", "GET", 302);
		equal(response.headers.get("location"), `${http}/http-title`);
		await response.body?.cancel();
	}
	const path = `${links}/http-title`;
	const total = link.parse(await (await send(path)).json()).visitsSummary.total;
	equal(total, 15);
	const deletion = await send(path, "DELETE", reference || aligned ? 204 : 422);
	if (deletion.status === 422) {
		z.object({ threshold: z.literal(15), shortCode: z.literal("http-title") }).parse(
			await deletion.json(),
		);
		const saved = link.parse(await (await send(path)).json());
		equal(saved.visitsSummary.total, total);
	} else await (await send(path, "GET", 404)).body?.cancel();
	return { earlyTitle, lateTitle, total, deleteStatus: deletion.status };
}

async function mounted(base: URL, mount: string, reflected: boolean) {
	const send = client(base);
	const cors = [];
	for (const browser of [ui, "https://other.test", "https://ui.test.invalid", undefined]) {
		for (const method of ["OPTIONS", "GET"]) {
			const response = await send(
				`${mount}${links}`,
				method,
				method === "OPTIONS" ? 204 : 200,
				undefined,
				browser,
			);
			const observed = Object.fromEntries(
				[...response.headers].filter(([name]) => name.startsWith("access-control-") || name === "allow"),
			);
			equal(
				observed["access-control-allow-origin"] ?? null,
				browser && (reflected || !browser.endsWith(".invalid")) ? browser : null,
			);
			cors.push(observed);
			await response.body?.cancel();
		}
	}
	const slug = "mounted";
	const created = await send(`${mount}${links}`, "POST", 200, {
		customSlug: slug,
		longUrl: "https://dest.test/p",
		crawlable: true,
	});
	const shortUrl = link.parse(await created.json()).shortUrl;
	equal(shortUrl, `${origin}${mount}/${slug}`);
	const location = (await send(`${mount}/${slug}?a=1`, "GET", 302)).headers.get("location");
	equal(location, "https://dest.test/p?a=1");
	const pixel = await send(`${mount}/${slug}/track`);
	equal(pixel.headers.get("Content-Type"), "image/gif");
	const bytes = Bun.SHA256.hash(await pixel.arrayBuffer(), "hex");
	const robots = await (await send(`${mount}/robots.txt`)).text();
	ok(robots.includes("Allow: /mounted"));
	const visits = z
		.object({ visits: z.object({ data: z.array(z.object({ visitedUrl: z.string() })) }) })
		.parse(await (await send(`${mount}${links}/${slug}/visits`)).json());
	const paths = visits.visits.data.map(({ visitedUrl }) => new URL(visitedUrl).pathname).sort();
	deepStrictEqual(paths, [`${mount}/${slug}`, `${mount}/${slug}/track`]);
	for (const outside of ["/rest/health", "/mounted", `${mount}x/rest/health`])
		await (await send(outside, "GET", 404)).body?.cancel();
	return { cors, shortUrl, location, bytes, robots, paths };
}

export async function compareDeployment() {
	type Policy = Awaited<ReturnType<typeof defaults>>;
	const profiles: ({ name: string } & (Policy | { cors: number; paths: string[] }))[] = [];
	const stock: { shlink: Policy; ziptwig: Policy }[] = [];
	await withServiceFixture(crypto.randomUUID(), async (fixture) => {
		const args = [...fixture.referenceArgs, "-e", "SKIP_INITIAL_GEOLITE_DOWNLOAD=true"];
		await withReference(key, args, async (reference) => {
			const shlink = await defaults(reference, fixture.referenceHttp, true, false);
			await withServer(fixture.dir, native, async (base) => {
				stock.push({ shlink, ziptwig: await defaults(base, fixture.http, false, false) });
			});
			await withServer(
				fixture.dir,
				{
					...native,
					TITLE_ALLOWED_ORIGINS: fixture.http,
					TITLE_ALLOW_LOOPBACK: "true",
					AUTO_RESOLVE_TITLES: "true",
					DELETE_SHORT_URL_THRESHOLD: "",
				},
				async (base) => {
					const aligned = await defaults(base, fixture.http, false, true);
					deepStrictEqual(aligned, { ...shlink, lateTitle: null });
					profiles.push({ name: "trusted-origin-no-delete-threshold", ...aligned });
				},
			);
		});
		for (const reflected of [false, true]) {
			const options = {
				BASE_PATH: "/go",
				CORS_ALLOW_ORIGIN: reflected ? "<origin>" : `${ui},https://other.test`,
				CORS_ALLOW_CREDENTIALS: String(!reflected),
				CORS_MAX_AGE: "91",
				AUTO_RESOLVE_TITLES: "false",
			};
			const extra = Object.entries(options).flatMap(([name, value]) => ["-e", `${name}=${value}`]);
			await withReference(key, [...args, ...extra], async (reference) => {
				await withServer(fixture.dir, { ...native, ...options }, async (base) => {
					const [expected, actual] = await Promise.all(
						[reference, base].map((target) => mounted(target, options.BASE_PATH, reflected)),
					);
					deepStrictEqual(actual, expected);
					profiles.push({
						name: reflected ? "mounted-reflection" : "mounted-credentials",
						cors: actual.cors.length,
						paths: actual.paths,
					});
				});
			});
		}
	});
	equal(stock.length, 1);
	equal(profiles.length, 3);
	return { defaults: stock[0], profiles };
}

if (import.meta.main) console.log(await compareDeployment());
