import { test } from "bun:test";
import { deepStrictEqual, ok } from "node:assert/strict";

const full = Bun.env.ZIPTWIG_EXTERNAL === "1";
const matrix = Bun.env.ZIPTWIG_MATRIX === "1";
test.if(matrix || full)(
	"Shlink CLI discovery, errors, prompts and persisted management operations",
	async () => {
		const { compareConsole } = await import("./cli/compare");
		await compareConsole();
	},
	3 * 60_000,
);

test.if(matrix || full)(
	"Shlink migration preserves links, visit history and live redirects on SQLite and PostgreSQL",
	async () => {
		const { compareMigration } = await import("./cli/migration");
		await compareMigration();
	},
	3 * 60_000,
);

test.if(matrix || full)(
	"Shlink migration preserves scoped access, disabled keys and domain redirects on SQLite and PostgreSQL",
	async () => {
		const { compareAccessMigration } = await import("./cli/access-migration");
		await compareAccessMigration();
	},
	90_000,
);

test.if(matrix || full)(
	"Shlink HTTP operations, search, concurrency and database recovery",
	async () => {
		const { runComparison } = await import("./compare");
		const matrix = await runComparison(full);
		deepStrictEqual(new Set(matrix.sqlite.backends), new Set(["SQLite", "PostgreSQL", "D1"]));
		deepStrictEqual(matrix.postgres.backends, ["PostgreSQL"]);
		deepStrictEqual(matrix.sqlite.search.targets, ["SQLite", "D1"]);
		deepStrictEqual(matrix.postgres.search.targets, ["PostgreSQL"]);
		const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
		for (const [dialect, profile] of Object.entries(matrix)) {
			ok(profile.reference === dialect && profile.search.dialect === dialect);
			ok(
				profile.search.observations >= 64 && profile.search.tiedPages >= 21,
				`Missing ${dialect} comparisons`,
			);
			ok(profile.races.reference === dialect && profile.races.rounds.length >= 4);
			for (const round of profile.races.rounds) {
				deepStrictEqual(new Set(Object.keys(round.targets)), new Set(profile.backends));
			}
			ok(new Set(profile.runs.map(({ seed }) => seed)).size >= 2, `Missing ${dialect} seed`);
			for (const run of profile.runs) {
				if (
					Object.values(run.inputs).some((count) => count === 0) ||
					total(run.inputs) < 2048 ||
					total(run.transitions) < 160 ||
					!run.splitTitles ||
					profile.requests < 341 + profile.runs.length * (2048 + 160)
				)
					throw new Error(`Incomplete ${dialect} differential matrix for seed ${run.seed}`);
			}
		}
		if (full) ok(matrix.postgres.outage, "Missing database outage and recovery evidence");
	},
	30 * 60_000,
);

test.if(full)(
	"HTTP coercion and file upload rejection",
	async () => {
		const { compareInputParity } = await import("../integration/http/input-parity");
		const inputs = await compareInputParity();
		ok(
			inputs.observations >= 60 && inputs.exceptions.length === 2,
			"Incomplete parsing, coercion or file-upload rejection checks",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Scoped permissions, mutations and Mercure isolation",
	async () => {
		const { comparePermissions } = await import("../integration/permissions");
		const permissions = await comparePermissions();
		ok(
			permissions.matrix.requests >= 1121 &&
				permissions.roles.length === 8 &&
				permissions.seededLinks === 16,
		);
		ok(
			permissions.sequences.length === 3 &&
				permissions.sequences.every(({ steps, denied }) => steps === 18 && denied > 0),
		);
		deepStrictEqual(permissions.mercure, { restricted: 7, sameSlugDomains: 2, deliveries: 4 });
	},
	15 * 60_000,
);

test.if(full)(
	"PostgreSQL collation and transaction isolation",
	async () => {
		const { compareDatabaseProfiles } = await import("../integration/database/database-profiles");
		const databases = await compareDatabaseProfiles();
		deepStrictEqual(
			databases.postgres.map(({ name }) => name),
			["stock-libc", "icu-sv-SE"],
		);
		for (const { ziptwig } of databases.postgres) {
			ok(ziptwig.catalog.links >= 130 && ziptwig.concurrency.readers >= 6);
			ok(ziptwig.isolation.repeatableRead.level === "repeatable read");
		}
	},
	15 * 60_000,
);

test.if(full)(
	"Lambda and Vercel proxy trust",
	async () => {
		const { compareProxy } = await import("./deployment/proxy");
		const proxy = await compareProxy();
		deepStrictEqual(
			proxy.map(({ entry, trust }) => [entry, trust]),
			[
				["lambda-binary", false],
				["vercel-source", true],
			],
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Trusted title requests and redirect boundaries",
	async () => {
		const { compareTrustedTitles } = await import("../integration/services/trusted-titles");
		const trustedTitles = await compareTrustedTitles();
		ok(
			trustedTitles.length >= 7 &&
				trustedTitles.every((sample) =>
					sample.difference ? sample.shlink !== sample.ziptwig : sample.shlink === sample.ziptwig,
				),
			"Incomplete trusted title comparison",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Stock and configured deployments",
	async () => {
		const { compareDeployment } = await import("./deployment/deployment");
		await compareDeployment();
	},
	15 * 60_000,
);

test.if(full)(
	"Mounted paths and redirect suffix policies",
	async () => {
		const { comparePaths } = await import("../integration/http/paths");
		const paths = await comparePaths();
		deepStrictEqual(
			paths.configurations.map(({ name }) => name),
			["default", "append", "ignore", "multi-segment", "mounted-suffix"],
		);
		ok(paths.configurations.every(({ observations }) => observations > 0));
	},
	15 * 60_000,
);

test.if(full)(
	"Time zones and clock transitions",
	async () => {
		const { compareTimezone } = await import("../integration/metadata/timezone");
		const timezone = await compareTimezone();
		ok(
			timezone.observations >= 18 && timezone.transitionProfiles.length >= 2,
			"Incomplete timezone checks",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Pairwise settings and Mercure delivery",
	async () => {
		const { compareConfigurations } = await import("../integration/configurations");
		const { configurations, pairwise, mercure: services } = await compareConfigurations();
		ok(
			pairwise.coveredPairs >= 216 &&
				pairwise.profiles.length >= 16 &&
				pairwise.profiles.every(({ observations }) => observations >= 31) &&
				pairwise.highRisk.length >= 3 &&
				pairwise.highRisk.some(({ differences }) =>
					differences.some((d) => d.case === "body-bearing fallback"),
				),
			"Incomplete configuration pairs or unsafe fallback coverage",
		);
		deepStrictEqual(
			new Set(configurations.map((profile) => profile.redirectStatus)),
			new Set([301, 302, 307, 308]),
		);
		ok(
			configurations.every((profile) => profile.observations >= 31),
			"Incomplete configuration profile",
		);
		deepStrictEqual(
			services.map((mode) => [mode.version, mode.privatePublisher]),
			[
				["stable", false],
				["legacy", false],
				["stable", true],
			],
		);
		ok(
			services.every(
				(mode) =>
					mode.instances === 2 &&
					mode.sseTopics === (mode.privatePublisher ? 3 : 4) &&
					mode.subscriberPublication === (mode.privatePublisher ? 401 : 403) &&
					mode.titleObservations >= 6 &&
					mode.access.restricted.roles.length >= 3,
			),
			"Incomplete service comparison",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Browser, device, crawler and date classification",
	async () => {
		const { compareClassification } = await import("../integration/metadata/classification");
		const classification = await compareClassification();
		ok(
			classification.browserCases >= 73 &&
				classification.deviceCases >= 73 &&
				classification.botCases >= 142 &&
				classification.bots &&
				classification.nonBots,
			"Incomplete user agent corpus",
		);
		ok(
			classification.dateCases >= 87 &&
				classification.dateQueries >= 7 &&
				classification.validDates &&
				classification.rejectedDates,
			"Incomplete date corpus",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"GeoIP matching, reports and tracking opt-outs",
	async () => {
		const { compareLocation } = await import("../integration/metadata/location");
		const locations = await compareLocation();
		ok(
			locations.requests >= 65 &&
				locations.reports >= 46 &&
				locations.optedOut >= 2 &&
				locations.ipv4Inputs &&
				locations.ipv6Inputs &&
				locations.cityRedirects &&
				locations.countryRedirects &&
				locations.misses,
			"Incomplete GeoIP corpus",
		);
	},
	15 * 60_000,
);

test.if(full)(
	"Official Web Clients and live updates",
	async () => {
		const archive = Bun.env.ZIPTWIG_WEB_CLIENT;
		if (!archive) throw new Error("Set ZIPTWIG_WEB_CLIENT to the Web Client ZIP path.");
		const { compareWebClients } = await import("./web-client");
		const webClients = await compareWebClients(archive);
		deepStrictEqual(
			webClients.map(({ release, mercure }) => [release, mercure]),
			[
				["4.9.1", "stable"],
				["4.9.0", "stable"],
				["4.8.1", "legacy"],
			],
		);
		for (const client of webClients)
			ok(
				new Set(client.checks).size >= 9 && client.trackedVisits >= 2,
				"Incomplete Web Client workflows",
			);
	},
	15 * 60_000,
);

test.if(full)(
	"Independent SDK workflows",
	async () => {
		const { compareSdkClients } = await import("./sdk-clients");
		const sdkClients = await compareSdkClients();
		deepStrictEqual(
			sdkClients.map(({ name, version }) => `${name}@${version}`),
			["shlink-client@1.0.1", "shlink.ts@1.0.2"],
		);
		for (const sdk of sdkClients)
			ok(new Set(sdk.checks).size >= 10 && sdk.requests.length >= 10, `Incomplete ${sdk.name} journey`);
	},
	15 * 60_000,
);

// These serial tests share observations from the matrix, outage and Mercure fixtures.
test.if(matrix || full)("OpenAPI coverage across the selected backend profiles", async () => {
	const { writeCoverage } = await import("../support/contract");
	await writeCoverage(full);
});
