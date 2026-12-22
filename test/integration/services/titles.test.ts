import { expect, it } from "bun:test";
import { createBunTitleTransport } from "../../../src/infrastructure/bun/services/title-transport";
import { createTestClient } from "../../support/client";

const { request } = createTestClient();

const localTitleTransport = createBunTitleTransport(true);

function html(title: string, headers = { "Content-Type": "text/html; charset=UTF-8" }) {
	return new Response(`<head><title>${title}</title></head>`, { headers });
}

function fixture(fetch: (request: Request) => Response | Promise<Response>) {
	return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
}

function client(origins: string, enabled = "true", fetchTitle = localTitleTransport) {
	const options = { AUTO_RESOLVE_TITLES: enabled, TITLE_ALLOWED_ORIGINS: origins, fetchTitle };
	return async (path: string, method = "GET", data?: unknown) => {
		const response = await request(
			`/rest/v3/short-urls${path}`,
			{
				method,
				headers: {
					"X-Api-Key": "local-test-key",
					"Content-Type": "application/json",
					Authorization: "Bearer user-token",
					Cookie: "session=user-session",
					Referer: "https://go.test/private",
				},
				body: JSON.stringify(data),
			},
			options,
		);
		expect(response.status).toBe(200);
		return response.json();
	};
}

it("stores resolved titles from create and shorten, without forwarding credentials", async () => {
	const received: Request[] = [];
	using pages = fixture((req) => {
		received.push(req);
		if (new URL(req.url).pathname === "/start") {
			return new Response(null, {
				status: 302,
				headers: { Location: "/page", "Set-Cookie": "upstream=session" },
			});
		}
		return html("  News &amp; &#x1f680; &copy;  ");
	});
	const api = client(pages.url.origin);
	const longUrl = new URL("/start?destination=1", pages.url).href;
	const created = await api("", "POST", { longUrl, customSlug: "auto", title: null });
	expect(created).toMatchObject({ title: "News & 🚀 ©", longUrl });
	expect(await api("/auto")).toMatchObject({ title: "News & 🚀 ©" });
	expect(await api("", "POST", { longUrl, findIfExists: true })).toMatchObject({ shortCode: "auto" });
	const query = new URLSearchParams({ apiKey: "local-test-key", longUrl });
	expect(await api(`/shorten?${query}`)).toMatchObject({ title: "News & 🚀 ©", longUrl });
	expect(received.map((req) => new URL(req.url).pathname)).toEqual([
		"/start",
		"/page",
		"/start",
		"/page",
	]);
	for (const req of received) {
		expect(req.method).toBe("GET");
		for (const name of ["Authorization", "Cookie", "X-Api-Key", "Referer"]) {
			expect(req.headers.has(name)).toBe(false);
		}
		expect(new URL(req.url).searchParams.has("apiKey")).toBe(false);
	}
});

it("honors explicit titles, resolves destination edits, and retains titles when lookup fails", async () => {
	const hits: string[] = [];
	using pages = fixture((req) => {
		const { pathname } = new URL(req.url);
		hits.push(pathname);
		if (pathname === "/failed") return new Response("error", { status: 500 });
		return new Response("<title>Replacement</title><meta charset=UTF-8>", {
			headers: { "Content-Type": "text/html" },
		});
	});
	const api = client(pages.url.origin);
	const longUrl = (page: string) => new URL(page, pages.url).href;
	const path = "/edit-title";
	expect(
		await api("", "POST", {
			longUrl: longUrl("/initial"),
			customSlug: "edit-title",
			title: "Manual",
			maxVisits: 15,
		}),
	).toMatchObject({ title: "Manual" });
	expect(await api(path, "PATCH", { longUrl: longUrl("/new") })).toMatchObject({
		title: "Replacement",
		meta: { maxVisits: null },
	});
	expect(await api(path, "PATCH", { longUrl: longUrl("/failed") })).toMatchObject({
		longUrl: longUrl("/failed"),
		title: "Replacement",
	});
	expect(await api(path, "PATCH", { longUrl: longUrl("/manual"), title: "Override" })).toMatchObject({
		title: "Override",
	});
	expect(await api(path, "PATCH", { longUrl: longUrl("/clear"), title: null })).toMatchObject({
		title: null,
	});
	expect(hits).toEqual(["/new", "/failed"]);
});

it("checks the exact allowlisted origins on every hop and rejects URL credentials", async () => {
	let forbidden = 0;
	using other = fixture(() => {
		forbidden++;
		return html("Unexpected");
	});
	const hits: string[] = [];
	using pages = fixture((req) => {
		const { pathname } = new URL(req.url);
		hits.push(pathname);
		if (pathname === "/credential") {
			const target = new URL(other.url);
			target.username = "user";
			return new Response(null, { status: 303, headers: { Location: target.href } });
		}
		return Response.redirect(other.url.href);
	});
	const save = async (longUrl: string, origins: string, enabled?: string) =>
		expect(await client(origins, enabled)("", "POST", { longUrl })).toMatchObject({
			longUrl,
			title: null,
		});
	await save(pages.url.href, pages.url.origin, "false");
	await save(pages.url.href, `${pages.url.origin}/not-an-origin`);
	await save(other.url.href, pages.url.origin);
	await save(pages.url.href.replace("://", "://user:password@"), pages.url.origin);
	await save(pages.url.href, ` ${pages.url.origin} , ${other.url.origin}/ignored `);
	expect(hits).toEqual(["/"]);
	expect(forbidden).toBe(0);
	const allowed = client(`${pages.url.origin}, ${other.url.origin}`);
	expect(await allowed("", "POST", { longUrl: new URL("/credential", pages.url).href })).toMatchObject({
		title: null,
	});
	expect(await allowed("", "POST", { longUrl: pages.url.href })).toMatchObject({
		title: "Unexpected",
	});
	expect(forbidden).toBe(1);
});

it("blocks named private targets on first requests and redirects", async () => {
	const hits: string[] = [];
	using pages = fixture((request) => {
		const url = new URL(request.url);
		hits.push(url.pathname);
		if (url.pathname === "/redirect") {
			url.hostname = "localhost";
			url.pathname = "/not-allowed";
			return Response.redirect(url.href, 307);
		}
		return html("Local service");
	});
	const alias = new URL(pages.url);
	alias.hostname = "localhost";
	const api = client(`${pages.url.origin},${alias.origin}`);
	expect(await api("", "POST", { longUrl: alias.href })).toMatchObject({ title: null });
	expect(await api("", "POST", { longUrl: new URL("/redirect", pages.url).href })).toMatchObject({
		title: null,
	});
	expect(await api("", "POST", { longUrl: pages.url.href })).toMatchObject({ title: "Local service" });
	expect(hits).toEqual(["/redirect", "/"]);
});

it("saves links without fetching from a local origin when only the origin is configured", async () => {
	let hits = 0;
	using pages = fixture(() => {
		hits++;
		return html("Local");
	});
	const api = client(pages.url.origin, "true", createBunTitleTransport());
	expect(await api("", "POST", { longUrl: pages.url.href })).toMatchObject({ title: null });
	expect(hits).toBe(0);
});

it("does not start another outbound lookup while the title budget is occupied", async () => {
	const ready = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let hits = 0;
	using pages = fixture(async (req) => {
		if (++hits === 8) ready.resolve();
		if (new URL(req.url).pathname === "/extra") return html("Over budget");
		await release.promise;
		return html("Local");
	});
	const api = client(pages.url.origin);
	const pending = Array.from({ length: 8 }, (_, index) =>
		api("", "POST", { longUrl: new URL(`/${index}`, pages.url).href }),
	);
	try {
		await ready.promise;
		const extra = new URL("/extra", pages.url).href;
		expect(await api("", "POST", { longUrl: extra })).toMatchObject({ longUrl: extra, title: null });
		expect(hits).toBe(8);
	} finally {
		release.resolve();
		await Promise.allSettled(pending);
	}
	for (const saved of await Promise.all(pending)) expect(saved).toMatchObject({ title: "Local" });
}, 2500);

it("does not fetch an edited destination for an inaccessible link", async () => {
	let hits = 0;
	using pages = fixture(() => {
		hits++;
		return html("Unexpected");
	});
	const options = {
		AUTO_RESOLVE_TITLES: "true",
		TITLE_ALLOWED_ORIGINS: pages.url.origin,
		fetchTitle: localTitleTransport,
	};
	const response = await request(
		"/rest/v3/short-urls/missing",
		{
			method: "PATCH",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body: JSON.stringify({ longUrl: pages.url.href }),
		},
		options,
	);
	expect(response.status).toBe(404);
	expect(hits).toBe(0);
});

it("does not consume unbounded title responses or accept non-HTML or failed lookups", async () => {
	let loop = 0;
	using pages = fixture((req) => {
		const { pathname } = new URL(req.url);
		switch (pathname) {
			case "/loop":
				loop++;
				return Response.redirect(req.url);
			case "/large":
				return new Response(`${" ".repeat(256 * 1024)}<title>Too late</title>`, {
					headers: { "Content-Type": "text/html; charset=utf-8" },
				});
			case "/not-html":
				return html("Not HTML", { "Content-Type": "text/plain; charset=UTF-8" });
			case "/unspecified":
				return html("Unknown charset", { "Content-Type": "text/html" });
			default:
				// Headers are sent, but the stream never finishes reading the title.
				return new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(Uint8Array.of(0x3c));
						},
					}),
					{ headers: { "Content-Type": "text/html; charset=UTF-8" } },
				);
		}
	});
	const api = client(pages.url.origin);
	const paths = ["/loop", "/large", "/not-html", "/unspecified", "/slow"];
	await Promise.all(
		paths.map(async (path) => {
			const longUrl = new URL(path, pages.url).href;
			expect(await api("", "POST", { longUrl })).toMatchObject({ longUrl, title: null });
		}),
	);
	expect(loop).toBeGreaterThan(0);
	expect(loop).toBeLessThanOrEqual(16);
}, 4500);
