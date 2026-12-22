import { equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const releases = { "shlink-client": "1.0.1", "shlink.ts": "1.0.2" } as const;
export type ClientName = keyof typeof releases;

// The full runtime dependency graph, including both incompatible Axios majors.
// Install only verified registry tarballs, without dependency resolution or lifecycle hooks.
// biome-ignore format: keep each exact version and integrity pin on one line.
const pinned = [
	["shlink-client", releases["shlink-client"], "iAireDsJRhbNMUBdr4wHY06IIXpJi33R36XNURkbo7xWU/DkHGKM5SsB+pK+Qz1d0aLpJpLXiB+m/8qcxkzo+A=="],
	["shlink.ts", releases["shlink.ts"], "Z4V6Di1NzD4Yq5GcPlKmE21MWK0NYB80yzn3CQrVcGdGoUk94HRwZRBwCvRF0S+aA0g99KPhewBZqol0AAUqNw=="],
	["axios", "0.21.4", "ut5vewkiu8jjGBdqpM44XxjuCjq9LAKeHVmoVfHVzy8eHgxxq8SbAVQNovDA8mVi05kP0Ea/n/UzcSHcTJQfNg==", "shlink-client/node_modules/axios"],
	["axios", "1.22.0", "lVasoE0YvI6ep7jo1dAsukB7lV6VO7uqQZv03ylIc4g7Y2Vamnl0Fim+EBPgp24gUPgqbDXRAMvynAW4KK119g=="],
	["follow-redirects", "1.16.2", "/kVP2U8z596Ia0gwFrwyIeo74ta5aVmSeU1FfAUMAmcEP5EP7zydmag3SLiN64NaRKef3lxsq7i/g7ltJQDGow=="],
	["form-data", "4.0.6", "vKatAh4SlVfgbv+YtmhiRjhEMJsYpsG1Y2rMQtR+SVSbytsSD1YGzDIcrAJmdFec88u/+VoGmxnl+80gL1tRCQ=="],
	["https-proxy-agent", "5.0.1", "dFcAjpTQFgoLMzC2VwU+C/CbS7uRL0lWmxDITmqm7C+7F0Odmj6s9l6alZc6AELXhrnggM2CeWSXHGOdX2YtwA=="],
	["asynckit", "0.4.0", "Oei9OH4tRh0YqU3GxhX79dM/mwVgvbZJaSNaRk+bshkj0S5cfHcgYakreBjrHwatXKbz+IoIdYLxrKim2MjW0Q=="],
	["combined-stream", "1.0.8", "FQN4MRfuJeHf7cBbBMJFXhKSDq+2kAArBlmRBvcvFE5BB1HZKXtSFASDhdlz9zOYwxh8lDdnvmMOe/+5cdoEdg=="],
	["es-set-tostringtag", "2.1.0", "j6vWzfrGVfyXxge+O0x5sh6cvxAog0a/4Rdd2K36zCMV5eJ+/+tOAngRO8cODMNWbVRdVlmGZQL2YS3yR8bIUA=="],
	["hasown", "2.0.4", "T2UbfbBEF32wiepXIsMlTW9+dDYC6wMh/t/vYA4tuOMKqWz/n3vr1NFSxQiyP+zk2mXsoMA/i/7qV6LKut1t1A=="],
	["mime-types", "2.1.35", "ZDY+bPm5zTTF+YpCrAU9nK0UgICYPT0QtT1NZWFv4s++TNkcgVaT0g6+4R2uI4MjQjzysHB1zxuWL50hzaeXiw=="],
	["agent-base", "6.0.2", "RZNwNclF7+MS/8bDg70amg32dyeZGZxiDuQmZxKLAlQjr3jGyLx+4Kkk58UO7D2QdgFIQCovuSuZESne6RG6XQ=="],
	["debug", "4.4.3", "RGwwWnwQvkVfavKVt22FGLw+xYSdzARwm0ru6DhTVA3umU5hZc28V3kO4stgYryrTlLpuvgI9GiijltAjNbcqA=="],
	["delayed-stream", "1.0.0", "ZySD7Nf91aLB0RxL4KGrKHBXl7Eds1DAmEdcoVawXnLD7SDhpNgtuII2aAkg7a7QS41jxPSZ17p4VdGnMHk3MQ=="],
	["es-errors", "1.3.0", "Zf5H2Kxt2xjTvbJvP2ZWLEICxA6j+hAmMzIlypy4xcBg1vKVnx89Wy0GbS+kf5cwCVFFzdCFh2XSCFNULS6csw=="],
	["get-intrinsic", "1.3.0", "9fSjSaos/fRIVIp+xSJlE6lfwhES7LNtKaCBIamHsjr2na1BiABJPo0mOjjz8GJDURarmCPGqaiVg5mfjb98CQ=="],
	["has-tostringtag", "1.0.2", "NqADB8VjPFLM2V0VvHUewwwsw0ZWBaIdgo+ieHtK3hasLz4qeCRjYcqfB6AQrBggRKppKF8L52/VqdVsO47Dlw=="],
	["function-bind", "1.1.2", "7XHNxH7qX9xG5mIwxkhumTox/MIRNcOgDrxWsMt2pAr23WHp6MrRlN7FBSFpCpr+oVO0F744iUgR82nJMfG2SA=="],
	["mime-db", "1.52.0", "sPU4uV7dYlvtWJxwwxHD0PuihVNiE7TyAbQ5SWxDCB9mUYvOgroQOwYQQOKPJ8CIbE+1ETVlOoK1UC2nU3gYvg=="],
	["ms", "2.1.3", "6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=="],
	["gopd", "1.2.0", "ZUKRh6/kUFoAiTAtTYPZJ3hw9wNxx+BIBOijnlG9PnrJsCcSjs1wyyD6vJpaYtgnzDrKYRSqf3OO6Rfa93xsRg=="],
	["get-proto", "1.0.1", "sTSfBjoXBp89JvIKIefqw7U2CCebsc74kiY6awiGogKtoSGbgjYE/G/+l9sF3MWFPNc9IcoOC4ODfKHfxFmp0g=="],
	["has-symbols", "1.1.0", "1cDNdwJ2Jaohmb3sg4OmKaMBwuC48sYni5HUw2DvsC8LjGTLK9h+eb1X6RyuOHe4hT0ULCW68iomhjUoKUqlPQ=="],
	["es-object-atoms", "1.1.1", "FGgH2h8zKNim9ljj7dankFPcICIK9Cp5bm+c2gQSYePhpaG5+esrLODihIorn+Pe6FGJzWhXQotPv73jTaldXA=="],
	["math-intrinsics", "1.1.0", "/IXtbwEk5HTPyEwyKX6hGkYXxM9nbj64B+ilVJnC/R6B0pH5G4V3b0pVbL7DBj4tkhBAppbQUlf6F6Xl9LHu1g=="],
	["es-define-property", "1.0.1", "e3nRfgfUZ4rNGL232gUgX06QNyyez04KdjFrF+LTRoOXmrOgFKDg4BCdsjW8EnT69eqdYGmRpJwiPVYNrCaW3g=="],
	["call-bind-apply-helpers", "1.0.2", "Sp1ablJ0ivDkSzjcaJdxEunN5/XvksFJ2sMBFfq6x0ryhQV/2b/KwFe21cMpmHtPOSij8K99/wSfoEuTObmuMQ=="],
	["dunder-proto", "1.0.1", "KIN/nDJBQRcXw0MLVhZE9iQHmG68qAVIBg9CqmUYjmQIhgij9U5MFvrqkUL5FbtyyzZuOeOt0zdeRe4UY7ct+A=="],
] as const;

export async function fetchPackages(input: string) {
	return (
		await Promise.allSettled(
			pinned.map(async ([name, version, digest, directory = name]) => {
				const file = `${name}-${version}.tgz`;
				const response = await fetch(`https://registry.npmjs.org/${name}/-/${file}`, {
					credentials: "omit",
					proxy: false,
					redirect: "error",
					signal: AbortSignal.timeout(15_000),
				});
				ok(response.ok, `${name}@${version} returned HTTP ${response.status}`);
				const bytes = await response.bytes();
				equal(
					createHash("sha512").update(bytes).digest("base64"),
					digest,
					`${name}@${version} integrity`,
				);
				await Bun.write(join(input, file), bytes);
				// These paths are from the fixed pins above, not from an archive manifest.
				const dest = `node_modules/${directory}`;
				return `mkdir -p '${dest}'; tar --no-same-owner --strip-components=1 -xzf '/input/${file}' -C '${dest}'`;
			}),
		)
	)
		.map((result) => {
			if (result.status === "rejected") throw result.reason;
			return result.value;
		})
		.join("\n");
}
