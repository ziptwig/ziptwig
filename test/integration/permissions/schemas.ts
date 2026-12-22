import { z } from "zod";

const page = z.object({
	totalItems: z.number(),
	currentPage: z.number(),
	itemsInCurrentPage: z.number(),
	itemsPerPage: z.number(),
	pagesCount: z.number(),
});
export const link = z.object({ shortUrl: z.string(), domain: z.string().nullable() });
export const linkList = z.object({ shortUrls: z.object({ data: z.array(link), pagination: page }) });
export const domainList = z.object({
	domains: z.object({ data: z.array(z.object({ domain: z.string() })) }),
});
export const tags = z.object({ tags: z.object({ data: z.array(z.string()), pagination: page }) });
const counts = z.object({ total: z.number(), bots: z.number(), nonBots: z.number() });
export const stats = z.object({
	tags: z.object({
		data: z.array(z.object({ tag: z.string(), shortUrlsCount: z.number(), visitsSummary: counts })),
		pagination: page,
	}),
});
export const visit = z.object({ visitedUrl: z.string(), redirectUrl: z.string().nullable() });
export const visitList = z.object({ visits: z.object({ data: z.array(visit), pagination: page }) });
export const visits = z.object({ visits: z.object({ nonOrphanVisits: counts, orphanVisits: counts }) });
