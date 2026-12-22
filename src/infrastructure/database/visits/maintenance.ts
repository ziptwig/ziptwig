import { sql } from "drizzle-orm";
import { changed, type Database, pageLimit } from "../connection";

interface VisitsRange {
	start: string | null;
	end: string | null;
}

type VisitId = string | number;
interface HistoricalVisit {
	id: VisitId;
	type: string | null;
	date: string;
	referer: string;
	userAgent: string;
	remoteAddr: string | null;
	location: string;
	visitedUrl: string;
	code: string | null;
	domain: string | null;
	title: string | null;
}

export async function* historicalVisits(db: Database, { start, end }: VisitsRange) {
	const from = start === null ? sql.empty() : sql` AND v.visited_at >= ${start}`;
	const until = end === null ? sql.empty() : sql` AND v.visited_at <= ${end}`;
	const limit = 512;
	let cursor: VisitId = 0;
	for (;;) {
		const rows: HistoricalVisit[] = await db.all<HistoricalVisit>(sql`
			SELECT v.id, CASE WHEN v.import_token IS NOT NULL AND v.link_id IS NOT NULL
			       THEN 'imported' ELSE v.type END AS type, v.visited_at AS date, v.referer,
			       v.user_agent AS "userAgent", v.remote_addr AS "remoteAddr", v.location,
			       v.visited_url AS "visitedUrl", l.code, l.domain, l.title
			FROM visits AS v LEFT JOIN links AS l ON v.link_id = l.id
			WHERE v.id > ${cursor}${from}${until} ORDER BY v.id ${pageLimit(db, limit)}
		`);
		yield* rows;
		if (rows.length < limit) return;
		cursor = rows[rows.length - 1].id;
	}
}

export async function* visitsToLocate(db: Database, mode: "pending" | "empty" | "all") {
	const filter =
		mode === "pending"
			? sql`AND location = 'null'`
			: mode === "all"
				? sql.empty()
				: db.dialect === "mssql"
					? sql`AND JSON_VALUE(CASE WHEN location = 'null' THEN NULL ELSE location END, '$.isEmpty') = 'true'`
					: db.dialect === "pg"
						? sql`AND location::jsonb ->> 'isEmpty' = 'true'`
						: sql`AND json_extract(location, '$.isEmpty') = 1`;
	let cursor: VisitId = 0;
	for (;;) {
		const rows: { id: VisitId; remote_addr: string | null; location: string }[] = await db.all(sql`
			SELECT id, remote_addr, location FROM visits
			WHERE id > ${cursor} ${filter} ORDER BY id ${pageLimit(db, 200)}
		`);
		yield* rows;
		if (rows.length < 200) return;
		cursor = rows[rows.length - 1].id;
	}
}

export async function replaceVisitLocation(db: Database, id: VisitId, before: string, after: object) {
	if (db.dialect === "mysql")
		return (
			(await db.execute(sql`UPDATE visits SET location = ${JSON.stringify(after)}
		WHERE id = ${id} AND location = ${before}`)) > 0
		);
	const row = await db.first(
		changed(
			db,
			sql`UPDATE visits SET location = ${JSON.stringify(after)} WHERE id = ${id} AND location = ${before}`,
			sql`id`,
		),
	);
	return row !== null;
}
