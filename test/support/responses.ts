import { z } from "zod";

export const shortLink = z.object({ shortCode: z.string(), shortUrl: z.string() });

const visit = z.looseObject({
	date: z.string(),
	userAgent: z.string(),
	potentialBot: z.boolean(),
	visitedUrl: z.string(),
});
const report = z.object({ visits: z.object({ data: z.array(visit), pagination: z.looseObject({}) }) });

export async function readVisits(response: Response) {
	return report.parse(await response.json()).visits;
}
