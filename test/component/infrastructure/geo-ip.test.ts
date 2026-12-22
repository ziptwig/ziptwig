import { expect, it } from "bun:test";
import { loadGeoIp } from "../../../src/infrastructure/bun/visits/geo-ip";

// Synthetic MMDB with IPv4 and IPv6 records for documentation-only addresses.
const database = new URL("../../support/fixtures/metadata.mmdb", import.meta.url);

it("only geolocates a single trusted connecting address, including IPv6", async () => {
	const locate = await loadGeoIp(database);
	const location = (headers: Record<string, string>) =>
		locate(new Request("https://go.test", { headers }));
	expect(location({ "CF-Connecting-IP": "2001:db8::7" })).toMatchObject({
		country: "CA",
		city: "Montréal",
	});
	expect(location({ "X-Forwarded-For": "203.0.113.7", "X-Real-IP": "203.0.113.7" })).toBeUndefined();
	for (const ip of ["203.0.113.8", "203.0.113.7, 198.51.100.1", "3405803783", "2001:db8::7%eth0"]) {
		expect(location({ "CF-Connecting-IP": ip })).toBeUndefined();
	}
});
