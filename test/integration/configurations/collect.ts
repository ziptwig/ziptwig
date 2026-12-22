import { configurationClient } from "./client";
import { collectLinks } from "./links";
import type { Profile } from "./profiles";
import { collectRedirects } from "./redirects";
import { collectVisits } from "./visits";

type Credential = { name: string; key: string };

export async function collect(
	base: URL,
	profile: Profile,
	apiKey: string,
	keys: Credential[],
	side: "shlink" | "ziptwig",
) {
	const client = configurationClient(base, profile, apiKey, side === "shlink" ? "Shlink" : "ZipTwig");
	const scopeKey = (name: string) => {
		const credential = keys.find((key) => key.name === name);
		if (!credential) throw new Error(`Missing ${name} fixture credential`);
		return credential.key;
	};
	const author = scopeKey("author");
	const team = scopeKey("domain");
	const noOrphans = scopeKey("no-orphans");
	await collectLinks(client, author, team);
	const redirects = await collectRedirects(client, profile, team, side);
	const parity = await collectVisits(client, profile, { apiKey, author, team, noOrphans }, redirects);
	return { parity, bodySafety: redirects.bodySafety };
}
