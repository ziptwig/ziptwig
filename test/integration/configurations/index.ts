import { deepStrictEqual } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, localDocker, withReference } from "../../support/harness/reference";
import { compareServices, issueRestricted } from "../services";
import { collect } from "./collect";
import { highRiskProfiles, pairwiseProfiles, verifyPairwiseCoverage } from "./pairwise";
import {
	type Comparison,
	type Levels,
	type MatrixCase,
	matrixProfile,
	type Profile,
	profiles,
} from "./profiles";
import { origin } from "./scenario";

const geoDb = fileURLToPath(new URL("../../support/fixtures/metadata.mmdb", import.meta.url));

async function compareConfigurationProfiles() {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-configurations-"));
	async function compare(profile: Profile, network: string): Promise<Comparison> {
		interrupted.signal.throwIfAborted();
		const apiKey = crypto.randomUUID();
		const shared = {
			AUTO_RESOLVE_TITLES: "false",
			REDIRECT_STATUS_CODE: String(profile.status),
			DISABLE_TRACK_PARAM: "no_track",
			DISABLE_TRACKING_FROM: "198.51.100.0/24",
			...profile.settings,
		};
		const geolocation = profile.matrix?.levels.geolocation ?? true;
		const referenceVars = {
			...shared,
			MERCURE_ENABLED: "false",
			TRUSTED_PROXIES: "1",
			GEOLOCATION_STRATEGIES: geolocation ? "geolite2" : "",
			SKIP_INITIAL_GEOLITE_DOWNLOAD: "true",
		};
		return withReference(
			apiKey,
			[
				"--network",
				network,
				...(geolocation
					? ["--mount", `type=bind,src=${geoDb},target=/etc/shlink/data/GeoLite2-City.mmdb,readonly`]
					: []),
				...Object.entries(referenceVars).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
			],
			async (reference, container) => {
				const keys = await issueRestricted(container);
				const fixtureDir = await mkdtemp(join(dir, "profile-"));
				return withServer(
					fixtureDir,
					{
						...shared,
						API_KEY: apiKey,
						API_KEYS: JSON.stringify(keys),
						DEFAULT_ORIGIN: origin,
						...(geolocation ? { GEOLITE_DB_PATH: geoDb } : {}),
						TRUST_CF_CONNECTING_IP: "true",
						HOST: "127.0.0.1",
						PORT: "0",
						SQLITE_PATH: ":memory:",
					},
					async (native) => {
						const expected = await collect(reference, profile, apiKey, keys, "shlink");
						const actual = await collect(native, profile, apiKey, keys, "ziptwig");
						deepStrictEqual(
							actual.parity,
							expected.parity,
							`${profile.name}: normalized HTTP observations`,
						);
						const { linkedVisits, orphanVisits, observations } = actual.parity;
						return {
							name: profile.name,
							redirectStatus: profile.status,
							linkedVisits,
							orphanVisits,
							observations: observations.length + Number(!!actual.bodySafety),
							differences:
								expected.bodySafety && actual.bodySafety
									? [
											{
												case: "body-bearing fallback",
												shlink: expected.bodySafety,
												ziptwig: actual.bodySafety,
											},
										]
									: [],
						};
					},
				);
			},
		);
	}

	async function compareMatrix(profiles: readonly MatrixCase[], network: string) {
		const results: (Comparison & { levels: Levels })[] = [];
		// Settle both peers before a failure can tear down their shared network.
		for (let start = 0; start < profiles.length; start += 2) {
			const batch = await Promise.allSettled(
				profiles.slice(start, start + 2).map(async (scenario) => ({
					...(await compare(matrixProfile(scenario), network)),
					levels: scenario.levels,
				})),
			);
			for (const result of batch) {
				if (result.status === "rejected") throw result.reason;
				results.push(result.value);
			}
		}
		return results;
	}
	try {
		const network = await localDocker(
			"network",
			"create",
			"--opt",
			"com.docker.network.bridge.enable_ip_masquerade=false",
			`ziptwig-configurations-${crypto.randomUUID()}`,
		);
		try {
			const comparisons = [];
			for (const profile of profiles) {
				const { differences: _, ...result } = await compare(profile, network);
				comparisons.push(result);
			}
			const matrix = await compareMatrix(pairwiseProfiles, network);
			const coverage = verifyPairwiseCoverage(matrix);
			const highRisk = await compareMatrix(highRiskProfiles, network);
			return { configurations: comparisons, pairwise: { ...coverage, profiles: matrix, highRisk } };
		} finally {
			await localDocker("network", "rm", network);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

export async function compareConfigurations() {
	return { ...(await compareConfigurationProfiles()), mercure: await compareServices() };
}

if (import.meta.main) console.log(JSON.stringify(await compareConfigurations(), null, 2));
