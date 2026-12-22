import { sql } from "drizzle-orm";
import type { Scope } from "../../domain/identity/access";

// Always append to an existing predicate. Apply before aggregates, pagination or mutation.
export function linkScope({ author, managedAuthorId, domain }: Scope) {
	const scope = sql.empty();
	if (managedAuthorId !== undefined) scope.append(sql` AND managed_api_key_id = ${managedAuthorId}`);
	else if (author !== undefined) scope.append(sql` AND api_key_name = ${author}`);
	if (domain !== undefined) scope.append(domain === "" ? sql` AND 1 = 0` : sql` AND domain = ${domain}`);
	return scope;
}

export function domainScope(scope: Scope) {
	const filter = sql.empty();
	if (scope.domain !== undefined)
		filter.append(scope.domain === "" ? sql` AND 1 = 0` : sql` AND d.domain = ${scope.domain}`);
	if (scope.author !== undefined) {
		filter.append(
			sql` AND d.domain <> '' AND EXISTS (SELECT 1 FROM links WHERE domain = d.domain${linkScope(scope)})`,
		);
	}
	return filter;
}
