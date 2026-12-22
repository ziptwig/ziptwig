import { restricted } from "../../../domain/identity/access";
import {
	deleteTags as deleteStoredTags,
	readTagStats,
	readTags,
	renameTag as renameStoredTag,
} from "../../../infrastructure/database/tags";
import {
	body,
	type Context,
	internalError,
	invalid,
	json,
	page,
	pageWindow,
	problem,
	summary,
} from "../shared/context";

export function missingTag(tag: string): never {
	problem(404, "tag-not-found", "Tag not found", `Tag with name "${tag}" could not be found`, { tag });
}

async function listTags(c: Context): Promise<Response> {
	const query = c.url.searchParams;
	const search = query.get("searchTerm");
	const [field, direction] = (query.get("orderBy") ?? "").split("-");
	const filter = { search, field, descending: direction?.toUpperCase() === "DESC" };
	const window = pageWindow(c);
	if (c.path === "/tags") {
		const { data, pagination } = page(window, await readTags(c.db, c.scope, filter, window));
		return json({ tags: { data: data.map((row) => row.name), pagination } });
	}

	const { data, pagination } = page(window, await readTagStats(c.db, c.scope, filter, window));
	return json({
		tags: {
			data: data.map(({ tag, shortUrlsCount, total, bots }) => ({
				tag,
				shortUrlsCount: Number(shortUrlsCount),
				visitsSummary: summary(Number(total), Number(bots)),
			})),
			pagination,
		},
	});
}

function forbid(c: Context, operation: "rename" | "delete") {
	if (restricted(c.scope)) {
		problem(
			403,
			"forbidden-tag-operation",
			"Forbidden tag operation",
			`You are not allowed to ${operation} tags`,
		);
	}
}

async function renameTag(c: Context): Promise<void> {
	const { oldName, newName } = await body(c);
	if (oldName == null || newName == null) invalid("oldName", "newName");
	if (typeof oldName !== "string" || typeof newName !== "string") internalError();
	forbid(c, "rename");

	const result = await renameStoredTag(c.db, oldName, newName);
	if (result === "missing") missingTag(oldName);
	if (result === "conflict") {
		problem(
			409,
			"tag-conflict",
			"Tag conflict",
			`You cannot rename tag ${oldName} to ${newName}, because it already exists`,
			{ oldName, newName },
		);
	}
}

async function deleteTags(c: Context): Promise<void> {
	forbid(c, "delete");
	const names: string[] = [];
	for (const [key, name] of c.url.searchParams) {
		if (/^tags\[\d*\]$/.test(key)) names.push(name);
	}
	await deleteStoredTags(c.db, names);
}

export async function tags(c: Context): Promise<Response> {
	if (c.method === "GET") return listTags(c);
	if (c.method === "PUT") await renameTag(c);
	else await deleteTags(c);
	return new Response(null, { status: 204 });
}
