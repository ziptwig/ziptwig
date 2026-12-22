import { authority } from "../../../domain/shared/configuration";
import { isDomain, isRecord } from "../../../domain/shared/validation";
import {
	consoleLinkDomain,
	expiredConsoleLinks,
} from "../../../infrastructure/database/links/maintenance";
import { deleteStoredLink, findStoredLink } from "../../../infrastructure/database/links/store";
import { defaults } from "../../../runtime/settings";
import { trim } from "../../http/links/input";
import { type Command, CommandError, type Context, RequestError } from "../console/context";
import { block } from "../console/terminal";
import {
	codeArgument,
	failure,
	integer,
	linkData,
	linkPath,
	longUrlArgument,
	mapLinkData,
	mappingError,
	type SerializedLink,
	success,
} from "./input";
import { listShortUrls } from "./list";

function domainSuffix(domain: string | undefined) {
	return domain === undefined ? "" : ` for domain "${domain}"`;
}

function missing(ctx: Context, code: string, domain: string | undefined): never {
	return failure(ctx, `No URL found with short code "${code}"${domainSuffix(domain)}`);
}

async function deleteShortUrl(ctx: Context) {
	const code = await codeArgument(ctx);
	const requestedDomain = ctx.value("domain");
	const domain = consoleLinkDomain(requestedDomain);
	if (domain === undefined) missing(ctx, code, requestedDomain);
	const setting = ctx.env.DELETE_SHORT_URL_THRESHOLD ?? defaults.DELETE_SHORT_URL_THRESHOLD;
	const threshold = setting && !ctx.flag("ignore-threshold") ? Number(setting) : null;
	if (!(await deleteStoredLink(ctx.db, domain, code, threshold, {}))) {
		if (threshold === null || !(await findStoredLink(ctx.db, domain, code, {})))
			missing(ctx, code, requestedDomain);
		ctx.print(
			`Impossible to delete short URL with short code "${code}"${domainSuffix(requestedDomain)}, since it has more than "${threshold}" visits.`,
		);
		if (!(await ctx.confirm("Do you want to delete it anyway?", false))) {
			ctx.print(block("WARNING", "Short URL was not deleted."));
			throw new CommandError("", 2);
		}
		if (!(await deleteStoredLink(ctx.db, domain, code, null, {}))) missing(ctx, code, requestedDomain);
	}
	success(ctx, `Short URL with short code "${code}" successfully deleted.`);
}

async function deleteExpired(ctx: Context) {
	const dryRun = ctx.flag("dry-run");
	if (!ctx.flag("force") && ctx.interactive && !dryRun) {
		ctx.print(
			block(
				"WARNING",
				"Careful!\n\nYou are about to perform a destructive operation that can result in deleted short URLs and visits.\n\nThis action cannot be undone. Proceed at your own risk",
			),
		);
		if (!(await ctx.confirm("Continue?", false))) throw new CommandError("", 2);
	}
	const count = await expiredConsoleLinks(ctx.db, ctx.flag("evaluate-max-visits"), dryRun);
	success(
		ctx,
		dryRun
			? `There are ${count} expired short URLs matching provided conditions`
			: `${count} expired short URLs have been deleted`,
	);
}

export const linkCommands = {
	"short-url:create": {
		async run(ctx) {
			const longUrl = await longUrlArgument(ctx);
			const creation: Record<string, unknown> = { ...linkData(ctx), longUrl };
			const length = ctx.value("short-code-length");
			if (length !== undefined)
				creation.shortCodeLength = Math.max(4, integer(length, "short-code-length"));
			const domain = ctx.value("domain");
			const custom = ctx.value("custom-slug");
			const prefix = ctx.value("path-prefix");
			mapLinkData(ctx, creation, "ShortUrlCreation");
			if (domain !== undefined) {
				const parts = domain.split(":");
				const host = parts[0];
				const validHost = isDomain(host) && (host.toLowerCase() !== "localhost" || host === "localhost");
				if (!validHost || !isDomain(domain)) {
					const message =
						parts.length > 2
							? 'Provided value, once split using the ":" separator, returned more than 2 parts'
							: validHost
								? "The port part of the value is not valid. It must be a number between 1 and 65535"
								: "The host part of the value is not valid. It must be a hostname or IP address";
					mappingError("ShortUrlCreation", "domain", message);
				}
				creation.domain = domain;
			}
			if (custom !== undefined) creation.customSlug = custom;
			if (prefix !== undefined) {
				// For an explicitly empty custom slug, the prefix is the whole final slug.
				if (custom !== undefined && trim(custom) === "") creation.customSlug = prefix;
				else creation.pathPrefix = prefix;
			}
			if (/[:?#[\]@]/.test(`${custom ?? ""}${prefix ?? ""}`))
				throw new CommandError("URL-reserved characters cannot be used in a custom slug or path prefix");
			creation.findIfExists = ctx.flag("find-if-exists");
			let result: SerializedLink;
			try {
				result = await ctx.request<SerializedLink>("POST", "/short-urls", creation);
			} catch (error) {
				if (
					error instanceof RequestError &&
					isRecord(error.data) &&
					typeof error.data.type === "string" &&
					error.data.type.endsWith("/non-unique-slug") &&
					typeof error.data.customSlug === "string"
				)
					failure(
						ctx,
						`Provided slug "${error.data.customSlug}" is already in use${domainSuffix(error.data.domain === undefined ? undefined : domain)}.`,
					);
				throw error;
			}
			ctx.print(`Processed long URL: ${result.longUrl}\nGenerated short URL: ${result.shortUrl}`);
		},
	},
	"short-url:edit": {
		async run(ctx) {
			const code = await codeArgument(ctx);
			const body = linkData(ctx);
			body.longUrl = ctx.value("long-url");
			mapLinkData(ctx, body, "ShortUrlEdition");
			const requestedDomain = ctx.value("domain");
			const domain = consoleLinkDomain(requestedDomain);
			const identifier = requestedDomain === undefined ? code : `${requestedDomain}/${code}`;
			const notFound = `Short URL not found for "${identifier}"`;
			if (
				domain === undefined ||
				(requestedDomain !== undefined &&
					(domain === new URL(ctx.origin).host || authority(ctx.origin, domain) !== domain))
			)
				failure(ctx, notFound);
			try {
				const link = await ctx.request<SerializedLink>("PATCH", linkPath(code, domain), body);
				success(ctx, `Short URL "${link.shortUrl}" properly edited`);
			} catch (error) {
				if (!(error instanceof RequestError) || error.responseStatus !== 404) throw error;
				failure(ctx, notFound);
			}
		},
	},
	"short-url:resolve": {
		async run(ctx) {
			const code = await codeArgument(
				ctx,
				"A short code was not provided. Which short code do you want to resolve?",
			);
			const requestedDomain = ctx.value("domain");
			const domain = consoleLinkDomain(requestedDomain);
			const link = domain === undefined ? null : await findStoredLink(ctx.db, domain, code, {});
			if (!link) missing(ctx, code, requestedDomain);
			ctx.print(`Long URL: ${link.long_url}`);
		},
	},
	"short-url:list": { run: listShortUrls },
	"short-url:delete": { run: deleteShortUrl },
	"short-url:delete-expired": { run: deleteExpired },
} satisfies Record<string, Command>;
