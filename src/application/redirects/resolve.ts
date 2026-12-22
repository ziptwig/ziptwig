import type { Link } from "../../domain/links/link";

export type RedirectLink = Pick<Link, "id" | "long_url" | "forward_query" | "rules">;

interface RedirectPorts {
	findLink(code: string): Promise<RedirectLink | null>;
	findExtraPathLink?(): Promise<{ link: RedirectLink; extraPath: string } | null>;
	destinationFor(link: RedirectLink, extraPath?: string): string;
	recordVisit(id: number, destination: string | null): Promise<boolean>;
}

export async function resolveRedirect(ports: RedirectPorts, code: string | null, pixel: boolean) {
	const exact = code === null ? null : await ports.findLink(code);
	const extra = exact || pixel ? null : await ports.findExtraPathLink?.();
	const link = exact ?? extra?.link;
	if (!link) return null;
	const destination = pixel ? null : ports.destinationFor(link, extra?.extraPath);
	return (await ports.recordVisit(link.id, destination)) ? destination : null;
}
