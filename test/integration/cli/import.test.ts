import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "../../../src/adapters/cli/console/arguments";
import { terminal } from "../../../src/adapters/cli/console/terminal";
import { importLinks } from "../../../src/adapters/cli/import/command";
import { management } from "../../../src/adapters/cli/management";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";

function install(source: string, ...answers: string[]) {
	const sqlite = openDatabase();
	const db = localBinding(sqlite);
	const input = parse(["short-url:import", source, "--quiet"]);
	const ctx = {
		...input,
		...terminal(input),
		...management(db),
		db,
		env: {},
		ask: async () => answers.shift() ?? "",
		confirm: async () => answers.shift() === "yes",
	};
	return { ctx, sqlite };
}
test("CSV preserves quoted titles, pipe tags and existing slug on collision", async () => {
	const dir = mkdtempSync(join(tmpdir(), "zt-import-"));
	const path = join(dir, "in.csv");
	const { ctx, sqlite } = install("csv", path, ",", "no");
	try {
		await Bun.write(
			path,
			'Long URL,Short Code,Title,Tags\nhttps://example.org/a,one,"A, B",red|blue\nhttps://example.org/b,one,Other,green\n',
		);
		await importLinks(ctx);
		expect(await ctx.request("GET", "/short-urls/one")).toMatchObject({
			title: "A, B",
			longUrl: "https://example.org/a",
			tags: ["blue", "red"],
		});
	} finally {
		sqlite.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
test("Shlink imports linked and orphan history without reversing visit order", async () => {
	let added = false;
	const source = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			if (req.headers.get("x-api-key") !== "source-only") return new Response(null, { status: 401 });
			const url = new URL(req.url);
			const n = Number(url.searchParams.get("page"));
			if (url.pathname === "/rest/v3/short-urls")
				return Response.json({
					shortUrls: {
						data: [
							{
								shortCode: "old",
								longUrl: "https://example.org/old",
								hasRedirectRules: false,
								dateCreated: "2022-01-01T10:00:00Z",
							},
						],
						pagination: { pagesCount: 1 },
					},
				});
			const orphan = url.pathname === "/rest/v3/visits/orphan";
			return Response.json({
				visits: {
					pagination: { pagesCount: orphan ? 1 : 2 },
					data: [
						...(added && n === 1
							? [
									{
										date: "2023-01-01T10:00:00Z",
										referer: "same-second",
										userAgent: "Googlebot",
										potentialBot: false,
										visitedUrl: "https://example.org/old?source=new",
										redirectUrl: "https://example.org/new",
										type: orphan ? "regular_404" : null,
									},
								]
							: []),
						{
							date: "2023-01-01T10:00:00Z",
							referer: `page${n}`,
							visitedUrl: "https://example.org/old",
							type: orphan ? "regular_404" : null,
						},
					],
				},
			});
		},
	});
	const answers = ["yes", "yes", source.url.origin, "source-only"];
	const { ctx, sqlite } = install("shlink", ...answers, ...answers, ...answers);
	try {
		await importLinks(ctx);
		expect(await ctx.request("GET", "/short-urls/old/visits")).toMatchObject({
			visits: { data: [{ referer: "page1" }, { referer: "page2" }] },
		});
		expect(await ctx.request("GET", "/visits/orphan")).toMatchObject({
			visits: { data: [{ type: "regular_404" }] },
		});
		added = true;
		await importLinks(ctx);
		await importLinks(ctx);
		for (const path of ["/short-urls/old/visits", "/visits/orphan"]) {
			expect(await ctx.request("GET", path)).toMatchObject({
				visits: {
					data: [
						{
							referer: "same-second",
							potentialBot: false,
							visitedUrl: "https://example.org/old?source=new",
							redirectUrl: "https://example.org/new",
						},
						{ referer: "page1" },
						...(path === "/visits/orphan" ? [] : [{ referer: "page2" }]),
					],
				},
			});
		}
	} finally {
		source.stop(true);
		sqlite.close();
	}
});
