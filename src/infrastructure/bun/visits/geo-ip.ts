import ipaddr from "ipaddr.js";
import { type CityResponse, Reader } from "mmdb-lib";

export type GeoIpLookup = (ip: string) => NonNullable<Request["cf"]> | undefined;

export async function loadGeoIpLookup(database: Blob): Promise<GeoIpLookup> {
	const reader = new Reader<CityResponse>(Buffer.from(await database.arrayBuffer()));
	return (ip: string) => {
		const valid = ip.includes(":")
			? reader.metadata.ipVersion === 6 && !ip.includes("%") && ipaddr.IPv6.isValid(ip)
			: ipaddr.IPv4.isValidFourPartDecimal(ip);
		if (!valid) return;

		const record = reader.get(ip);
		if (!record) return;
		return {
			country: record.country?.iso_code,
			countryName: record.country?.names?.en ?? "",
			region: record.subdivisions?.[0]?.names?.en,
			city: record.city?.names?.en,
			latitude: record.location?.latitude?.toString(),
			longitude: record.location?.longitude?.toString(),
			timezone: record.location?.time_zone,
		};
	};
}

// The server establishes CF-Connecting-IP at its trusted request boundary.
export async function loadGeoIp(path: string | URL) {
	const locate = await loadGeoIpLookup(Bun.file(path));
	return (request: Request) => locate(request.headers.get("CF-Connecting-IP") ?? "");
}
