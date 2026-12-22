import {
	type DomainRedirects,
	redirectFields,
	safeRedirect,
} from "../../../domain/redirects/domain-redirects";
import { authority } from "../../../domain/shared/configuration";
import type { Context } from "../console/context";
import { object, remote, rows, SourceError } from "./sources";

const globalSettings = {
	baseUrlRedirect: "DEFAULT_BASE_URL_REDIRECT",
	regular404Redirect: "DEFAULT_REGULAR_404_REDIRECT",
	invalidShortUrlRedirect: "DEFAULT_INVALID_SHORT_URL_REDIRECT",
} satisfies Record<keyof DomainRedirects, string>;

type Patch = Partial<Record<keyof DomainRedirects, string>>;

export async function importDomains(
	ctx: Context,
	base: string,
	headers: Record<string, string>,
): Promise<void> {
	const source = object((await remote(`${base}/domains`, headers)).domains);
	const defaults = source.defaultRedirects === undefined ? undefined : object(source.defaultRedirects);
	const manual: string[] = [];
	for (const field of redirectFields) {
		const value = defaults?.[field];
		if (value == null) continue;
		if (typeof value !== "string") throw new SourceError(`Invalid Shlink global ${field}.`);
		manual.push(`${globalSettings[field]}: ${JSON.stringify(value)}`);
	}

	// Preflight every row before sending the first patch. The destination route still validates each write.
	const defaultDomain = new URL(ctx.origin).host;
	const pending = new Map<string, Patch>();
	for (const row of rows(source.data)) {
		if (typeof row.domain !== "string" || !row.domain || typeof row.isDefault !== "boolean")
			throw new SourceError("Invalid Shlink domain entry.");
		const domain =
			row.isDefault || row.domain === defaultDomain ? defaultDomain : authority(ctx.origin, row.domain);
		if (domain === null) throw new SourceError("Invalid Shlink domain authority.");
		const redirects = object(row.redirects);
		let patch = pending.get(domain);
		for (const field of redirectFields) {
			const value = redirects[field];
			if (value == null) continue;
			if (!safeRedirect(value, ctx.origin))
				throw new SourceError(`Invalid Shlink domain redirect ${field} for "${domain}".`);
			if (!patch) {
				patch = {};
				pending.set(domain, patch);
			}
			if (patch[field] !== undefined && patch[field] !== value)
				throw new SourceError(`Conflicting Shlink domain redirects for "${domain}" (${field}).`);
			patch[field] = value;
		}
	}

	if (pending.size) {
		const { domains } = await ctx.request<{
			domains: { data: { domain: string; redirects: DomainRedirects }[] };
		}>("GET", "/domains");
		for (const { domain, redirects } of domains.data) {
			const patch = pending.get(domain);
			if (!patch) continue;
			for (const field of redirectFields) {
				const proposed = patch[field];
				if (proposed === undefined || redirects[field] === null) continue;
				if (redirects[field] !== proposed)
					ctx.error(`Kept the configured ${field} for "${domain}"; it differs from Shlink.`);
				delete patch[field];
			}
			if (!redirectFields.some((field) => patch[field] !== undefined)) pending.delete(domain);
		}
		for (const [domain, patch] of pending)
			await ctx.request("PATCH", "/domains/redirects", { domain, ...patch });
	}

	if (manual.length)
		ctx.error(
			`Shlink global default redirects were not imported. Configure them on the destination if needed:\n${manual.join("\n")}`,
		);
}
