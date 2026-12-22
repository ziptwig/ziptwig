import { deepStrictEqual, ok } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withServer } from "../../support/harness/fixtures";
import { withReference } from "../../support/harness/reference";
import { type Brand, normalizeProblem, problemType } from "../../support/identity";

const links = "/rest/v3/short-urls";
const longUrl = "https://example.test/a?literal=%2B";
const json = "application/json";
const form = "application/x-www-form-urlencoded";

interface InputCase {
	name: string;
	path?: string;
	method?: "GET" | "POST" | "PATCH";
	body?: string | Uint8Array<ArrayBuffer>;
	contentType?: string;
	policy?: { reference: number; native: number; nativeError: string };
}

function create(name: string, fields: string, contentType = json): InputCase {
	return {
		name,
		body: `{"longUrl":${JSON.stringify(longUrl)},"customSlug":${JSON.stringify(name)},${fields}}`,
		contentType,
	};
}

const cases: readonly InputCase[] = [
	{ name: "empty body" },
	{ name: "whitespace body", body: " \r\n\t" },
	{ name: "truncated JSON", body: '{"longUrl":' },
	{ name: "trailing comma", body: '{"longUrl":"https://example.test/",}' },
	{ name: "array root", body: '[{"longUrl":"https://example.test/"}]' },
	{ name: "null root", body: "null" },
	{ name: "zero root", body: "0" },
	{ name: "number root", body: "7" },
	{ name: "boolean root", body: "false" },
	{ name: "string root", body: '"text"' },
	{ name: "BOM", body: "\uFEFF{}" },
	{ name: "Latin-1 byte in UTF-8", body: Uint8Array.of(34, 0xe9, 34) },
	{ name: "invalid surrogate", body: '{"title":"\\uD800"}' },
	{ name: "JSON at depth ceiling", body: `{"ignored":${"[".repeat(510)}0${"]".repeat(510)}}` },
	{ name: "JSON above depth ceiling", body: `{"ignored":${"[".repeat(511)}0${"]".repeat(511)}}` },
	{
		name: "urlencoded fields",
		contentType: form,
		body: "longUrl=https%3A%2F%2Fexample.test&customSlug=urlencoded-fields&title=a+b",
	},
	{
		name: "urlencoded duplicate and bracket fields",
		contentType: `${form}; charset=UTF-8`,
		body: "longUrl=https%3A%2F%2Fexample.test&customSlug=form-brackets&title=old&title=Caf%C3%A9+%2B+sweet&tags[]=Red&tags[]=Blue&validSince[date]=2024-01-02",
	},
	{
		name: "multipart fields",
		contentType: "multipart/form-data; boundary=parity",
		body: '--parity\r\nContent-Disposition: form-data; name="longUrl"\r\n\r\nhttps://example.test/\r\n--parity\r\nContent-Disposition: form-data; name="customSlug"\r\n\r\nmultipart-fields\r\n--parity--\r\n',
	},
	create("json-under-form-mime", '"title":"Unicode 🌱 + %2B"', form),
	create("json-under-text-mime", '"title":"Unicode \\uD83C\\uDF31"', "text/plain"),
	create("json-with-charset", '"title":"café"', `${json}; charset=UTF-8`),
	create("duplicate-json-field", '"title":"first","\\u0074itle":"last"'),
	create("integer-and-flag-strings", '"maxVisits":" +2 ","crawlable":"1","forwardQuery":"false"'),
	create("alternate-flag-strings", '"crawlable":"yes","forwardQuery":"TRUE"'),
	create("integral-float", '"maxVisits":2.0,"title":4.5,"crawlable":1.0'),
	create("exponent-flag-number", '"findIfExists":1e0'),
	create("integral-float-title-and-count", '"title":2.0,"maxVisits":3e0,"crawlable":1'),
	create("leading-zero-count", '"maxVisits":"02"'),
	create("decimal-integer-string", '"maxVisits":"3.0"'),
	create("exponent-integer-string", '"maxVisits":"1e2"'),
	create("php-scalar-conversion", '"title":12,"customSlug":7234,"tags":[" News Room ",42]'),
	create("nested-values", '"title":{},"tags":["valid",["nested"]],"validSince":{"date":false}'),
	create("nested-date", '"validSince":{"date":"2024-01-02T00:00:00+00:00"}'),
	create("sparse-duplicate-tags", '"tags":{"9":"old","4":"RED","\\u0039":"red","10":"BLUE"}'),
	create("long-index-tags", '"tags":{"9007199254740991":"Red","2":"RED","-1":"Blue","02":"Green"}'),
	create("signed-tag-key-errors", '"tags":{"-2":[],"02":null,"9007199254740991":false}'),
	create("query-alpha", '"tags":["red"],"title":"Café + sweets"'),
	create("query-bravo", '"tags":["blue"],"title":"Café sweets"'),
	{
		name: "duplicate page",
		method: "GET",
		path: "?searchTerm=query-&orderBy=shortCode-ASC&page=1&page=2&itemsPerPage=1",
	},
	{ name: "duplicate search", method: "GET", path: "?searchTerm=query-bravo&searchTerm=query-alpha" },
	{
		name: "escaped search name",
		method: "GET",
		path: "?search%54erm=query-bravo&searchTerm=query-alpha",
	},
	{ name: "leading space in name", method: "GET", path: "?%20searchTerm=query-alpha" },
	{ name: "query plus and UTF-8", method: "GET", path: "?searchTerm=Caf%C3%A9+%2B+sweets" },
	{
		name: "repeated bracket tags",
		method: "GET",
		path: "?searchTerm=query-&orderBy=shortCode-ASC&tags[]=red&tags[]=blue",
	},
	{
		name: "indexed bracket tags",
		method: "GET",
		path: "?searchTerm=query-&orderBy=shortCode-ASC&tags[2]=red&tags[9]=blue",
	},
	{ name: "duplicate tag index", method: "GET", path: "?searchTerm=query-&tags[2]=red&tags[2]=blue" },
	{ name: "array tags after scalar", method: "GET", path: "?searchTerm=query-&tags=red&tags[]=blue" },
	{ name: "scalar tags after array", method: "GET", path: "?searchTerm=query-&tags[]=blue&tags=red" },
	{ name: "scalar tags", method: "GET", path: "?searchTerm=query-&tags=red&tags=blue" },
	{ name: "nested bracket tags", method: "GET", path: "?searchTerm=query-&tags[0][]=red" },
	{
		name: "signed query integers",
		method: "GET",
		path: "?searchTerm=query-&orderBy=shortCode-ASC&page=%2B1&itemsPerPage=%202%20",
	},
	{
		name: "leading-zero query integers",
		method: "GET",
		path: "?searchTerm=query-&orderBy=shortCode-ASC&page=01&itemsPerPage=02",
	},
	{ name: "decimal query integers", method: "GET", path: "?searchTerm=query-&page=1.0&itemsPerPage=2" },
	{
		name: "JSON PATCH with form type",
		method: "PATCH",
		path: "/duplicate-json-field",
		body: '{"title":"edited","title":"last edit"}',
		contentType: form,
	},
	{ name: "form MIME did not apply JSON patch", method: "GET", path: "/duplicate-json-field" },
	{
		name: "form PATCH with duplicate title",
		method: "PATCH",
		path: "/duplicate-json-field",
		body: "title=before&title=last+edit",
		contentType: form,
	},
	{ name: "persisted form PATCH value", method: "GET", path: "/duplicate-json-field" },
	{ name: "persisted sparse tags", method: "GET", path: "/long-index-tags" },
	{
		name: "multipart files are not accepted as link inputs",
		contentType: "multipart/form-data; boundary=parity",
		body: '--parity\r\nContent-Disposition: form-data; name="longUrl"\r\n\r\nhttps://example.test/\r\n--parity\r\nContent-Disposition: form-data; name="customSlug"\r\n\r\nmultipart-file\r\n--parity\r\nContent-Disposition: form-data; name="attachment"; filename="note.txt"\r\nContent-Type: text/plain\r\n\r\nnote\r\n--parity--\r\n',
		policy: { reference: 200, native: 400, nativeError: "malformed-request-body" },
	},
	{
		name: "file form rejection does not persist a link",
		method: "GET",
		path: "/multipart-file",
		policy: { reference: 200, native: 404, nativeError: "short-url-not-found" },
	},
];

function record(data: unknown): data is Record<string, unknown> {
	return data !== null && typeof data === "object" && !Array.isArray(data);
}

function stable(data: unknown): unknown {
	if (!record(data)) return data;
	if (record(data.shortUrls) && Array.isArray(data.shortUrls.data)) {
		return { ...data, shortUrls: { ...data.shortUrls, data: data.shortUrls.data.map(stable) } };
	}
	if (typeof data.shortCode !== "string") return data;
	const { dateCreated, ...link } = data;
	ok(typeof dateCreated === "string" && Number.isFinite(Date.parse(dateCreated)), "creation timestamp");
	return link;
}

async function observe(base: URL, apiKey: string, input: InputCase, brand: Brand) {
	const response = await fetch(new URL(`${links}${input.path ?? ""}`, base), {
		method: input.method ?? "POST",
		body: input.body,
		headers: { "X-Api-Key": apiKey, "Content-Type": input.contentType ?? json },
		proxy: false,
		redirect: "manual",
		signal: AbortSignal.timeout(5_000),
	});
	const data: unknown = await response.json();
	const mediaType = response.headers.get("content-type")?.split(";", 1)[0];
	const body = response.ok
		? stable(data)
		: input.policy
			? data
			: normalizeProblem(brand, mediaType, data);
	return [response.status, body] as const;
}

export async function compareInputParity() {
	const cwd = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-input-parity-"));
	const apiKey = crypto.randomUUID();
	try {
		return await withReference(
			apiKey,
			["-e", "SKIP_INITIAL_GEOLITE_DOWNLOAD=true", "-e", "AUTO_RESOLVE_TITLES=false"],
			(reference) =>
				withServer(
					cwd,
					{
						API_KEY: apiKey,
						AUTO_RESOLVE_TITLES: "false",
						DEFAULT_ORIGIN: "https://go.test",
						HOST: "127.0.0.1",
						PORT: "0",
						SQLITE_PATH: ":memory:",
					},
					async (native) => {
						const failures: unknown[] = [];
						const exceptions: string[] = [];
						for (const input of cases) {
							const [expected, actual] = await Promise.all([
								observe(reference, apiKey, input, "Shlink"),
								observe(native, apiKey, input, "ZipTwig"),
							]);
							try {
								if (input.policy) {
									deepStrictEqual(expected[0], input.policy.reference, `${input.name}: Shlink`);
									deepStrictEqual(actual[0], input.policy.native, `${input.name}: ZipTwig`);
									ok(record(actual[1]), `${input.name}: problem body`);
									deepStrictEqual(
										actual[1].type,
										problemType("ZipTwig", input.policy.nativeError),
										input.name,
									);
									exceptions.push(input.name);
								} else {
									deepStrictEqual(actual, expected, input.name);
								}
							} catch (error) {
								failures.push(error);
							}
						}
						if (failures.length) throw new AggregateError(failures, "HTTP input parity");
						return { observations: cases.length, exceptions };
					},
				),
		);
	} finally {
		await rm(cwd, { force: true, recursive: true });
	}
}

if (import.meta.main) console.log(JSON.stringify(await compareInputParity(), null, 2));
