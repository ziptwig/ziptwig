import { expect, test } from "bun:test";
import { parse } from "../../../src/adapters/cli/console/arguments";
import type { Context } from "../../../src/adapters/cli/console/context";
import { terminal } from "../../../src/adapters/cli/console/terminal";
import { importDomains } from "../../../src/adapters/cli/import/domains";
import { management } from "../../../src/adapters/cli/management";
import app from "../../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { defaults } from "../../../src/runtime/settings";

async function withImport(
	domains: unknown,
	run: (ctx: Context, migrate: () => Promise<void>, warnings: string[]) => Promise<void>,
) {
	const sqlite = openDatabase();
	const db = localBinding(sqlite);
	const input = parse(["short-url:import", "shlink", "--quiet"]);
	const warnings: string[] = [];
	const ctx = {
		...input,
		...terminal(input),
		...management(db),
		db,
		env: {},
		error: (message: string) => warnings.push(message),
	};
	const source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			return request.method === "GET" &&
				new URL(request.url).pathname === "/rest/v3/domains" &&
				request.headers.get("X-Api-Key") === "source-only"
				? Response.json({ domains })
				: new Response(null, { status: 404 });
		},
	});
	try {
		await run(
			ctx,
			() => importDomains(ctx, `${source.url.origin}/rest/v3`, { "X-Api-Key": "source-only" }),
			warnings,
		);
	} finally {
		await source.stop(true);
		sqlite.close();
	}
}

async function location(ctx: Context, url: string) {
	const response = await app.fetch(new Request(url), {
		...defaults,
		DEFAULT_ORIGIN: ctx.origin,
		DB: ctx.db,
		API_KEY: "not-needed-for-public-redirects",
	});
	await response.body?.cancel();
	return response.headers.get("Location");
}

test("imports explicit Shlink redirects on domains without links and reports global defaults", async () => {
	await withImport(
		{
			data: [
				{
					domain: "old-default.test",
					isDefault: true,
					redirects: {
						baseUrlRedirect: "https://dest.test/default",
						regular404Redirect: null,
						invalidShortUrlRedirect: null,
					},
				},
				{
					domain: "redirect-only.test",
					isDefault: false,
					redirects: {
						baseUrlRedirect: "https://dest.test/home",
						regular404Redirect: "https://dest.test/not-found",
						invalidShortUrlRedirect: "https://dest.test/broken-link",
					},
				},
			],
			defaultRedirects: {
				baseUrlRedirect: "https://global.test/home",
				regular404Redirect: "https://global.test/not-found",
				invalidShortUrlRedirect: "https://global.test/broken-link",
			},
		},
		async (ctx, migrate, warnings) => {
			await migrate();
			expect(await location(ctx, `${ctx.origin}/`)).toBe("https://dest.test/default");
			expect(await location(ctx, `${ctx.origin}/missing`)).toBeNull();
			expect(await location(ctx, "https://redirect-only.test/")).toBe("https://dest.test/home");
			expect(await location(ctx, "https://redirect-only.test/foo/bar")).toBe(
				"https://dest.test/not-found",
			);
			expect(await location(ctx, "https://redirect-only.test/missing")).toBe(
				"https://dest.test/broken-link",
			);
			const output = warnings.join("\n");
			expect(output).toContain('DEFAULT_BASE_URL_REDIRECT: "https://global.test/home"');
			expect(output).toContain('DEFAULT_REGULAR_404_REDIRECT: "https://global.test/not-found"');
			expect(output).toContain('DEFAULT_INVALID_SHORT_URL_REDIRECT: "https://global.test/broken-link"');
		},
	);
});

test("re-imports keep configured fields and fill only unset redirects", async () => {
	await withImport(
		{
			data: [
				{
					domain: "GO.TEST",
					isDefault: false,
					redirects: {
						baseUrlRedirect: "https://source.test/home",
						regular404Redirect: null,
						invalidShortUrlRedirect: "https://source.test/broken-link",
					},
				},
			],
		},
		async (ctx, migrate, warnings) => {
			await ctx.request("PATCH", "/domains/redirects", {
				domain: "go.test",
				baseUrlRedirect: "https://local.test/home",
				regular404Redirect: "https://local.test/not-found",
			});
			await migrate();
			warnings.length = 0;
			await migrate();
			expect(await location(ctx, "https://go.test/")).toBe("https://local.test/home");
			expect(await location(ctx, "https://go.test/foo/bar")).toBe("https://local.test/not-found");
			expect(await location(ctx, "https://go.test/missing")).toBe("https://source.test/broken-link");
			expect(warnings.join("\n")).toContain('baseUrlRedirect for "go.test"');
			expect(warnings.join("\n")).not.toContain("invalidShortUrlRedirect");
		},
	);
});

test.each([
	["invalid authority", "https://not-an-authority.test/", "https://dest.test/home"],
	["unsafe redirect", "unsafe.test", "javascript:alert(1)"],
])("performs no writes when a later row has an %s", async (_label, domain, baseUrlRedirect) => {
	await withImport(
		{
			data: [
				{
					domain: "valid.test",
					isDefault: false,
					redirects: { baseUrlRedirect: "https://dest.test/home" },
				},
				{ domain, isDefault: false, redirects: { baseUrlRedirect } },
			],
		},
		async (ctx, migrate) => {
			await expect(migrate()).rejects.toThrow(/Invalid Shlink domain/);
			expect(await location(ctx, "https://valid.test/")).toBeNull();
		},
	);
});
