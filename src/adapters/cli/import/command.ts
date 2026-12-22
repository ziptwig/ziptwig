import { parseRules } from "../../../domain/redirects/rule";
import { authority } from "../../../domain/shared/configuration";
import { iso } from "../../../domain/shared/dates";
import { isUrl } from "../../../domain/shared/validation";
import {
	findImportedLink,
	type ImportIdentity,
	importHistory,
	insertImportedLink,
	replaceImportedRules,
} from "../../../infrastructure/database/links/import-history";
import { codeGenerator } from "../../../infrastructure/services/short-code";
import { CommandError, type Context } from "../console/context";
import { block, color } from "../console/terminal";
import { bitly } from "./bitly";
import { shlink } from "./shlink";
import { choose, csv, type Imported, kutt, SourceError, yourls } from "./sources";

const sources = { bitly, yourls, csv, shlink, kutt };

function isSource(source: string): source is keyof typeof sources {
	return Object.hasOwn(sources, source);
}

function title(ctx: Context, text: string) {
	ctx.print(`\n${color(`${text}\n${"=".repeat(text.length)}`, "33", ctx.ansi)}\n`);
}

async function save(ctx: Context, source: keyof typeof sources, input: Imported, generate: boolean) {
	const { code, longUrl, created, visits } = input;
	if (!isUrl(longUrl)) {
		ctx.print(` ${longUrl}: ${color("Skipped", "33", ctx.ansi)}. Reason: Invalid long URL.`);
		return;
	}
	const authorityValue = input.domain ? authority(ctx.origin, input.domain) : "";
	if (authorityValue === null) {
		ctx.print(` ${longUrl}: ${color("Skipped", "33", ctx.ansi)}. Reason: Invalid domain.`);
		return;
	}
	const domain = authorityValue === new URL(ctx.origin).host ? "" : authorityValue;
	const identity: ImportIdentity = { source, code, domain };
	const parsed = parseRules(input.rules ?? [], ctx.env.TIMEZONE || "UTC");
	if (parsed.kind !== "valid") throw new Error("Invalid imported redirect rules.");
	const rules = JSON.stringify(parsed.rules);
	const existing = await findImportedLink(ctx.db, identity);
	let result = existing ? { target: existing, created: false } : null;
	if (!result) {
		const insert = (localCode: string) =>
			insertImportedLink(ctx.db, identity, {
				code: localCode,
				longUrl,
				created: created ?? iso(),
				tags: input.tags ? [...new Set(input.tags)] : [],
				title: input.title ?? null,
				validSince: input.validSince ?? null,
				validUntil: input.validUntil ?? null,
				maxVisits: input.maxVisits ?? null,
				crawlable: input.crawlable ?? false,
				forwardQuery: input.forwardQuery ?? true,
				rules,
			});
		if (!generate) {
			const slug = source === "shlink" ? code : code.replace(/[ /]/g, "-");
			if (/[:?#[\]@]/.test(slug)) {
				ctx.print(
					` ${longUrl}: ${color("Skipped", "33", ctx.ansi)}. Reason: URL-reserved characters cannot be used in a custom slug or path prefix.`,
				);
				return;
			}
			result = await insert(slug);
			if (!result) {
				const resolution = await choose(
					ctx,
					`Failed to import URL "${longUrl}" because its short-code "${code}" is already in use. Do you want to generate a new one or skip it?`,
					[
						["0", "Generate new short-code"],
						["1", "Skip"],
					],
					"1",
				);
				if (resolution === "1") {
					ctx.print(` ${longUrl}: ${color("Error", "31", ctx.ansi)}`);
					return;
				}
			}
		}
		if (!result) {
			const next = codeGenerator(generate ? "strict" : ctx.env.SHORT_URL_MODE || "strict");
			while (!result) result = await insert(next(5));
		}
	}
	if (!result.created) await replaceImportedRules(ctx.db, result.target, rules);
	const count = visits ? await importHistory(ctx.db, visits, result.target) : 0;
	const markedCount = color(String(count), "32", ctx.ansi);
	const marked = result.created ? color("Imported", "32", ctx.ansi) : color("Skipped", "33", ctx.ansi);
	ctx.print(
		` ${longUrl}: ${marked}${!count ? "" : result.created ? ` with ${markedCount} visits` : `. Imported ${markedCount} visits`}`,
	);
}

export async function importLinks(ctx: Context) {
	const source = ctx.args[0] ?? (await ctx.ask("What is the source you want to import from"));
	if (!source && !ctx.interactive) throw new CommandError('Not enough arguments (missing: "source").');
	if (!isSource(source)) {
		const supported = Object.keys(sources)
			.map((name) => `"${name}"`)
			.join(", ");
		throw new CommandError(
			`The value "${source}" is not valid for the "source" argument. Supported values are ${supported}.`,
		);
	}
	if (ctx.flag("extended") && source !== "shlink")
		throw new CommandError("The --extended option requires the shlink source.");

	try {
		const { links, orphans, generate, finish } = await sources[source](ctx);
		title(ctx, "Importing short URLs");
		let warnAboutPaths = source === "shlink" && ctx.env.MULTI_SEGMENT_SLUGS_ENABLED !== "true";
		for await (const link of links) {
			if (warnAboutPaths && link.code.includes("/")) {
				ctx.print(
					block(
						"WARNING",
						"Set MULTI_SEGMENT_SLUGS_ENABLED=true on the server to resolve imported multi-segment links.",
					),
				);
				warnAboutPaths = false;
			}
			await save(ctx, source, link, generate ?? false);
		}
		if (orphans) {
			title(ctx, "Importing orphan visits");
			const count = await importHistory(ctx.db, orphans);
			ctx.print(` ${color(`Imported ${count}`, "32", ctx.ansi)} orphan visits.`);
		}
		await finish?.();
		ctx.print(block("OK", "Data properly imported!"));
	} catch (error) {
		if (!(error instanceof SourceError)) throw error;
		ctx.print(
			error.continueToken
				? block(
						"WARNING",
						`Not all URLs were properly imported. Wait a few minutes, and then try executing this command again, providing "${error.continueToken}" when the "continue token" is requested. That will ensure already processed URLs are skipped.`,
					)
				: block("ERROR", "An error occurred while importing URLs."),
		);
		throw new CommandError(ctx.flag("verbose") ? error.message : "");
	}
}
