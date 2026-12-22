import type { Link } from "../../domain/links/link";
import type { LinkFields, ResolveTitle } from "./create";

interface EditPorts {
	get: () => Promise<Link>;
	update: (changes: LinkFields) => Promise<Link | null>;
	resolveTitle?: ResolveTitle;
}

export async function editLink(fields: LinkFields, { get, update, resolveTitle }: EditPorts) {
	if (!Object.keys(fields).length) return get();
	if (resolveTitle && fields.long_url && fields.title === undefined) {
		// Check visibility before making any outbound request. The write also enforces scope.
		await get();
		const title = await resolveTitle(fields.long_url);
		if (title !== null) {
			fields.title = title;
			// A successful implicit title edit clears omitted limits in Shlink 5.2.1.
			fields.valid_since ??= null;
			fields.valid_until ??= null;
			fields.max_visits ??= null;
		}
	}
	return update(fields);
}
