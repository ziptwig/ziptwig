import { cloudflareLocation } from "./cloudflare-location";
import { geoLitePath, geolocationEnabled, refreshGeoLite } from "./geolite";
import { LiveGeoIp } from "./live-geo-ip";

export async function serverGeoIp(env: NodeJS.ProcessEnv) {
	if (!geolocationEnabled(env)) return;
	const configured = env.GEOLOCATION_STRATEGIES?.trim() || "geolite2";
	const names = new Set(configured.split(",").map((name) => name.trim()));
	for (const name of names) {
		if (name !== "cloudflare" && name !== "geolite2") {
			throw new Error("GEOLOCATION_STRATEGIES must list cloudflare or geolite2, separated by commas.");
		}
	}
	const providers: ((request: Request) => Request["cf"])[] = [];
	for (const name of names) {
		if (name === "cloudflare") {
			if (env.TRUST_CF_CONNECTING_IP === "true") providers.push(cloudflareLocation);
		} else {
			const lookup = await localGeoIp(
				env,
				names.has("cloudflare") && env.TRUST_CF_CONNECTING_IP === "true",
			);
			if (lookup) providers.push(lookup);
		}
	}
	if (!providers.length) return;
	return (request: Request) => {
		for (const lookup of providers) {
			const location = lookup(request);
			if (location) return location;
		}
	};
}

async function localGeoIp(env: NodeJS.ProcessEnv, hasFallback: boolean) {
	const path = geoLitePath(env);
	const automatic = env.GEOLITE_LICENSE_KEY || env.GEOLITE_DOWNLOAD_URL;
	if (!automatic && !env.GEOLITE_DB_PATH) return;
	const database = new LiveGeoIp(path);
	async function refresh() {
		const result = await refreshGeoLite(env, () => {});
		if (result === "download-failed" || result === "update-failed") {
			console.warn("GeoLite2 download failed; retaining any existing location data.");
		}
		if (result !== "download-failed") await database.reload();
	}
	try {
		if (!automatic) await database.reload();
		else if (env.SKIP_INITIAL_GEOLITE_DOWNLOAD === "true") {
			if (await Bun.file(path).exists()) await database.reload();
			void refresh()
				.catch(() => console.warn("Could not load the GeoLite2 database."))
				.finally(() => database.watch());
			return locate;
		} else await refresh();
	} catch (error) {
		if (!hasFallback) throw error;
		console.warn("GeoLite2 unavailable; using Cloudflare until the database loads.");
	}
	database.watch();
	return locate;

	function locate(request: Request) {
		try {
			return database.locate(request);
		} catch {
			// A malformed record can fail decoding after an MMDB has opened successfully.
			return undefined;
		}
	}
}
