import type { Context } from "../shared/context";

const countryNames = new Intl.DisplayNames("en", { type: "region", fallback: "code" });

export interface VisitLocation {
	countryCode: string;
	countryName: string;
	regionName: string;
	cityName: string;
	latitude: number;
	longitude: number;
	timezone: string;
	isEmpty: boolean;
}

const emptyLocation: Readonly<VisitLocation> = Object.freeze({
	countryCode: "",
	countryName: "",
	regionName: "",
	cityName: "",
	latitude: 0,
	longitude: 0,
	timezone: "",
	isEmpty: true,
});
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function text(value: unknown) {
	return typeof value === "string" ? value : "";
}

function coordinate(value: unknown, limit: number) {
	const numeric =
		typeof value === "number"
			? value
			: typeof value === "string" && decimal.test(value.trim())
				? Number(value)
				: 0;
	return Number.isNaN(numeric) ? 0 : Math.max(-limit, Math.min(limit, numeric));
}

export function normalizeLocation(cf: NonNullable<Request["cf"]>) {
	const country = text(cf.country);
	const cloudflareSpecial = country === "XX" || country === "T1";
	const countryCode =
		!cloudflareSpecial && country.length === 2 && /^[A-Z]{2}$/.test(country) ? country : "";
	// The local MMDB adapter supplies its own name (even if missing). Unlike
	// Cloudflare, an MMDB record can legitimately have no country code.
	const databaseName = typeof cf.countryName === "string" ? cf.countryName : undefined;
	if (!countryCode && !cloudflareSpecial && databaseName === undefined) return emptyLocation;
	const countryName = databaseName ?? (countryCode ? (countryNames.of(countryCode) ?? "") : "");
	const regionName = text(cf.region);
	const cityName = text(cf.city);
	const latitude = coordinate(cf.latitude, 90);
	const longitude = coordinate(cf.longitude, 180);
	const timezone = text(cf.timezone);
	return {
		countryCode,
		countryName,
		regionName,
		cityName,
		latitude,
		longitude,
		timezone,
		isEmpty: !(
			countryCode ||
			countryName ||
			regionName ||
			cityName ||
			latitude ||
			longitude ||
			timezone
		),
	};
}

export function visitorLocation(c: Context) {
	if (c.env.DISABLE_IP_TRACKING === "true" || c.env.DISABLE_TRACKING === "true") return null;
	c.location ??= c.request.cf ? normalizeLocation(c.request.cf) : emptyLocation;
	return c.location;
}
