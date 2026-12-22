import { expect, test } from "bun:test";
import { z } from "zod";
import { shlink, specSha256 } from "../../../contract/drift.json";

async function get(url: string) {
	const response = await fetch(url, {
		headers: { "User-Agent": "ZipTwig-compatibility" },
		redirect: "error",
		credentials: "omit",
		signal: AbortSignal.timeout(20000),
	});
	if (!response.ok) throw new Error(`Upstream check failed for ${url}: HTTP ${response.status}`);
	return response;
}

test.if(Bun.env.ZIPTWIG_UPSTREAM === "1")(
	"published release and API match reviewed pins",
	async () => {
		const [release, spec] = await Promise.all([
			get("https://api.github.com/repositories/55801807/releases/latest"),
			get(
				`https://raw.githubusercontent.com/getshlink/shlink-open-api-specs/main/specs/v${shlink}/open-api-spec.json`,
			),
		]);
		const { tag_name: latest } = z
			.object({ tag_name: z.string().regex(/^v[\w.-]+$/) })
			.parse(await release.json());
		const hash = Bun.SHA256.hash(await spec.bytes(), "hex");
		console.info({ pinned: `v${shlink}`, latest, specSha256: hash });
		expect(latest).toBe(`v${shlink}`);
		expect(hash).toBe(specSha256);
	},
	45000,
);
