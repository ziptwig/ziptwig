import { version } from "../../package.json";
import { isRecord } from "../../src/domain/shared/validation";

export type Brand = "Shlink" | "ZipTwig";

const shlinkVersion = "5.2.1";
const healthLinks = {
	Shlink: { about: "https://shlink.io", project: "https://github.com/shlinkio/shlink" },
	ZipTwig: { about: "https://ziptwig.org", project: "https://ziptwig.org" },
};

export function normalizeHealth(brand: Brand, body: unknown) {
	if (!isRecord(body)) throw new Error(`${brand}: invalid health body`);
	const { links, shlinkVersion: compatibility, ...fields } = body;
	if (!isRecord(links)) throw new Error(`${brand}: invalid health links`);
	const { about, project } = healthLinks[brand];
	if (links.about !== about || links.project !== project)
		throw new Error(`${brand}: invalid health links`);
	if (fields.version !== (brand === "ZipTwig" ? version : shlinkVersion))
		throw new Error(`${brand}: invalid health version`);
	if (brand === "ZipTwig" ? compatibility !== shlinkVersion : "shlinkVersion" in body)
		throw new Error(`${brand}: invalid health compatibility version`);
	return brand === "Shlink"
		? body
		: { ...fields, version: shlinkVersion, links: { ...links, ...healthLinks.Shlink } };
}

export function problemType(brand: Brand, slug: string) {
	return `${healthLinks[brand].about}/api/error/${slug}`;
}

function normalizeProblemType(brand: Brand, type: unknown) {
	const prefix = problemType(brand, "");
	if (
		typeof type !== "string" ||
		!type.startsWith(prefix) ||
		!/^[\w-]+$/.test(type.slice(prefix.length))
	)
		throw new Error(`${brand}: invalid problem type URI`);
	return brand === "Shlink" ? type : problemType("Shlink", type.slice(prefix.length));
}

export function normalizeProblem(brand: Brand, mediaType: string | undefined, body: unknown): unknown {
	if (mediaType === "application/problem+json") {
		if (!isRecord(body)) throw new Error(`${brand}: invalid JSON problem body`);
		const type = normalizeProblemType(brand, body.type);
		return brand === "Shlink" ? body : { ...body, type };
	}
	if (mediaType === "application/problem+xml") {
		if (typeof body !== "string") throw new Error(`${brand}: invalid XML problem body`);
		const fields = body.matchAll(/<type>([^<]*)<\/type>/g);
		const match = fields.next().value;
		if (!match || !fields.next().done) throw new Error(`${brand}: expected one XML problem type URI`);
		const type = normalizeProblemType(brand, match[1]);
		return brand === "Shlink"
			? body
			: `${body.slice(0, match.index)}<type>${type}</type>${body.slice(match.index + match[0].length)}`;
	}
	return body;
}
