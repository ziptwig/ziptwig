const statuses = [301, 302, 307, 308] as const;

// Four rows per status. Distinct nonzero masks give orthogonal boolean columns;
// each uses an inner-row bit so both values occur at every status.
const masks = {
	disableTracking: 1,
	disableReferrer: 2,
	disableUserAgent: 3,
	disableIp: 5,
	trackOrphans: 6,
	geolocation: 7,
	defaultFallbacks: 9,
	domainOverrides: 10,
	publicCache: 11,
} as const;
type Toggle = keyof typeof masks;
const toggles = Object.keys(masks) as Toggle[];
type Levels = Readonly<Record<Toggle, boolean>> & { readonly redirectStatus: (typeof statuses)[number] };

export const pairwiseProfiles = statuses.flatMap((redirectStatus, statusIndex) =>
	Array.from({ length: 4 }, (_, innerRow) => {
		const row = statusIndex * 4 + innerRow;
		const flags = Object.fromEntries(
			toggles.map((axis) => {
				const bits = row & masks[axis];
				return [axis, ((bits ^ (bits >> 1) ^ (bits >> 2) ^ (bits >> 3)) & 1) === 1];
			}),
		) as Record<Toggle, boolean>;
		return { name: `pair-${redirectStatus}-${innerRow + 1}`, levels: { redirectStatus, ...flags } };
	}),
);

export const highRiskProfiles = [
	{
		name: "tracking-kill-switch-with-permanent-overrides",
		levels: {
			redirectStatus: 308,
			disableTracking: true,
			disableReferrer: true,
			disableUserAgent: true,
			disableIp: true,
			trackOrphans: true,
			geolocation: false,
			defaultFallbacks: true,
			domainOverrides: true,
			publicCache: false,
		},
		checkBodySafety: true,
	},
	{
		name: "redacted-orphans-with-public-fallbacks",
		levels: {
			redirectStatus: 301,
			disableTracking: false,
			disableReferrer: true,
			disableUserAgent: true,
			disableIp: true,
			trackOrphans: true,
			geolocation: true,
			defaultFallbacks: true,
			domainOverrides: true,
			publicCache: true,
		},
	},
	{
		name: "visitor-opt-outs-without-geolocation",
		levels: {
			redirectStatus: 307,
			disableTracking: false,
			disableReferrer: false,
			disableUserAgent: false,
			disableIp: false,
			trackOrphans: true,
			geolocation: false,
			defaultFallbacks: false,
			domainOverrides: true,
			publicCache: false,
		},
	},
] as const satisfies readonly { name: string; levels: Levels; checkBodySafety?: true }[];

const factors = ["redirectStatus", ...toggles] as const;

export function verifyPairwiseCoverage(compared: readonly { levels: Levels }[]) {
	let coveredPairs = 0;
	for (const [index, left] of factors.entries()) {
		for (const right of factors.slice(index + 1)) {
			for (const a of left === "redirectStatus" ? statuses : [false, true]) {
				for (const b of [false, true]) {
					if (!compared.some(({ levels }) => levels[left] === a && levels[right] === b))
						throw new Error(`Missing compared configuration pair: ${left}=${a}, ${right}=${b}`);
					coveredPairs++;
				}
			}
		}
	}
	return { factors, coveredPairs };
}
