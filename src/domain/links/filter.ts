import { restricted, type Scope } from "../identity/access";
import { authority } from "../shared/configuration";

const created = "dateCreated";
const fields = ["longUrl", "shortCode", created, "title", "visits", "nonBotVisits"] as const;

export function linkOrder(
	value: string | null,
): { field: (typeof fields)[number]; descending: boolean } | null {
	if (!value) return { field: created, descending: true };
	const [name, direction = "ASC"] = value.split("-");
	const field = fields.find((candidate) => candidate === name);
	if (!field || (direction !== "ASC" && direction !== "DESC")) return null;
	return { field, descending: direction === "DESC" };
}

export function visibleAuthor(scope: Scope, owner: string | null, requested: string | null) {
	return requested === owner || !(restricted(scope) || scope.noOrphanVisits) ? requested : null;
}

// null means no filter; undefined means a supplied authority cannot match.
export function domainFilter(origin: string, value: string | null) {
	if (value === null) return null;
	return value === "DEFAULT" ? "" : (authority(origin, value) ?? undefined);
}

type TagSet = { all: boolean; values: ReadonlySet<string> };
export interface LinkFilter {
	order: NonNullable<ReturnType<typeof linkOrder>>;
	start: string | null;
	end: string | null;
	excludeMax: boolean;
	validAt: string | null;
	tags: TagSet;
	excluded: TagSet;
	domain: string | null | undefined;
	author: string | null;
	search: string | null;
	includeDefaultDomain: boolean;
}
