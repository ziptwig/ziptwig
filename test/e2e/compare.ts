import { compareOutage, withPostgresReference } from "../integration/database/outage";
import { compareRaces } from "../integration/database/races";
import { compareSearch } from "../integration/database/search";
import { matrixClient } from "../integration/matrix/client";
import { generatedCases } from "../integration/matrix/generated";
import { fixedCases } from "../integration/matrix/scenarios";
import { sequences } from "../integration/matrix/sequences";
import {
	apiKey,
	type Dialect,
	type Keys,
	origin,
	referenceOptions,
} from "../integration/matrix/settings";
import { operations } from "../support/contract";
import { withDatabases, withEdge, withNativePostgres, withPostgres } from "../support/harness/fixtures";
import { image, localDocker, withReference } from "../support/harness/reference";

async function compare(reference: URL, instances: Record<string, URL>, scope: Keys, dialect: Dialect) {
	const matrix = matrixClient(reference, instances);
	const { check, covered } = matrix;
	await fixedCases(check, scope);
	await sequences(check, apiKey);
	const runs = await generatedCases(matrix, scope.owner, dialect);
	await check("shortenUrl", {
		key: null,
		query: { apiKey, longUrl: "https://dest.test/other", format: "json" },
	});
	// Exhausted race links must exercise the unconfigured 404 on every backend.
	await check("setDomainRedirects", {
		data: { domain: "go.test", baseUrlRedirect: null, invalidShortUrlRedirect: null },
	});

	const missing = [...operations.keys()].filter((id) => !covered.has(id));
	if (missing.length) throw new Error(`Uncompared operations: ${missing.join(", ")}`);
	const { requests } = matrix;
	console.log(
		`${requests} HTTP cases across ${covered.size}/${operations.size} operations per backend (${Object.keys(instances).join(", ")} vs ${image} ${dialect}).`,
	);
	return {
		reference: dialect,
		requests,
		backends: Object.keys(instances),
		runs,
	};
}

async function credentials(container: string) {
	async function issue(name: string, ...roles: string[]) {
		const output = await localDocker(
			"exec",
			container,
			"shlink",
			"api-key:generate",
			"--no-ansi",
			"--name",
			name,
			...roles,
		);
		const key = output.match(/\b[a-f0-9-]{36}\b/i)?.[0];
		if (!key) throw new Error(`Could not issue ${name} fixture credential`);
		return key;
	}
	const owner = await issue("owner", "--author-only", "--no-orphan-visits");
	const team = await issue("team", "--domain-only=links.test");
	const expired = await issue("expired", "--expiration-date=2000-01-01");
	const keys = JSON.stringify([
		{ name: "owner", key: owner, authorOnly: true, noOrphanVisits: true },
		{ name: "team", key: team, domain: "links.test" },
		{ name: "expired", key: expired, expiresAt: "2000-01-01T00:00:00Z" },
	]);
	return { keys, scope: { owner, team, expired } };
}

async function profile(reference: URL, instances: Record<string, URL>, scope: Keys, dialect: Dialect) {
	const matrix = await compare(reference, instances, scope, dialect);
	const targets: Record<string, URL> =
		dialect === "sqlite"
			? { SQLite: instances.SQLite, D1: instances.D1 }
			: { PostgreSQL: instances.PostgreSQL };
	const search = await compareSearch(reference, targets, apiKey, dialect);
	return { ...matrix, search };
}

export async function runComparison(configured: boolean) {
	const options = referenceOptions;
	const sqlite = await withReference(apiKey, options, async (reference, container) => {
		const { keys, scope } = await credentials(container);
		return withDatabases(localDocker, apiKey, origin, keys, (SQLite, PostgreSQL) =>
			withEdge(apiKey, keys, async (D1) => {
				const instances = { SQLite, PostgreSQL, D1 };
				const matrix = await profile(reference, instances, scope, "sqlite");
				const races = await compareRaces(reference, instances, apiKey, "sqlite");
				return { ...matrix, races };
			}),
		);
	});
	const postgres = await withPostgres(localDocker, async (storage, password) =>
		withPostgresReference(storage, password, apiKey, options, async (reference, container) => {
			const { keys, scope } = await credentials(container);
			return withNativePostgres(
				localDocker,
				storage,
				password,
				apiKey,
				origin,
				keys,
				async (PostgreSQL) => {
					const result = await profile(reference, { PostgreSQL }, scope, "postgres");
					// Isolate the parallel reference from the deterministic single-worker matrix.
					const races = await withPostgres(localDocker, (db, secret) =>
						withPostgresReference(
							db,
							secret,
							apiKey,
							[...options, "-e", "WEB_WORKER_NUM=4"],
							(parallel) => compareRaces(parallel, { PostgreSQL }, apiKey, "postgres"),
						),
					);
					const outage = configured
						? await compareOutage(PostgreSQL, storage, apiKey, reference)
						: undefined;
					return { ...result, races, outage };
				},
			);
		}),
	);
	return { sqlite, postgres };
}
