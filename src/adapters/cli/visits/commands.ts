import type { Command } from "../console/context";
import { downloadGeoLite, locateVisits } from "./geolocation";
import { sendVisitsToMatomo } from "./matomo";
import { deleteVisitReport, listVisits } from "./reports";

export const visitCommands = {
	"visit:orphan": { run: (ctx) => listVisits(ctx, "orphan") },
	"visit:non-orphan": { run: (ctx) => listVisits(ctx, "non-orphan") },
	"short-url:visits": { run: (ctx) => listVisits(ctx, "link") },
	"tag:visits": { run: (ctx) => listVisits(ctx, "tag") },
	"domain:visits": { run: (ctx) => listVisits(ctx, "domain") },
	"visit:orphan-delete": { run: (ctx) => deleteVisitReport(ctx, false) },
	"short-url:visits-delete": { run: (ctx) => deleteVisitReport(ctx, true) },
	"visit:download-db": { run: downloadGeoLite },
	"visit:locate": { run: locateVisits },
	"integration:matomo:send-visits": { run: sendVisitsToMatomo },
} satisfies Record<string, Command>;
