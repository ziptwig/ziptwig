import { loadGeoIp } from "./geo-ip";
import { geoLitePath, geolocationEnabled, refreshGeoLite } from "./geolite";

export async function serverGeoIp(env: NodeJS.ProcessEnv) {
	if (!geolocationEnabled(env)) return;
	const path = geoLitePath(env);
	if (!env.GEOLITE_LICENSE_KEY && !env.GEOLITE_DOWNLOAD_URL) {
		return env.GEOLITE_DB_PATH ? loadGeoIp(path) : undefined;
	}

	let lookup: Awaited<ReturnType<typeof loadGeoIp>> | undefined;
	async function refresh() {
		const result = await refreshGeoLite(env, () => {});
		if (result === "download-failed" || result === "update-failed") {
			console.warn("GeoLite2 download failed; retaining any existing location data.");
		}
		if (result === "downloaded" || (!lookup && result !== "download-failed")) {
			lookup = await loadGeoIp(path);
		}
	}
	if (env.SKIP_INITIAL_GEOLITE_DOWNLOAD === "true") {
		if (await Bun.file(path).exists()) lookup = await loadGeoIp(path);
		void refresh().catch(() => console.warn("Could not load the GeoLite2 database."));
	} else {
		await refresh();
	}
	return (request: Request) => lookup?.(request);
}
