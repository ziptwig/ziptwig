import { type Command, CommandError, type Context, RequestError } from "../console/context";
import { configureDomainRedirects, listDomains } from "./domains";
import { manageRedirectRules } from "./rules";
import { message } from "./style";

interface TagStats {
	tag: string;
	shortUrlsCount: number;
	visitsSummary: { total: number };
}

async function listTags(ctx: Context) {
	const {
		tags: { data },
	} = await ctx.request<{ tags: { data: TagStats[] } }>("GET", "/tags/stats");
	ctx.table(
		["Name", "URLs amount", "Visits amount"],
		data.length
			? data.map(({ tag, shortUrlsCount, visitsSummary }) => [tag, shortUrlsCount, visitsSummary.total])
			: [["No tags found", "-", "-"]],
	);
}

async function renameTag(ctx: Context) {
	const [oldName, newName] = ctx.args;
	if (oldName === undefined)
		throw new CommandError('Not enough arguments (missing: "old-name, new-name").');
	if (newName === undefined) throw new CommandError('Not enough arguments (missing: "new-name").');
	try {
		await ctx.request("PUT", "/tags", { oldName, newName });
	} catch (error) {
		if (
			error instanceof RequestError &&
			(error.responseStatus === 404 || error.responseStatus === 409)
		) {
			message(ctx, "ERROR", error.message);
			throw new CommandError("");
		}
		throw error;
	}
	message(ctx, "OK", "Tag properly renamed.");
}

async function deleteTags(ctx: Context) {
	const names = ctx.values("name");
	if (!names.length) {
		message(ctx, "WARNING", "You have to provide at least one tag name");
		throw new CommandError("", 2);
	}
	const params = new URLSearchParams();
	for (const name of names) params.append("tags[]", name);
	await ctx.request("DELETE", `/tags?${params}`);
	message(ctx, "OK", "Tags properly deleted");
}

export const taxonomyCommands = {
	"tag:list": { run: listTags },
	"tag:rename": { run: renameTag },
	"tag:delete": { run: deleteTags },
	"domain:list": { run: listDomains },
	"domain:redirects": { run: configureDomainRedirects },
	"short-url:manage-rules": { run: manageRedirectRules },
} satisfies Record<string, Command>;
