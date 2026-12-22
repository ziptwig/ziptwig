import type { pairwiseProfiles } from "./pairwise";

const regularFallback = "https://dest.test/regular?keep=one";
const invalidFallback = "https://dest.test/invalid?keep=two";
const baseFallback = "https://dest.test/base?keep=three";

export const profiles = [
	{ name: "tracking-and-opt-outs", status: 302, settings: {} },
	{
		name: "no-referrer-or-orphans",
		status: 301,
		settings: { DISABLE_REFERRER_TRACKING: "true", TRACK_ORPHAN_VISITS: "false" },
	},
	{
		name: "no-user-agent-or-location",
		status: 307,
		settings: { DISABLE_UA_TRACKING: "true", DISABLE_IP_TRACKING: "true" },
	},
	{
		name: "untracked-fallback-redirects",
		status: 308,
		settings: {
			DISABLE_TRACKING: "true",
			DEFAULT_REGULAR_404_REDIRECT: regularFallback,
			DEFAULT_INVALID_SHORT_URL_REDIRECT: invalidFallback,
		},
	},
] as const;

export type Levels = (typeof pairwiseProfiles)[number]["levels"];
export type MatrixCase = { name: string; levels: Levels; checkBodySafety?: true };
export type Profile = {
	name: string;
	status: number;
	settings: Readonly<Record<string, string>>;
	matrix?: MatrixCase;
};
export type RedirectObservation = { status: number; location: string | null };
export type Comparison = {
	name: string;
	redirectStatus: number;
	linkedVisits: number;
	orphanVisits: number;
	observations: number;
	differences: { case: string; shlink: RedirectObservation; ziptwig: RedirectObservation }[];
};

export function matrixProfile(matrix: MatrixCase): Profile {
	const { name, levels } = matrix;
	return {
		name,
		status: levels.redirectStatus,
		settings: {
			DISABLE_TRACKING: String(levels.disableTracking),
			DISABLE_REFERRER_TRACKING: String(levels.disableReferrer),
			DISABLE_UA_TRACKING: String(levels.disableUserAgent),
			DISABLE_IP_TRACKING: String(levels.disableIp),
			TRACK_ORPHAN_VISITS: String(levels.trackOrphans),
			REDIRECT_CACHE_VISIBILITY: levels.publicCache ? "public" : "private",
			REDIRECT_CACHE_LIFETIME: levels.publicCache ? "73" : "30",
			...(levels.defaultFallbacks && {
				DEFAULT_BASE_URL_REDIRECT: baseFallback,
				DEFAULT_REGULAR_404_REDIRECT: regularFallback,
				DEFAULT_INVALID_SHORT_URL_REDIRECT: invalidFallback,
			}),
		},
		matrix,
	};
}
