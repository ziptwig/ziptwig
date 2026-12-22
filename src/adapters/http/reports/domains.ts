import { configureDomain, visibleDomains } from "../../../application/redirects/domains";
import {
	type DomainRedirects,
	redirectFields,
	safeRedirect,
} from "../../../domain/redirects/domain-redirects";
import { listDomains, patchDomainRedirects } from "../../../infrastructure/database/reports";
import {
	body,
	type Context,
	defaultRedirects,
	domainKey,
	internalError,
	invalid,
	json,
	problem,
} from "../shared/context";

export function missingDomain(authority: string): never {
	problem(
		404,
		"domain-not-found",
		"Domain not found",
		`Domain with authority "${authority}" could not be found`,
		{ authority },
	);
}

async function patchRedirects(c: Context): Promise<Response> {
	const input = await body(c);
	const domain = typeof input.domain === "string" ? input.domain : "";
	const target = domainKey(c, domain);
	const errors = target === null ? ["domain"] : [];
	const patch: Partial<DomainRedirects> = {};
	for (const field of redirectFields) {
		if (!Object.hasOwn(input, field)) continue;
		const value = input[field];
		if (!safeRedirect(value, c.origin)) {
			errors.push(field);
			continue;
		}
		patch[field] = value;
	}
	if (errors.length || target === null) invalid(...errors);

	const result = await configureDomain(c.scope, target, patch, (host, values, scope) =>
		patchDomainRedirects(c.db, host, values, { scope, defaultAuthority: c.domain }),
	);
	if (result === "not-found") missingDomain(domain);
	return json(result ?? internalError());
}

export async function domains(c: Context): Promise<Response> {
	if (c.method === "PATCH") return patchRedirects(c);
	const data = await visibleDomains(c.scope, c.domain, (scope) => listDomains(c.db, scope));
	return json({
		domains: {
			data,
			defaultRedirects: defaultRedirects(c),
		},
	});
}
