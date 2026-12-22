import { deepStrictEqual, equal } from "node:assert/strict";
import { z } from "zod";
import type { ConfigurationClient } from "../../integration/configurations/client";
import type { Profile } from "./profiles";
import type { collectRedirects } from "./redirects";
import { agent, destination, domain, duringRun, links, referer, scopedDomain, visits } from "./scenario";

const date = z.iso.datetime({ offset: true });

const location = z.object({
	countryCode: z.string(),
	countryName: z.string(),
	regionName: z.string(),
	cityName: z.string(),
	latitude: z.number(),
	longitude: z.number(),
	timezone: z.string(),
	isEmpty: z.boolean(),
});
const visit = z.looseObject({
	date,
	visitedUrl: z.string(),
	redirectUrl: z.string().nullable(),
	referer: z.string(),
	userAgent: z.string(),
	visitLocation: location.nullable(),
	potentialBot: z.boolean(),
});
const report = z.object({
	visits: z.object({
		data: z.array(visit),
		pagination: z.object({
			currentPage: z.number().int(),
			pagesCount: z.number().int(),
			itemsPerPage: z.number().int(),
			itemsInCurrentPage: z.number().int(),
			totalItems: z.number().int(),
		}),
	}),
});
const totals = z.object({ total: z.number().int(), nonBots: z.number().int(), bots: z.number().int() });
const globalReport = z.object({ visits: z.object({ nonOrphanVisits: totals, orphanVisits: totals }) });

export async function collectVisits(
	{ api, denied, observations, started }: ConfigurationClient,
	profile: Profile,
	{
		apiKey,
		author,
		team,
		noOrphans,
	}: { apiKey: string; author: string; team: string; noOrphans: string },
	{ forwarded, query, expectedOrphans }: Awaited<ReturnType<typeof collectRedirects>>,
) {
	const { settings, matrix } = profile;
	const geolocation = matrix?.levels.geolocation ?? true;
	const enabled = settings.DISABLE_TRACKING !== "true";
	const recordOrphans = enabled && settings.TRACK_ORPHAN_VISITS !== "false";
	const byVisitedUrl = (a: { visitedUrl: string }, b: { visitedUrl: string }) =>
		a.visitedUrl.localeCompare(b.visitedUrl);

	async function visitReport(path: string, expectedCount: number, key?: string) {
		const {
			visits: { data, pagination },
		} = await api(path, 200, report, { key });
		equal(data.length, expectedCount, `${path}: visit count`);
		equal(pagination.totalItems, expectedCount, `${path}: persisted total`);
		const saved = data.map(({ date, ...row }) => {
			duringRun(date, started);
			equal(row.referer, settings.DISABLE_REFERRER_TRACKING === "true" ? "" : referer);
			equal(row.userAgent, settings.DISABLE_UA_TRACKING === "true" ? "" : agent);
			equal(row.potentialBot, false);
			if (settings.DISABLE_IP_TRACKING === "true") equal(row.visitLocation, null);
			else if (!geolocation) equal(row.visitLocation?.isEmpty, true);
			else {
				equal(row.visitLocation?.countryCode, "CA");
				equal(row.visitLocation?.cityName, "Montréal");
				equal(row.visitLocation?.isEmpty, false);
			}
			return row;
		});
		observations.push({
			data: saved.toSorted(byVisitedUrl),
			pagination,
		});
		return saved;
	}
	const linkedCount = Number(enabled);
	const linked = await visitReport(`${links}/forward/visits`, linkedCount);
	const expectedLinked = enabled
		? [{ visitedUrl: `http://${domain}/forward?${query}`, redirectUrl: forwarded }]
		: [];
	deepStrictEqual(
		linked.map(({ visitedUrl, redirectUrl }) => ({ visitedUrl, redirectUrl })),
		expectedLinked,
	);
	await denied(`${links}/forward/visits`, 404, "short-url-not-found", { key: team });
	const sealedVisits = await visitReport(
		`${links}/sealed/visits?domain=${scopedDomain}`,
		enabled ? 1 : 0,
		team,
	);
	if (enabled) {
		equal(sealedVisits[0].visitedUrl, `http://${scopedDomain}/sealed?${query}`);
		equal(sealedVisits[0].redirectUrl, destination);
	}
	const orphanCount = recordOrphans ? expectedOrphans.length : 0;
	const orphans = await visitReport(`${visits}/orphan`, orphanCount);
	deepStrictEqual(
		orphans
			.map(({ visitedUrl, redirectUrl, type }) => ({ visitedUrl, redirectUrl, type }))
			.sort(byVisitedUrl),
		recordOrphans ? expectedOrphans.sort(byVisitedUrl) : [],
	);
	await visitReport(`${visits}/orphan`, 0, noOrphans);
	for (const [role, key, linkedTotal, orphanTotal] of [
		["administrator", apiKey, linkedCount + Number(enabled), orphanCount],
		["author", author, 0, orphanCount],
		["domain", team, Number(enabled), orphanCount],
		["no-orphans", noOrphans, linkedCount + Number(enabled), 0],
	] as const) {
		const global = await api(visits, 200, globalReport, { key });
		deepStrictEqual(
			global.visits,
			{
				nonOrphanVisits: { total: linkedTotal, nonBots: linkedTotal, bots: 0 },
				orphanVisits: { total: orphanTotal, nonBots: orphanTotal, bots: 0 },
			},
			`${profile.name}: ${role} visit totals`,
		);
		observations.push(global);
	}
	return { observations, linkedVisits: linkedCount + sealedVisits.length, orphanVisits: orphans.length };
}
