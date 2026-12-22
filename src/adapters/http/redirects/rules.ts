import type { Link } from "../../../domain/links/link";
import { parseRules, type RedirectRule, selectRedirectTarget } from "../../../domain/redirects/rule";
import { replaceRedirectRules } from "../../../infrastructure/database/redirects";
import { classifyClient } from "../../../infrastructure/services/user-agent";
import {
	body,
	type Context,
	getLink,
	internalError,
	json,
	missingLink,
	problem,
} from "../shared/context";
import { visitorLocation } from "../visits/location";

export async function rules(c: Context): Promise<Response> {
	const code = c.path.slice("/short-urls/".length, -"/redirect-rules".length);
	const link = await getLink(c, code);
	if (c.method === "GET")
		return json({ defaultLongUrl: link.long_url, redirectRules: JSON.parse(link.rules) });
	const { redirectRules = [] } = await body(c);
	const parsed = parseRules(redirectRules, c.env.TIMEZONE);
	if (parsed.kind === "invalid")
		problem(400, "invalid-data", "Invalid data", "Provided data is not valid", {
			invalidElements: parsed.fields,
		});
	if (parsed.kind === "invalid-priority") internalError();
	const replacement = parsed.rules;
	const ordered = Array.isArray(redirectRules)
		? replacement
		: replacement.toSorted((a, b) => a.priority - b.priority);
	const updated = await replaceRedirectRules(c.db, link.id, JSON.stringify(ordered));
	if (!updated) missingLink(code, link.domain || undefined);
	return json({ defaultLongUrl: updated.long_url, redirectRules: replacement });
}

export function resolveTarget(c: Context, link: Pick<Link, "rules" | "long_url">): string {
	if (link.rules === "[]") return link.long_url;
	const rules: RedirectRule[] = JSON.parse(link.rules);
	const { headers } = c.request;
	const location = visitorLocation(c);
	const agent = headers.get("User-Agent");
	return (
		selectRedirectTarget(
			rules,
			{
				query: c.url.search.slice(1),
				classifyClient: () => (agent ? classifyClient(agent) : undefined),
				language: headers.get("Accept-Language"),
				ip: headers.get("CF-Connecting-IP"),
				country: location?.countryCode || null,
				city: location?.cityName || null,
			},
			c.env.TIMEZONE,
		) ?? link.long_url
	);
}
