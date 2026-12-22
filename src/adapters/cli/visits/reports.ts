import { stringify } from "csv-stringify/sync";
import { responseDate } from "../../../domain/shared/dates";
import { findStoredLink } from "../../../infrastructure/database/links/store";
import { deleteVisits } from "../../../infrastructure/database/reports";
import {
	readVisits,
	type Visit,
	type VisitSelection,
	visibleDomain,
	visibleTag,
} from "../../../infrastructure/database/visits/reports";
import { CommandError, type Context } from "../console/context";
import { block } from "../console/terminal";
import { codeArgument, consoleDate } from "../links/input";

const headers = [
	"Date",
	"Potential bot",
	"User agent",
	"Referer",
	"Country",
	"Region",
	"City",
	"Visited URL",
	"Redirect URL",
	"Type",
];
const orphanTypes = ["invalid_short_url", "base_url", "regular_404"];
const formats = ["full", "paginated", "csv"];

type VisitLocation = { countryName?: string; regionName?: string; cityName?: string };

function row(visit: Visit, zone: string) {
	const location: VisitLocation | null = JSON.parse(visit.location);
	return [
		responseDate(visit.date, zone),
		visit.potentialBot ? "Potential bot" : "",
		visit.userAgent,
		visit.referer,
		location?.countryName ?? "Unknown",
		location?.regionName ?? "Unknown",
		location?.cityName ?? "Unknown",
		(visit.type === "imported" && !visit.visitedUrl ? null : visit.visitedUrl) ?? "Unknown",
		visit.redirectUrl ?? "Unknown",
		visit.type ?? "valid_short_url",
	];
}

function csv(rows: string[][]) {
	const escapeFormula = (cell: string) => (/^[=+@\t\r'-]/.test(cell) ? `'${cell}` : cell);
	// Shlink's CSV writer quotes whitespace and backslashes as well as delimiters.
	return stringify(
		rows.map((cells) => cells.map(escapeFormula)),
		{
			quoted_match: /[\\\r\t ]/,
			eof: false,
		},
	).replaceAll(/\\""/g, '\\"');
}

function option(ctx: Context, name: string, supported: string[], fallback?: string) {
	const value = ctx.value(name) ?? fallback;
	if (value !== undefined && !supported.includes(value)) {
		throw new CommandError(
			`The value "${value}" is not valid for the "${name}" option. Supported values are ${supported.map((item) => `"${item}"`).join(", ")}.`,
		);
	}
	return value;
}

type Report = "orphan" | "non-orphan" | "link" | "tag" | "domain";

async function argument(ctx: Context, name: string, prompt: string) {
	if (ctx.args[0] !== undefined) return ctx.args[0];
	if (ctx.interactive) {
		const value = await ctx.ask(prompt);
		ctx.print("");
		if (value) return value;
	}
	throw new CommandError(`Not enough arguments (missing: "${name}").`);
}

async function reportSelection(
	ctx: Context,
	report: Report,
	target: string | undefined,
	type: string | null,
): Promise<VisitSelection | null> {
	const domain = ctx.value("domain");
	if (report === "orphan") {
		return {
			kind: "orphan",
			type,
			domain: domain === "DEFAULT" ? new URL(ctx.origin).host : (domain ?? null),
		};
	}
	if (report === "link" && target !== undefined) {
		const link = domain === "" ? null : await findStoredLink(ctx.db, domain ?? "", target, {});
		if (!link) {
			throw new CommandError(
				`No URL found with short code "${target}"${domain === undefined ? "" : ` for domain "${domain}"`}`,
			);
		}
		return { kind: "link", id: link.id };
	}
	if (report === "domain" && target !== undefined) {
		if (target === "DEFAULT") return { kind: "linked", tag: null, domain: "" };
		if (!target || !(await visibleDomain(ctx.db, {}, target))) {
			throw new CommandError(`Domain with authority "${target}" could not be found`);
		}
		return { kind: "linked", tag: null, domain: target };
	}
	const tag = report === "tag" ? (target ?? null) : null;
	if (tag !== null && !(await visibleTag(ctx.db, {}, tag))) {
		throw new CommandError(`Tag with name "${tag}" could not be found`);
	}
	if (domain === "") return null;
	return { kind: "linked", tag, domain: domain === "DEFAULT" ? "" : (domain ?? null) };
}

export async function listVisits(ctx: Context, report: Report) {
	const target =
		report === "link"
			? await codeArgument(ctx, "Which short code do you want to use?")
			: report === "domain"
				? await argument(ctx, "domain", "For what domain do you want to get visits?")
				: report === "tag"
					? await argument(ctx, "tag", "For what tag do you want to get visits")
					: undefined;
	const format = option(ctx, "format", formats, "full");
	const type = report === "orphan" ? (option(ctx, "type", orphanTypes) ?? null) : null;
	const zone = ctx.env.TIMEZONE || "UTC";
	const filter = {
		start: consoleDate(ctx.value("start-date"), zone),
		end: consoleDate(ctx.value("end-date"), zone),
		excludeBots: false,
		cli: true,
	};
	const selection = await reportSelection(ctx, report, target, type);
	if (ctx.quiet) return;
	const render = (rows: string[][], page: number, pages: number) => {
		if (format === "csv") {
			if (page === 1) rows.unshift(headers);
			ctx.print(csv(rows));
		} else {
			ctx.table(headers, rows, { footer: `Page ${page} of ${pages}` });
		}
	};
	if (selection === null) {
		render([], 1, 1);
		return;
	}
	const size = format === "full" ? null : 1000;
	const { data, total, chunk, next } = await readVisits(ctx.db, {}, selection, filter, {
		currentPage: 1,
		size,
		offset: 0,
	});
	const pageSize = size ?? Math.max(1, total);
	const pages = Math.max(1, Math.ceil(total / pageSize));
	let batch = data;
	let cursor = batch.at(-1)?.id;
	for (let page = 1; page <= pages; page++) {
		const count = Math.min(pageSize, total - (page - 1) * pageSize);
		const rows: string[][] = [];
		for (;;) {
			for (const visit of batch) rows.push(row(visit, zone));
			if (rows.length === count || cursor === undefined) break;
			batch = await next(cursor, Math.min(chunk, count - rows.length));
			cursor = batch.at(-1)?.id;
		}
		render(rows, page, pages);
		if (page < pages && cursor !== undefined) {
			batch = await next(cursor, Math.min(chunk, pageSize, total - page * pageSize));
			cursor = batch.at(-1)?.id;
		} else if (cursor === undefined) {
			break;
		}
	}
}

export async function deleteVisitReport(ctx: Context, linked: boolean) {
	const code = linked ? await codeArgument(ctx) : null;
	const domain = ctx.value("domain");
	const what = linked ? "all visits for a short URL" : "all orphan visits";
	ctx.print(block("WARNING", `You are about to delete ${what}. This operation cannot be undone`));
	if (!(await ctx.confirm("Do you want to proceed?", false))) {
		const message = block("INFO", "Operation aborted");
		ctx.print(ctx.interactive ? message : message.slice(1));
		return;
	}
	const link =
		code === null || domain === "" ? null : await findStoredLink(ctx.db, domain ?? "", code, {});
	if (code !== null && link === null) {
		ctx.print(
			block("WARNING", `Short URL not found for "${domain === undefined ? code : `${domain}/${code}`}"`),
		);
		throw new CommandError("", 2);
	}
	ctx.print(block("OK", `Successfully deleted ${await deleteVisits(ctx.db, link?.id ?? null)} visits`));
}
