import type { Scope } from "../../domain/identity/access";
import type { DomainRedirects } from "../../domain/redirects/domain-redirects";

type Domain = DomainRedirects & { domain: string };

export async function visibleDomains(
	scope: Scope,
	defaultDomain: string,
	list: (scope: Scope) => Promise<Domain[]>,
) {
	const rows = await list(scope);
	// Default links have no custom-domain association in Shlink. An author sees the
	// virtual default domain, never the administrator's persisted redirect settings.
	if (scope.author !== undefined && scope.domain === undefined) {
		rows.unshift({
			domain: "",
			baseUrlRedirect: null,
			regular404Redirect: null,
			invalidShortUrlRedirect: null,
		});
	}
	return rows.map(({ domain, ...redirects }) => ({
		domain: domain || defaultDomain,
		isDefault: domain === "",
		redirects,
	}));
}

export function configureDomain(
	scope: Scope,
	domain: string,
	patch: Partial<DomainRedirects>,
	save: (
		domain: string,
		patch: Partial<DomainRedirects>,
		scope: Scope,
	) => Promise<DomainRedirects | null>,
) {
	if (scope.domain !== undefined && (scope.domain === "" || scope.domain !== domain)) return "not-found";
	return save(domain, patch, scope);
}
