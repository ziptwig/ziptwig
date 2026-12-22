import {
	type DomainRedirects,
	redirectFields,
	safeRedirect,
} from "../../../domain/redirects/domain-redirects";
import { findDomainRedirects } from "../../../infrastructure/database/redirects";
import { patchDomainRedirects } from "../../../infrastructure/database/reports";
import { CommandError, type Context } from "../console/context";
import { choose, message } from "./style";

interface Domain {
	domain: string;
	isDefault: boolean;
	redirects: DomainRedirects;
}

async function domains(ctx: Context) {
	const { domains } = await ctx.request<{ domains: { data: Domain[] } }>("GET", "/domains");
	return domains.data;
}

function formatRedirects({
	baseUrlRedirect,
	regular404Redirect,
	invalidShortUrlRedirect,
}: DomainRedirects) {
	return `* Base URL: ${baseUrlRedirect ?? "N/A"}\n* Regular 404: ${regular404Redirect ?? "N/A"}\n* Invalid short URL: ${invalidShortUrlRedirect ?? "N/A"}`;
}

export async function listDomains(ctx: Context) {
	const showRedirects = ctx.flag("show-redirects");
	const headers = ["Domain", "Is default"];
	if (showRedirects) headers.push('"Not found" redirects');
	const rows = (await domains(ctx)).map(({ domain, isDefault, redirects }) => {
		const row = [domain, isDefault ? "Yes" : "No"];
		if (showRedirects) row.push(formatRedirects(redirects));
		return row;
	});
	ctx.table(headers, rows, { separators: showRedirects });
}

async function askDomain(ctx: Context, items: Domain[]) {
	const existing = items.filter((item) => !item.isDefault).map((item) => item.domain);
	const newDomain = "<options=bold>New domain</>";
	if (existing.length) {
		const selected = await choose(ctx, "Select the domain to configure", [...existing, newDomain], {
			labels: [...existing, ctx.ansi ? "\x1b[1mNew domain\x1b[22m" : "New domain"],
		});
		if (!selected.includes("New domain")) return selected;
	}
	const answer = await ctx.ask("Domain authority for which you want to set specific redirects");
	return answer || undefined;
}

async function askRedirect(ctx: Context, question: string, current: string | null = null) {
	if (!ctx.interactive) return current;
	if (current === null) return (await ctx.ask(`${question} (Leave empty for no redirect)`)) || null;
	const action = await choose(ctx, question, [
		`Keep current one: [${current}]`,
		"Set new redirect URL",
		"Remove redirect",
	]);
	if (action === "Set new redirect URL") return (await ctx.ask("New redirect URL")) || null;
	if (action === "Remove redirect") return null;
	return current;
}

export async function configureDomainRedirects(ctx: Context) {
	const domain = ctx.args[0] ?? (ctx.interactive ? await askDomain(ctx, await domains(ctx)) : undefined);
	if (domain === undefined) throw new CommandError('Not enough arguments (missing: "domain").');
	// REST canonicalizes authorities. The console uses the exact argument instead.
	// Empty is reserved for the default domain in storage.
	if (domain === "") throw new CommandError("Provided data is not valid");
	if (ctx.args[0] === undefined) ctx.print("");
	const defaultAuthority = new URL(ctx.origin).host;
	const key = domain === defaultAuthority ? "" : domain;
	const current = await findDomainRedirects(ctx.db, key);
	const baseUrlRedirect = await askRedirect(
		ctx,
		"URL to redirect to when a user hits this domain's base URL",
		current?.base_url_redirect,
	);
	const regular404Redirect = await askRedirect(
		ctx,
		"URL to redirect to when a user hits a not found URL other than an invalid short URL",
		current?.regular_404_redirect,
	);
	const invalidShortUrlRedirect = await askRedirect(
		ctx,
		"URL to redirect to when a user hits an invalid short URL",
		current?.invalid_short_url_redirect,
	);
	const redirects = { baseUrlRedirect, regular404Redirect, invalidShortUrlRedirect };
	if (!redirectFields.every((field) => safeRedirect(redirects[field], ctx.origin)))
		throw new CommandError("Provided data is not valid");
	await patchDomainRedirects(ctx.db, key, redirects, { defaultAuthority });
	message(ctx, "OK", `"Not found" redirects properly set for "${domain}"`);
}
