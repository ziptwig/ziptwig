import { responseDate } from "../../../domain/shared/dates";
import { type MatomoTracker, matomoTracker } from "../../../infrastructure/bun/visits/matomo";
import { historicalVisits } from "../../../infrastructure/database/visits/maintenance";
import { CommandError, type Context } from "../console/context";
import { block, color, exception } from "../console/terminal";
import { load } from "../environment";
import { consoleDate } from "../links/input";

function trackerDate(isoDate: string) {
	return `${isoDate.slice(0, 10)} ${isoDate.slice(11, 19)}`;
}

export async function sendVisitsToMatomo(ctx: Context) {
	const enabled = await load("MATOMO_ENABLED");
	if (!enabled || enabled === "0" || enabled === "false") {
		ctx.print(block("WARNING", "Matomo integration is not enabled in this Shlink instance"));
		throw new CommandError("", 2);
	}
	const zone = ctx.env.TIMEZONE || "UTC";
	const start = consoleDate(ctx.value("since"), zone);
	const end = consoleDate(ctx.value("until"), zone);
	if (ctx.interactive) {
		const since = start && trackerDate(responseDate(start, zone));
		const until = end && trackerDate(responseDate(end, zone));
		const range = since
			? until
				? `Between ${since} and ${until}`
				: `Since ${since}`
			: until
				? `Until ${until}`
				: "All time";
		ctx.print(
			block(
				"WARNING",
				[
					"You are about to send visits from this Shlink instance to Matomo",
					`Resolved date range -> ${range}`,
					"Shlink will not check for already sent visits, which could result in some duplications. Make sure you have verified only visits in the right date range are going to be sent.",
				].join("\n\n"),
			),
		);
		if (!(await ctx.confirm("Continue?", false))) throw new CommandError("", 2);
	}
	const origin = new URL(ctx.origin);
	const basePath = ctx.env.BASE_PATH ?? "";
	let tracker: MatomoTracker | undefined;
	let successful = 0;
	let failed = 0;
	for await (const visit of historicalVisits(ctx.db, { start, end })) {
		const domain = visit.domain || origin.host;
		const orphan = visit.code === null;
		try {
			tracker ??= await matomoTracker(load);
			await tracker({
				url:
					visit.code === null
						? visit.visitedUrl
						: `${origin.protocol}//${new URL(`${origin.protocol}//${domain}`).hostname}${basePath}/${visit.code}`,
				title: visit.title ?? "",
				date: trackerDate(visit.date),
				referrer: visit.referer,
				userAgent: visit.userAgent,
				remoteAddr: visit.remoteAddr,
				visitType: visit.type ?? "valid_short_url",
				isOrphan: orphan,
				domain,
				location: JSON.parse(visit.location),
			});
			successful++;
			if (!ctx.quiet) process.stdout.write(".");
		} catch (error) {
			failed++;
			if (!ctx.quiet) {
				process.stdout.write(color("E", "37;41", ctx.ansi));
				if (ctx.flag("verbose") && error instanceof Error) {
					process.stdout.write(exception(error.message, undefined, ctx.ansi));
				}
			}
		}
	}
	if (successful || failed) ctx.print("");
	else {
		const message = block("INFO", "There was no visits matching provided date range.");
		ctx.print(ctx.interactive ? message.slice(1) : message);
		return;
	}
	if (failed && successful)
		ctx.print(block("WARNING", `${successful} visits sent to Matomo. ${failed} failed.`));
	else if (failed) ctx.print(block("ERROR", `Failed to send ${failed} visits to Matomo.`));
	else ctx.print(block("OK", `${successful} visits sent to Matomo.`));
}
