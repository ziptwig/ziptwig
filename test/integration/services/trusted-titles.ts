import { equal } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, localDocker, withReference } from "../../support/harness/reference";

const image =
	"dunglas/mercure:v1.1.9@sha256:c897b2a65b8069a0fdd1c2c6b28da3fc027bf161fa32caafb07ce77514d9d30b";
const html = "text/html; charset=UTF-8";
const cases: {
	name: string;
	body?: string | Uint8Array;
	contentType?: string;
	title: string | null;
	reference?: { title: string | null; reason: string };
}[] = [
	{
		name: "latin1",
		body: Uint8Array.from("<title>Caf\xe9 \x80</title>", (byte) => byte.charCodeAt(0)),
		contentType: "text/html; charset=ISO-8859-1",
		title: "Café \u0080",
	},
	{
		name: "late-meta",
		body: Uint8Array.from(
			`<title>\x80 Caf\xe9</title><meta http-equiv="Content-Type" content="text/html; charset=Windows-1252">`,
			(byte) => byte.charCodeAt(0),
		),
		contentType: "text/html",
		title: "€ Café",
	},
	{
		name: "entities",
		body: "<title>  &nbsp;&apos; &#x80; &#0; &amp;amp; &#x1F680; &copy  </title>",
		title: "\u00a0&apos; &#x80; &#0; &amp; 🚀 &copy",
	},
	{
		name: "markup",
		body: '<!-- <title>Comment only</title> --><script>"<title>Script only</title>"</script><TITLE data-a=">">Actual title</TITLE >',
		title: "Actual title",
		reference: {
			title: "Comment only",
			reason: "ZipTwig tokenizes HTML rather than matching inside comments.",
		},
	},
	{
		name: "utf8-bom",
		body: "\ufeff<title>Unicode 🚀</title>",
		contentType: "text/html",
		title: "Unicode 🚀",
		reference: {
			title: null,
			reason: "ZipTwig recognizes an explicit Unicode byte-order mark without a header or meta charset.",
		},
	},
	{ name: "unclosed", body: "<title>Incomplete", title: null },
	{ name: "redirect", title: "€ Café" },
];

const links = "/rest/v3/short-urls";
const link = z.object({ longUrl: z.string(), title: z.string().nullable() });

async function collect(base: URL, origin: string, key: string, reference: boolean) {
	const titles: (string | null)[] = [];
	for (const fixture of cases) {
		const longUrl = `${origin}/${fixture.name}`;
		const response = await fetch(new URL(links, base), {
			method: "POST",
			headers: { "X-Api-Key": key, "Content-Type": "application/json" },
			body: JSON.stringify({ customSlug: fixture.name, longUrl }),
			proxy: false,
			redirect: "manual",
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
		});
		equal(response.status, 200, `${fixture.name}: create status`);
		const observed = link.parse(await response.json());
		equal(observed.longUrl, longUrl);
		const expected = reference && fixture.reference ? fixture.reference.title : fixture.title;
		equal(observed.title, expected, `${reference ? "Shlink" : "ZipTwig"}: ${fixture.name}`);
		titles.push(observed.title);
	}
	return titles;
}

export async function compareTrustedTitles() {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-trusted-titles-"));
	try {
		const pages = cases.filter(({ body }) => body !== undefined);
		const caddy = `{
	admin off
}
http://:8080 {
	redir /redirect /late-meta 307
${pages.map(({ name, contentType }) => `	header /${name} Content-Type "${contentType ?? html}"`).join("\n")}
	root * /fixture
	file_server
}
`;
		await Promise.all([
			Bun.write(join(dir, "Caddyfile"), caddy),
			...pages.map(({ name, body }) => Bun.write(join(dir, name), body ?? "")),
		]);
		const network = await localDocker(
			"network",
			"create",
			"--opt",
			"com.docker.network.bridge.enable_ip_masquerade=false",
			`ziptwig-titles-${crypto.randomUUID()}`,
		);
		try {
			const hostname = "title-fixture.test";
			const container = await localDocker(
				"run",
				"--pull=never",
				"--rm",
				"-d",
				"--network",
				network,
				"--network-alias",
				hostname,
				"-p",
				"127.0.0.1::8080",
				"--mount",
				`type=bind,src=${dir},dst=/fixture,readonly`,
				"--entrypoint",
				"caddy",
				image,
				"run",
				"--config",
				"/fixture/Caddyfile",
				"--adapter",
				"caddyfile",
			);
			try {
				const address = await localDocker("port", container, "8080/tcp");
				if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Title fixture is not loopback-bound");
				const origin = `http://${address}`;
				const key = crypto.randomUUID();
				const referenceArgs = [
					"--network",
					network,
					"-e",
					"AUTO_RESOLVE_TITLES=true",
					"-e",
					"SKIP_INITIAL_GEOLITE_DOWNLOAD=true",
				];
				const nativeEnv = {
					API_KEY: key,
					PORT: "0",
					SQLITE_PATH: ":memory:",
					AUTO_RESOLVE_TITLES: "true",
					TITLE_ALLOWED_ORIGINS: origin,
					TITLE_ALLOW_LOOPBACK: "true",
				};
				return await withReference(key, referenceArgs, (base) =>
					withServer(dir, nativeEnv, async (native) => {
						const [shlink, ziptwig] = await Promise.all([
							collect(base, `http://${hostname}:8080`, key, true),
							collect(native, origin, key, false),
						]);
						return cases.map(({ name, reference }, index) => ({
							name,
							shlink: shlink[index],
							ziptwig: ziptwig[index],
							difference: reference?.reason,
						}));
					}),
				);
			} finally {
				await localDocker("rm", "-f", container);
			}
		} finally {
			await localDocker("network", "rm", network);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) console.log(JSON.stringify(await compareTrustedTitles(), null, 2));
