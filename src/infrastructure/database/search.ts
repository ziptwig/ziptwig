import { type SQL, sql } from "drizzle-orm";
import type { Database } from "./connection";

const encoder = new TextEncoder();
const d1LikeLimit = 50;

function fixedSegment(segment: string) {
	const runs: [offset: number, width: number, literal: string][] = [];
	let width = 0;
	for (const [index, literal] of segment.split("_").entries()) {
		if (index) width++;
		if (!literal) continue;
		let size = 0;
		for (const _ of literal) size++;
		runs.push([width, size, literal]);
		width += size;
	}
	const [[offset, , anchor] = [0, 0, ""], ...rest] = runs;
	return [width, offset, anchor, rest];
}

export function searchMatcher(db: Database, term: string): (column: SQL) => SQL {
	if (db.dialect === "mssql") {
		const pattern = `%${term.replaceAll("[", "[[]")}%`;
		if (pattern.length > 4000) return (column) => sql`dbo.ziptwig_long_match(${column}, ${term}, 0) = 1`;
		return (column) => sql`${column} LIKE ${pattern}`;
	}
	if (db.dialect !== "sqlite") {
		const pattern = `%${term}%`;
		return (column) => sql`${column} LIKE ${pattern}`;
	}

	const segments = term.split("%").filter(Boolean);
	if (!segments.length) return (column) => sql`${column} IS NOT NULL`;
	if (segments.length === 1) {
		const segment = segments[0];
		if (segment.length <= d1LikeLimit - 2 && encoder.encode(segment).length <= d1LikeLimit - 2) {
			const pattern = `%${segment}%`;
			return (column) => sql`${column} LIKE ${pattern}`;
		}
		if (!segment.includes("_")) return (column) => sql`instr(lower(${column}), lower(${segment})) > 0`;
	}

	// All segments are separated by % and the whole search is unanchored. Consuming
	// the earliest match for each segment leaves the most text for later segments.
	// Use one bound JSON value, and advance by characters without backtracking or
	// passing an oversized LIKE pattern to D1. SQLite lower() only folds ASCII.
	const compiled = JSON.stringify(segments.map(fixedSegment));
	return (column) => sql`EXISTS (
		WITH RECURSIVE
			source(text, size) AS MATERIALIZED (SELECT lower(${column}), length(${column})),
			parts AS MATERIALIZED (
				SELECT key, value ->> 0 AS width, value ->> 1 AS offset,
				       value ->> 2 AS anchor, value -> 3 AS rest
				FROM json_each(lower(${compiled}))
			),
			walk(segment, cursor) AS (
				VALUES (0, 1)
				UNION ALL
				SELECT segment + 1 - miss.value, cursor + shift.value - 1 +
				       CASE WHEN miss.value THEN 1 ELSE parts.width END
				FROM walk JOIN parts ON parts.key = walk.segment
				CROSS JOIN source
				CROSS JOIN json_each(json_array(instr(substr(source.text, cursor + parts.offset), parts.anchor))) AS shift
				CROSS JOIN json_each(json_array(EXISTS (
					SELECT 1 FROM json_each(parts.rest) AS run
					WHERE substr(source.text, cursor + shift.value - 1 + (run.value ->> 0), run.value ->> 1) <> (run.value ->> 2)
				))) AS miss
				WHERE shift.value > 0 AND cursor + shift.value + parts.width - 2 <= source.size
			)
		SELECT 1 FROM walk WHERE segment = ${segments.length}
	)`;
}
