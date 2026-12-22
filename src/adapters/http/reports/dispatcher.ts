import type { Context } from "../shared/context";
import { domains } from "./domains";
import { tags } from "./tags";
import { visits } from "./visits";

export async function reports(c: Context): Promise<Response> {
	if (c.path === "/tags" || c.path === "/tags/stats") return tags(c);
	if (c.path === "/domains" || c.path === "/domains/redirects") return domains(c);
	return visits(c);
}
