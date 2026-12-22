import type { Link } from "../../domain/links/link";

export type LinkFields = Partial<
	Pick<
		Link,
		| "long_url"
		| "valid_since"
		| "valid_until"
		| "max_visits"
		| "tags"
		| "title"
		| "crawlable"
		| "forward_query"
	>
>;

export interface Creation {
	fields: LinkFields;
	custom: string | null;
	prefix: string;
	domain: string;
	length: number;
	reuse: boolean;
}

export interface LinkInsert {
	code: string;
	domain: string;
	fields: LinkFields;
	createdAt: string;
	keyName: string | null;
	reuse: { custom: string | null } | null;
}

export type SavedLink = { kind: "created" | "existing"; link: Link };
type CreationResult = SavedLink | { kind: "conflict"; code: string } | { kind: "exhausted" };
type InsertLink = (attempt: LinkInsert) => Promise<SavedLink | null>;
export type ResolveTitle = (url: string) => Promise<string | null>;

interface CreationPorts {
	generate: (length: number) => string;
	insert: InsertLink;
	findReusable: (input: Creation) => Promise<Link | null>;
	resolveTitle?: ResolveTitle;
}

export async function createLink(
	input: Creation,
	{ createdAt, keyName }: { createdAt: string; keyName: string | null },
	{ insert, findReusable, resolveTitle, generate }: CreationPorts,
): Promise<CreationResult> {
	const { fields, domain, prefix, custom, length, reuse } = input;
	if (resolveTitle && fields.title == null && fields.long_url) {
		if (reuse) {
			const link = await findReusable(input);
			if (link) return { kind: "existing", link };
		}
		const title = await resolveTitle(fields.long_url);
		if (title !== null) fields.title = title;
	}
	const values = { fields, domain, createdAt, keyName, reuse: reuse ? { custom } : null };
	for (let attempt = 0; attempt < 8; attempt++) {
		const code = prefix + (custom ?? generate(length));
		const result = await insert({ ...values, code });
		if (result) return result;
		if (custom !== null) return { kind: "conflict", code };
	}
	return { kind: "exhausted" };
}
