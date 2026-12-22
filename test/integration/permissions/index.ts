import { ok } from "node:assert/strict";
import { withServer } from "../../support/harness/fixtures";
import { withReference } from "../../support/harness/reference";
import { hubPath, withServiceFixture } from "../services/fixture";
import { credentials } from "./credentials";
import { issueKeys, seedMatrix } from "./fixtures";
import { client, type MatrixEvidence, matrix } from "./matrix";
import { type MercureEvidence, mercure } from "./mercure";
import { origin, scopedHost } from "./model";
import { mutate } from "./mutations";
import { type SequenceEvidence, seeds, sequence } from "./sequence";
import { visibility } from "./visibility";

export interface PermissionEvidence {
	matrix: MatrixEvidence;
	roles: string[];
	seededLinks: number;
	sequences: SequenceEvidence[];
	mercure: MercureEvidence;
}

export async function comparePermissions(): Promise<PermissionEvidence> {
	const primary = crypto.randomUUID();
	const secret = `${crypto.randomUUID()}${crypto.randomUUID()}`;
	let evidence: PermissionEvidence | undefined;
	await withServiceFixture(secret, async (fixture) => {
		const shared = {
			AUTO_RESOLVE_TITLES: "false",
			DISABLE_IP_TRACKING: "true",
			MERCURE_PUBLIC_HUB_URL: fixture.https,
			MERCURE_JWT_SECRET: secret,
			MERCURE_VERSION: "stable",
			REAL_TIME_UPDATES_TOPICS: "NEW_SHORT_URL_VISIT",
		};
		const args = [
			...fixture.referenceArgs,
			...Object.entries({
				...shared,
				SKIP_INITIAL_GEOLITE_DOWNLOAD: "true",
				MERCURE_INTERNAL_HUB_URL: fixture.referenceHttps,
			}).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
		];
		await withReference(primary, args, async (referenceUrl, container) => {
			const { roles, expired, disabled } = await issueKeys(container);
			const issued = [...roles, ...expired, disabled];
			await withServer(
				fixture.dir,
				{
					...shared,
					NODE_EXTRA_CA_CERTS: fixture.caPath,
					API_KEY: primary,
					API_KEYS: JSON.stringify(issued),
					DEFAULT_ORIGIN: origin,
					PORT: "0",
					SQLITE_PATH: "permissions.sqlite",
					PATH: "",
				},
				async (nativeUrl) => {
					const secrets = [primary, secret, ...issued.map(({ key }) => key)];
					const reference = client("Shlink", referenceUrl, primary, secrets);
					const native = client("ZipTwig", nativeUrl, primary, secrets);
					const m = matrix(reference, native);
					for (const actor of roles.filter(({ domain }) => domain)) {
						await m.compare(
							`${actor.name} domain report before owning links`,
							`/domains/${scopedHost}/visits`,
							actor.authorOnly ? 404 : 200,
							{ key: actor.key },
						);
					}
					const seeded = await seedMatrix(m, roles);
					for (const actor of roles) await visibility(m, actor, seeded);
					const cleanup = await credentials(m, roles, expired, disabled);
					for (const [index, send] of [reference, native].entries())
						m.status(
							"generated link cleanup",
							await send("generated link cleanup", cleanup[index], { method: "DELETE" }),
							204,
						);
					await mutate(m, roles, seeded);
					const sequences = [];
					for (const seed of seeds) sequences.push(await sequence(m, roles, seed));
					const scopedMercure = await mercure(
						m,
						reference,
						native,
						roles,
						`${fixture.https}${hubPath}`,
						fixture.ca,
					);
					evidence = {
						matrix: m.evidence(),
						roles: roles.map(({ name }) => name),
						seededLinks: seeded.links.length,
						sequences,
						mercure: scopedMercure,
					};
				},
			);
		});
	});
	ok(evidence, "Permission matrix did not finish");
	return evidence;
}

if (import.meta.main) console.log(JSON.stringify(await comparePermissions()));
