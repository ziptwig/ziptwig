import { iso, responseDate } from "../../../domain/shared/dates";
import { matchesAddress, trackingExclusions, visitAddress } from "../../../domain/visits/address";
import { isCrawler } from "../../../domain/visits/crawler-detect";
import {
	findVisitedLink,
	insertLinkedVisit,
	insertOrphanVisit,
} from "../../../infrastructure/database/redirects";
import { trackerDate } from "../../../infrastructure/services/matomo";
import { publish } from "../events/mercure";
import { serialize, shortUrl } from "../links/handlers";
import type { Context } from "../shared/context";
import { visitorLocation } from "../visits/location";

export type OrphanType = "base_url" | "regular_404" | "invalid_short_url";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

function savedHeader(header: string, limit: number) {
	const bytes = header.slice(0, limit);
	// Fetch exposes HTTP header bytes as a ByteString. Decode only the part
	// that is saved, replacing incomplete or invalid sequences for JSON.
	return /[\u0080-\u00ff]/.test(bytes)
		? decoder.decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)))
		: bytes;
}

function optedOut(params: URLSearchParams, name: string) {
	if (params.has(name)) return true;
	// Shlink checks the top-level PHP query key, not its raw spelling.
	for (const key of params.keys()) {
		const nul = key.indexOf("\0");
		const decoded = (nul < 0 ? key : key.slice(0, nul)).replace(/^ +/, "");
		const array = decoded.indexOf("[");
		const root = array >= 0 && decoded.includes("]", array + 1) ? decoded.slice(0, array) : decoded;
		if (root.replace(/[ .[]/g, "_") === name) return true;
	}
	return false;
}

export async function recordVisit(
	c: Context,
	target: number | OrphanType,
	redirectUrl: string | null,
): Promise<boolean> {
	const { env, request } = c;
	const orphan = typeof target === "string";
	if (
		request.method === "HEAD" ||
		env.DISABLE_TRACKING === "true" ||
		(orphan && env.TRACK_ORPHAN_VISITS !== "true") ||
		(env.DISABLE_TRACK_PARAM && optedOut(c.url.searchParams, env.DISABLE_TRACK_PARAM))
	)
		return true;
	const exclusions = env.DISABLE_TRACKING_FROM;
	if (
		exclusions &&
		matchesAddress(
			request.headers.get("CF-Connecting-IP"),
			typeof exclusions === "string" ? trackingExclusions(exclusions) : exclusions,
		)
	)
		return true;

	const agent = request.headers.get("User-Agent") ?? "";
	const visit = {
		date: iso(),
		referer:
			env.DISABLE_REFERRER_TRACKING === "true"
				? ""
				: savedHeader(request.headers.get("Referer") ?? "", 1024),
		userAgent: env.DISABLE_UA_TRACKING === "true" ? "" : savedHeader(agent, 512),
		visitLocation: visitorLocation(c),
		potentialBot: isCrawler(agent),
		visitedUrl: c.url.href.slice(0, 2048),
		redirectUrl: redirectUrl?.slice(0, 2048) ?? null,
	};
	// Keep the stored address out of the public Mercure payload.
	const remoteAddr =
		env.DISABLE_IP_TRACKING === "true"
			? null
			: visitAddress(request.headers.get("CF-Connecting-IP"), env.ANONYMIZE_REMOTE_ADDR !== "false");
	if (orphan) {
		await insertOrphanVisit(c.db, c.url.host, target, visit, remoteAddr);
	} else if (!(await insertLinkedVisit(c.db, target, visit, remoteAddr))) {
		return false;
	}
	const updates = env.MERCURE_PUBLIC_HUB_URL || env.brokers?.length;
	if (!updates && !env.trackPage) return true;
	const link = orphan ? null : await findVisitedLink(c.db, target);
	if (!orphan && !link) return true;
	if (env.trackPage) {
		const task = env
			.trackPage({
				url: link ? shortUrl(c.origin, env.BASE_PATH, link) : visit.visitedUrl,
				title: link?.title ?? "",
				date: trackerDate(visit.date),
				referrer: visit.referer,
				userAgent: visit.userAgent,
				remoteAddr,
				visitType: orphan ? target : "valid_short_url",
				isOrphan: orphan,
				domain: link?.domain || c.url.host,
				location: visit.visitLocation,
			})
			.catch(() => console.error("Matomo publication failed"));
		c.execution?.waitUntil(task);
	}
	if (updates) {
		const reportedVisit = { ...visit, date: responseDate(visit.date, env.TIMEZONE) };
		if (link)
			publish(c, [`new-visit/${link.code}`, "new-visit"], {
				visit: reportedVisit,
				shortUrl: serialize(c, link),
			});
		else publish(c, ["new-orphan-visit"], { visit: { ...reportedVisit, type: target } });
	}
	return true;
}
