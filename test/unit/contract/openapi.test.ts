import { expect, test } from "bun:test";
import { version } from "../../../package.json";
import { observeResponse } from "../../support/contract";
import { normalizeHealth, normalizeProblem } from "../../support/identity";
import { reduceInput } from "../../support/reduce";

test("health media drift cannot hide new schema or content type errors", () => {
	const health = { status: "pass", version: "5.2.1" };
	expect(observeResponse("health", 200, "application/health+json", health)).not.toEqual(
		observeResponse("health", 200, "application/json", health),
	);
	expect(() => observeResponse("health", 200, "application/health+json", { status: 123 })).toThrow(
		/drift/,
	);
	expect(() => observeResponse("health", 200, "text/plain", "pass")).toThrow(/drift/);
	expect(() => observeResponse("health", 500, "application/problem+json", {})).toThrow(/drift/);
});

test("health comparison verifies both brands and versions before aligning identity", () => {
	const shlink = {
		status: "pass",
		version: "5.2.1",
		links: { about: "https://shlink.io", project: "https://github.com/shlinkio/shlink" },
	};
	const native = {
		status: "pass",
		version,
		shlinkVersion: "5.2.1",
		links: { about: "https://ziptwig.org", project: "https://ziptwig.org" },
	};
	const expected = normalizeHealth("Shlink", shlink);
	expect(normalizeHealth("ZipTwig", native)).toEqual(expected);
	expect(normalizeHealth("ZipTwig", { ...native, status: "fail", newField: true })).toEqual({
		...shlink,
		status: "fail",
		newField: true,
	});

	expect(() => normalizeHealth("Shlink", { ...shlink, version: "5.2.0" })).toThrow(/version/);
	expect(() => normalizeHealth("Shlink", { ...shlink, shlinkVersion: "5.2.1" })).toThrow(/version/);
	expect(() => normalizeHealth("Shlink", { ...shlink, links: native.links })).toThrow(/links/);
	expect(() => normalizeHealth("ZipTwig", { ...native, version: `${version}-other` })).toThrow(
		/version/,
	);
	for (const shlinkVersion of ["5.2.0", undefined])
		expect(() => normalizeHealth("ZipTwig", { ...native, shlinkVersion })).toThrow(/version/);
	expect(() =>
		normalizeHealth("ZipTwig", { ...native, links: { ...native.links, project: shlink.links.project } }),
	).toThrow(/links/);
});

test("problem comparison changes only the validated top-level type URI", () => {
	const media = "application/problem+json";
	const shlinkType = "https://shlink.io/api/error/invalid-data";
	const nativeType = "https://ziptwig.org/api/error/invalid-data";
	const body = { detail: nativeType, status: 400, info: { type: nativeType } };
	const reference = { ...body, type: shlinkType };
	expect(normalizeProblem("ZipTwig", media, { ...body, type: nativeType })).toEqual(reference);
	expect(
		normalizeProblem("ZipTwig", media, { ...body, type: "https://ziptwig.org/api/error/not-found" }),
	).not.toEqual(reference);
	expect(() => normalizeProblem("Shlink", media, { ...body, type: nativeType })).toThrow(/type URI/);
	expect(() => normalizeProblem("ZipTwig", media, { ...body, type: shlinkType })).toThrow(/type URI/);
	expect(() => normalizeProblem("ZipTwig", media, { ...body, type: `${nativeType}?extra` })).toThrow(
		/type URI/,
	);

	const xml = (type: string) => `<problem><type>${type}</type><detail>${nativeType}</detail></problem>`;
	expect(normalizeProblem("ZipTwig", "application/problem+xml", xml(nativeType))).toBe(xml(shlinkType));
	expect(() => normalizeProblem("ZipTwig", "application/problem+xml", xml(shlinkType))).toThrow(
		/type URI/,
	);
	expect(() =>
		normalizeProblem(
			"ZipTwig",
			"application/problem+xml",
			xml(`${nativeType}</type><type>${shlinkType}`),
		),
	).toThrow(/expected one XML problem type URI/);
});

test("a reviewed missing field is detected per side and cannot mask another missing field", () => {
	const body = {
		mercureHubUrl: "https://hub.test",
		jwtExpiration: "2030-01-01T00:00:00Z",
		token: "opaque",
	};
	const inspect = (data: unknown) => observeResponse("mercureInfo", 200, "application/json", data);
	expect(inspect(body)).not.toEqual(inspect({ ...body, jwt: body.token }));
	expect(() => inspect({ token: body.token })).toThrow(/drift/);
});

test("differential reduction preserves the failing interaction without retaining credentials", async () => {
	const result = await reduceInput(
		{
			key: "secret",
			data: { customSlug: "case", title: "x", tags: [], maxVisits: -1, crawlable: false },
		},
		async ({ data }) => !!data && typeof data === "object" && "maxVisits" in data && "tags" in data,
	);
	expect(result?.candidate.data).toEqual({ customSlug: "case", tags: [], maxVisits: -1 });
	expect(JSON.stringify(result)).not.toContain("secret");
	expect(await reduceInput({ query: { page: "2" } }, async () => false)).toBeNull();
	await expect(reduceInput({ query: { "apiKey[]": "secret" } }, async () => true)).rejects.toThrow(
		/Credentialed/,
	);
});
