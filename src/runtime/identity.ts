import { homepage as site, version } from "../../package.json";

export const healthIdentity = {
	version,
	shlinkVersion: "5.2.1",
	links: { about: site, project: site },
};

export function problemType(slug: string): string {
	return `${site}/api/error/${slug}`;
}
