import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type MaintenanceLease, withMaintenanceLock } from "../maintenance-lock";
import { loadGeoIpLookup } from "./geo-ip";

const refreshAfter = 30 * 24 * 60 * 60 * 1000;

type Update = "current" | "disabled" | "downloaded" | "no-license" | "update-failed" | "download-failed";

export function geoLitePath(env: NodeJS.ProcessEnv) {
	return env.GEOLITE_DB_PATH || ".local/GeoLite2-City.mmdb";
}

export function geolocationEnabled(env: NodeJS.ProcessEnv) {
	return env.DISABLE_TRACKING !== "true" && env.DISABLE_IP_TRACKING !== "true";
}

export async function refreshGeoLite(
	env: NodeJS.ProcessEnv,
	start: (update: boolean) => void,
): Promise<Update> {
	if (!geolocationEnabled(env)) return "disabled";
	return withMaintenanceLock(env, "geolocation-db-update", (lease) => updateGeoLite(env, start, lease));
}

async function updateGeoLite(
	env: NodeJS.ProcessEnv,
	start: (update: boolean) => void,
	lease?: MaintenanceLease,
): Promise<Update> {
	const path = geoLitePath(env);
	const file = Bun.file(path);
	const exists = await file.exists();
	if (exists && Date.now() - file.lastModified < refreshAfter) return "current";
	start(exists);
	const license = env.GEOLITE_LICENSE_KEY;
	if (!license && !env.GEOLITE_DOWNLOAD_URL) return "no-license";
	try {
		const url = new URL(env.GEOLITE_DOWNLOAD_URL || "https://download.maxmind.com/app/geoip_download");
		if (url.protocol !== "https:" && url.protocol !== "http:")
			throw new Error("Invalid GeoLite download URL");
		// An operator-supplied mirror does not receive MaxMind credentials.
		if (!env.GEOLITE_DOWNLOAD_URL) {
			url.search = new URLSearchParams({
				edition_id: "GeoLite2-City",
				license_key: license ?? "",
				suffix: "tar.gz",
			}).toString();
		}
		const timeout = AbortSignal.timeout(120_000);
		const response = await fetch(url, {
			signal: lease ? AbortSignal.any([timeout, lease.signal]) : timeout,
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error("GeoLite download failed");
		}
		const archive = new Bun.Archive(await response.arrayBuffer());
		const files = await archive.files(["GeoLite2-City.mmdb", "**/GeoLite2-City.mmdb"]);
		const member = files.values().next().value;
		if (files.size !== 1 || !member)
			throw new Error("GeoLite archive must contain a single City database");
		await loadGeoIpLookup(member);

		const parent = dirname(path);
		await mkdir(parent, { recursive: true });
		const temp = await mkdtemp(join(parent, ".geolite-"));
		try {
			const staging = join(temp, "GeoLite2-City.mmdb");
			await Bun.write(staging, member);
			if (lease) await lease.verify();
			await rename(staging, path);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
		return "downloaded";
	} catch {
		lease?.signal.throwIfAborted();
		// Do not print transport errors that may include the URL's license key.
		return exists ? "update-failed" : "download-failed";
	}
}
