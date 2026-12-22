import {
	type MaintenanceLease,
	withMaintenanceLock,
} from "../../../infrastructure/bun/maintenance-lock";
import { type GeoIpLookup, loadGeoIpLookup } from "../../../infrastructure/bun/visits/geo-ip";
import {
	geoLitePath,
	geolocationEnabled,
	refreshGeoLite,
} from "../../../infrastructure/bun/visits/geolite";
import {
	replaceVisitLocation,
	visitsToLocate,
} from "../../../infrastructure/database/visits/maintenance";
import { normalizeLocation } from "../../http/visits/location";
import { CommandError, type Context } from "../console/context";
import { block } from "../console/terminal";

async function updateDatabase(ctx: Context) {
	const result = await refreshGeoLite(ctx.env, (update) =>
		ctx.print(` ${update ? "Updating" : "Downloading"} GeoLite2 db file...`),
	);
	switch (result) {
		case "disabled":
		case "current":
			ctx.print(block("INFO", "GeoLite2 db file is up to date."));
			return 0;
		case "downloaded":
			ctx.print(block("OK", "GeoLite2 db file properly downloaded."));
			return 0;
		case "no-license":
			ctx.print(
				block(
					"WARNING",
					"It was not possible to download GeoLite2 db, because a license was not provided.",
				),
			);
			return 2;
		case "update-failed":
			ctx.print(
				block(
					"WARNING",
					"GeoLite2 db file update failed. Visits will continue to be located with the old version.",
				),
			);
			return 2;
		case "download-failed":
			ctx.print(
				block("ERROR", "GeoLite2 db file download failed. It will not be possible to locate visits."),
			);
			return 1;
	}
}

export async function downloadGeoLite(ctx: Context) {
	const status = await updateDatabase(ctx);
	if (status !== 0) throw new CommandError("", status);
}

export async function locateVisits(ctx: Context) {
	const retry = ctx.flag("retry");
	const all = ctx.flag("all") && retry;
	if (ctx.flag("all") && !retry) {
		ctx.print("The --all flag has no effect on its own. You have to provide it together with --retry.");
	}
	if (all) {
		ctx.print(
			block(
				"WARNING",
				"You are about to process the location of all existing visits your short URLs received.\n\nSince shlink saves visitors IP addresses anonymized, you could end up losing precision on some of your visits.\n\nAlso, if you have a large amount of visits, this can be a very time consuming process. Continue at your own risk.",
			),
		);
		if (!(await ctx.confirm("Do you want to proceed?", false)))
			throw new CommandError("Execution aborted");
	}
	const processed = await withMaintenanceLock(
		ctx.env,
		"visit:locate",
		(lease) => locate(ctx, retry, all, lease),
		() => {
			ctx.print('Command "visit:locate" is already in progress. Skipping.');
			throw new CommandError("", 2);
		},
	);
	const success = block("OK", "Finished locating visits");
	ctx.print(processed ? success : success.slice(1));
}

async function locate(ctx: Context, retry: boolean, all: boolean, lease?: MaintenanceLease) {
	if ((await updateDatabase(ctx)) === 1)
		throw new CommandError("It is not possible to locate visits without a GeoLite2 db file.");
	if (!geolocationEnabled(ctx.env)) return false;
	const database = Bun.file(geoLitePath(ctx.env));
	let lookup: GeoIpLookup | undefined;
	if (await database.exists()) {
		try {
			lookup = await loadGeoIpLookup(database);
		} catch {
			throw new CommandError("It is not possible to locate visits with an invalid GeoLite2 db file.");
		}
	}
	if (lease) await lease.verify();
	let processed = false;
	const modes = all
		? (["all"] as const)
		: retry
			? (["pending", "empty"] as const)
			: (["pending"] as const);
	for (const mode of modes) {
		for await (const { id, remote_addr: ip, location } of visitsToLocate(ctx.db, mode)) {
			processed = true;
			const local = ip === "127.0.0.1";
			const metadata = ip && !local ? lookup?.(ip) : undefined;
			const result = normalizeLocation(metadata ?? {});
			const status = !ip
				? "Ignored visit with no IP address"
				: local
					? "Ignored localhost address"
					: result.isEmpty
						? "Could not locate address"
						: `Address located in "${result.countryName}"`;
			const renewal = lease?.checkpoint();
			if (renewal) await renewal;
			if (await replaceVisitLocation(ctx.db, id, location, result))
				ctx.print(`Processing IP ${ip ?? "?"} [${status}]`);
		}
	}
	return processed;
}
