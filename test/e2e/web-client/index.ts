import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { hubPath, withServiceFixture } from "../../integration/services/fixture";
import { withServer } from "../../support/harness/fixtures";
import {
	connect,
	destinations,
	exerciseAdmin,
	exerciseRestricted,
	finishAdmin,
	linkPath,
	rest,
	slug,
	timeout,
} from "./journeys";

const releases = {
	"4.9.1": "1d09c045609956215b2fbccc494bc2071d98d22c7436c08fe945cf81ca5f0656",
	"4.9.0": "05b6dfbb6fba2f38bb2db05b08e4d2e7c4692af391a65d4b756bb29058a207a1",
	"4.8.1": "85c96539fd609ef80ea7d366cced743a1c0af1d9987d9f8d4517e969d519a120",
};
type Release = keyof typeof releases;

async function unpack(cwd: string, release: Release, archive?: string) {
	const bundle = `shlink-web-client_${release}_dist`;
	const releaseUrl = `https://github.com/getshlink/shlink-web-client/releases/download/v${release}/${bundle}.zip`;
	const source = archive
		? Bun.file(archive)
		: await fetch(releaseUrl, { signal: AbortSignal.timeout(60000), credentials: "omit" });
	if (source instanceof Response && !source.ok)
		throw new Error(`Web Client ${release}: HTTP ${source.status}`);
	const bytes = await source.bytes();
	assert.equal(
		createHash("sha256").update(bytes).digest("hex"),
		releases[release],
		"Release ZIP digest",
	);
	// Extract the verified copy, not a separately opened external file.
	const verified = join(cwd, `${bundle}.zip`);
	await Bun.write(verified, bytes);
	const unzip = Bun.spawn(["unzip", "-q", verified, "-d", cwd], {
		stdout: "inherit",
		stderr: "inherit",
	});
	assert.equal(await unzip.exited, 0, "Could not extract official Web Client release");
	return join(cwd, bundle);
}

async function serveClient(root: string, fixture: { dir: string; ca: string; https: string }) {
	const cert = await Bun.file(join(fixture.dir, "server.pem")).text();
	const spki = createHash("sha256")
		.update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" }))
		.digest("base64");
	const web = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls: { cert, key: Bun.file(join(fixture.dir, "server.key")) },
		async fetch(request, server) {
			const url = new URL(request.url);
			const origin = request.headers.get("origin");
			if (
				url.origin !== server.url.origin ||
				request.headers.get("host") !== server.url.host ||
				(origin && origin !== server.url.origin)
			) {
				return new Response(null, { status: 403 });
			}
			const { pathname } = url;
			if (pathname === hubPath && (request.method === "GET" || request.method === "POST")) {
				// The shared hub has no browser CORS configuration. Relay this exact path on the
				// Web Client origin, keeping real hub authorization and the live stream intact.
				server.timeout(request, 0);
				const headers = new Headers({ Host: url.host });
				for (const name of ["Authorization", "Content-Type", "Last-Event-ID"]) {
					const value = request.headers.get(name);
					if (value !== null) headers.set(name, value);
				}
				const upstream = await fetch(new URL(hubPath + url.search, fixture.https), {
					method: request.method,
					headers,
					body: request.body,
					signal: request.signal,
					tls: { ca: fixture.ca, rejectUnauthorized: true },
					proxy: false,
					redirect: "error",
				});
				return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
			}
			if (request.method !== "GET" && request.method !== "HEAD")
				return new Response(null, { status: 405 });
			const destination = destinations[pathname];
			if (destination) {
				return new Response(`<h1>${destination}</h1>`, {
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			}
			if (/^\/(?:assets\/|icons\/|favicon\.|manifest\.json$|service-worker\.js$)/.test(pathname)) {
				return new Response(Bun.file(join(root, pathname)));
			}
			return request.headers.get("accept")?.includes("text/html")
				? new Response(Bun.file(join(root, "index.html")))
				: new Response(null, { status: 404 });
		},
	});
	return { web, spki };
}

async function exerciseClient(
	web: URL,
	api: URL,
	apiKey: string,
	restrictedKey: string,
	short: URL,
	spki: string,
	mercure: "stable" | "legacy",
) {
	const executablePath = Bun.env.CHROME_EXECUTABLE_PATH;
	const browser = await chromium.launch({
		...(executablePath ? { executablePath } : { channel: "chrome" }),
		chromiumSandbox: true,
		// The HTTPS relay rejects all proxy traffic; only these loopback origins bypass it.
		proxy: { server: web.origin, bypass: `<-loopback>,${web.origin},${api.origin},${short.origin}` },
		args: [
			"--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
			"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
			`--ignore-certificate-errors-spki-list=${spki}`,
		],
	});
	const options = {
		serviceWorkers: "block",
		locale: "en-US",
		timezoneId: "UTC",
		viewport: { width: 1440, height: 1000 },
	} as const;
	try {
		const admin = rest(api, apiKey);
		const context = await browser.newContext(options);
		context.setDefaultTimeout(timeout);
		const page = await context.newPage();
		await connect(page, web, api, apiKey, "Local ZipTwig");
		const trackedVisits = await exerciseAdmin(
			page,
			web,
			short,
			admin,
			mercure === "stable" ? "match" : "topic",
		);

		const limited = await browser.newContext(options);
		try {
			limited.setDefaultTimeout(timeout);
			const restrictedPage = await limited.newPage();
			await connect(restrictedPage, web, api, restrictedKey, "Restricted ZipTwig");
			await exerciseRestricted(restrictedPage, web, short, admin, rest(api, restrictedKey));
		} finally {
			await limited.close();
		}
		await finishAdmin(page, short, web, admin);
		return trackedVisits;
	} finally {
		await browser.close();
	}
}

async function compareRelease(release: Release, archive?: string) {
	// 4.8 uses EventSource with the legacy topic selector and query token.
	const mercure = release === "4.8.1" ? "legacy" : "stable";
	console.info(`Exercising Shlink Web Client ${release} (${mercure} Mercure)`);
	const cwd = await mkdtemp(join(tmpdir(), "ziptwig-web-client-"));
	try {
		const root = await unpack(cwd, release, archive);
		const apiKey = randomUUID();
		const restrictedKey = randomUUID();
		const secret = randomBytes(32).toString("base64url");
		let trackedVisits = 0;
		await withServiceFixture(
			secret,
			async (fixture) => {
				const { web, spki } = await serveClient(root, fixture);
				try {
					const env = {
						API_KEY: apiKey,
						API_KEYS: JSON.stringify([
							{ name: "browser-owner", key: restrictedKey, authorOnly: true, noOrphanVisits: true },
						]),
						SQLITE_PATH: "web-client.sqlite",
						DEFAULT_ORIGIN: "http://default.invalid",
						DISABLE_IP_TRACKING: "true",
						MERCURE_PUBLIC_HUB_URL: web.url.origin,
						MERCURE_JWT_SECRET: secret,
						MERCURE_VERSION: mercure,
						NODE_EXTRA_CA_CERTS: fixture.caPath,
						PORT: "0",
						PATH: "",
					};
					let deletedPath = "";
					await withServer(cwd, env, async (api) => {
						const short = new URL(`http://localhost:${api.port}/${slug}`);
						deletedPath = linkPath(short);
						assert.notEqual(
							web.url.origin,
							api.origin,
							"The Web Client must use real cross-origin HTTP",
						);
						trackedVisits = await exerciseClient(
							web.url,
							api,
							apiKey,
							restrictedKey,
							short,
							spki,
							mercure,
						);
					});
					await withServer(cwd, env, async (api) => {
						assert.equal((await rest(api, apiKey)(deletedPath)).status, 404, "Delete survived restart");
					});
				} finally {
					await web.stop(true);
				}
			},
			mercure,
		).catch((error: unknown) => {
			if (!(error instanceof Error)) throw error;
			const redact = (text: string) =>
				text
					.replace(/([?&]authorization=)[^&\s"']+/gi, "$1[redacted]")
					.replaceAll(apiKey, "[redacted]")
					.replaceAll(restrictedKey, "[redacted]")
					.replaceAll(secret, "[redacted]");
			// Playwright errors can carry additional unredacted diagnostic fields.
			const safeError = new Error(redact(error.message));
			if (error.stack) safeError.stack = redact(error.stack);
			throw safeError;
		});
		return {
			release,
			mercure,
			checks: [
				"create",
				"edit",
				"rule-redirects",
				"tag-management",
				"domain-redirect",
				"analytics",
				"restricted-permissions",
				"mercure-live-visit",
				"durable-delete",
			],
			trackedVisits,
		};
	} finally {
		await rm(cwd, { force: true, recursive: true });
	}
}

export async function compareWebClients(archive: string) {
	const results = [];
	for (const release of Object.keys(releases) as Release[])
		results.push(await compareRelease(release, release === "4.9.1" ? archive : undefined));
	return results;
}

if (import.meta.main) {
	const archive = Bun.argv[2];
	if (!archive) throw new Error("Usage: bun --no-env-file test/e2e/web-client/index.ts <4.9.1 zip>");
	console.info(JSON.stringify(await compareWebClients(archive)));
}
