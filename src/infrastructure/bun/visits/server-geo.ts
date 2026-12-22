import { cloudflareLocation } from "./cloudflare-location";
import { geoLitePath, geolocationEnabled, refreshGeoLite } from "./geolite";
import { LiveGeoIp } from "./live-geo-ip";

export async function serverGeoIp(env: NodeJS.ProcessEnv) {
	if (!geolocationEnabled(env)) return;
	if (env.GEOLOCATION_STRATEGIES?.trim() === "cloudflare") {
		return env.TRUST_CF_CONNECTING_IP === "true" ? cloudflareLocation : undefined;
	}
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
	if (!automatic) {
		await database.reload();
		database.watch();
	} else if (env.SKIP_INITIAL_GEOLITE_DOWNLOAD === "true") {
		if (await Bun.file(path).exists()) await database.reload();
		void refresh()
			.catch(() => console.warn("Could not load the GeoLite2 database."))
			.finally(() => database.watch());
	} else {
		await refresh();
		database.watch();
	}
	return (request: Request) => database.locate(request);
}
