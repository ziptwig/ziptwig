import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import { z } from "zod";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const baseline = z
	.strictObject({
		shlink: z.literal("5.2.1"),
		specSha256: digest,
		policiesSha256: digest,
		problems: z.record(z.string().regex(/^[45]\d\d [\w-]+$/), z.array(z.string()).min(1)),
		common: z.array(z.string().min(1)).min(1),
		configured: z.array(z.string().min(1)).min(1),
	})
	.parse(await Bun.file(new URL("../../contract/drift.json", import.meta.url)).json());
const reviewed = new Set([...baseline.common, ...baseline.configured]);
const observedDrift = new Set<string>();

async function pinned(name: string, hash: string): Promise<unknown> {
	const bytes = await Bun.file(new URL(`../../contract/${name}.json`, import.meta.url)).bytes();
	if (Bun.SHA256.hash(bytes, "hex") !== hash) throw new Error(`Unreviewed change to ${name}.json`);
	return JSON.parse(new TextDecoder().decode(bytes));
}

const schema = z.record(z.string(), z.unknown());
const content = z.record(z.string(), z.object({ schema }));
const operation = z.object({
	operationId: z.string(),
	parameters: z
		.array(
			z.object({
				name: z.string(),
				in: z.enum(["path", "query"]),
				schema: z.object({ enum: z.array(z.string()).optional() }),
			}),
		)
		.default([]),
	requestBody: z.object({ content }).optional(),
	responses: z.record(z.string(), z.object({ content: content.optional() })),
});
const contract = z
	.object({
		openapi: z.literal("3.1.0"),
		paths: z.record(z.string(), z.record(z.string(), operation)),
	})
	.parse(await pinned("open-api-spec", baseline.specSha256));
const ajv = formats(new Ajv({ allErrors: true, strictTypes: false }));

// Include fields within arrays and composed schemas; never record actual client values.
function fields(shape: z.infer<typeof schema>, prefix = ""): string[] {
	const names: string[] = [];
	if (shape.allOf) {
		for (const part of z.array(schema).parse(shape.allOf)) names.push(...fields(part, prefix));
	}
	if (shape.items) names.push(...fields(schema.parse(shape.items), `${prefix}[]`));
	if (shape.properties) {
		for (const [name, child] of Object.entries(z.record(z.string(), schema).parse(shape.properties))) {
			const field = prefix ? `${prefix}.${name}` : name;
			names.push(field, ...fields(child, field));
		}
	}
	return names;
}

function describe(path: string, method: string, spec: z.infer<typeof operation>) {
	const parameters = spec.parameters.map(({ name, in: source, schema }) => ({
		name,
		source,
		values: schema.enum ?? [],
		seen: new Set<string>(),
	}));
	const requestFields = new Map<string, boolean>();
	for (const { schema } of Object.values(spec.requestBody?.content ?? {})) {
		for (const name of fields(schema)) requestFields.set(name, false);
	}
	const responses = Object.entries(spec.responses).flatMap(([status, { content }]) => {
		// Health has two explicit outcomes. A reference-only transport failure is not a shared target.
		if (spec.operationId === "health" && status === "default") return [];
		const media = content ? Object.keys(content) : [null];
		return media.map((type) => ({
			status,
			type,
			validate: type && content ? ajv.compile(content[type].schema) : undefined,
			observed: new Set<number>(),
			violations: new Set<string>(),
			problems: new Set<string>(),
		}));
	});
	return {
		path,
		method: method.toUpperCase(),
		parameters,
		requestFields,
		responses,
		extraMedia: new Set<string>(),
	};
}

export const operations = new Map<string, ReturnType<typeof describe>>();
for (const [path, methods] of Object.entries(contract.paths)) {
	for (const [method, spec] of Object.entries(methods)) {
		if (operations.has(spec.operationId)) throw new Error(`Duplicate operation ${spec.operationId}`);
		operations.set(spec.operationId, describe(path, method, spec));
	}
}

const requiredProblems = new Set<string>();
for (const [problem, names] of Object.entries(baseline.problems)) {
	for (const name of names) {
		const key = `${name} ${problem}`;
		if (!operations.has(name) || requiredProblems.has(key))
			throw new Error(`Invalid problem witness: ${key}`);
		requiredProblems.add(key);
	}
}

// Governance only: entries are never used to ignore an HTTP difference.
const nonempty = z.string().trim().min(1);
const register = z
	.strictObject({
		version: z.literal(1),
		shlink: z.literal("5.2.1"),
		exceptions: z
			.array(
				z.strictObject({
					id: z.string().regex(/^[a-z][a-z0-9-]*$/),
					kind: z.enum(["security", "reliability"]),
					operations: z
						.array(nonempty.refine((name) => operations.has(name), "Unknown operation"))
						.min(1),
					behavior: nonempty,
					reason: nonempty,
					evidence: z.array(z.string().regex(/^test\/(?:[\w-]+\/)*[\w-]+(?:\.test)?\.ts$/)).min(1),
				}),
			)
			.min(1),
	})
	.parse(await pinned("exceptions", baseline.policiesSha256));
const ids = new Set<string>();
for (const entry of register.exceptions) {
	if (ids.has(entry.id)) throw new Error(`Duplicate exception: ${entry.id}`);
	ids.add(entry.id);
	for (const file of entry.evidence) {
		if (!(await Bun.file(new URL(`../../${file}`, import.meta.url)).exists())) {
			throw new Error(`${entry.id}: missing evidence ${file}`);
		}
	}
}
if (import.meta.main)
	console.info(`${operations.size} OpenAPI operations, ${ids.size} validated policy exceptions.`);

export function values(id: string, field: string) {
	const found = operations.get(id)?.parameters.find((p) => p.name === field)?.values;
	if (!found?.length) throw new Error(`Missing enum for ${id}.${field}`);
	return found;
}

function markFields(fields: Map<string, boolean>, value: unknown, prefix = "") {
	if (Array.isArray(value)) {
		for (const item of value) markFields(fields, item, `${prefix}[]`);
	} else if (value && typeof value === "object") {
		for (const [key, child] of Object.entries(value)) {
			const field = prefix ? `${prefix}.${key}` : key;
			if (!fields.has(field)) continue;
			fields.set(field, true);
			markFields(fields, child, field);
		}
	}
}

export function observeRequest(
	id: string,
	params: Record<string, string>,
	query: URLSearchParams,
	data: unknown,
) {
	const op = operations.get(id);
	if (!op) throw new Error(`Unknown operation ${id}`);
	for (const { name, source, seen, values } of op.parameters) {
		const value = source === "path" ? params[name] : query.get(name);
		if (value != null) seen.add(values.includes(value) ? value : "present");
	}
	markFields(op.requestFields, data);
}

// Return the drift for this specific raw response, not the cumulative set.
// Comparing signatures catches asymmetric changes even to reviewed discrepancies.
export function observeResponse(id: string, status: number, type: string | undefined, body: unknown) {
	const op = operations.get(id);
	if (!op) throw new Error(`Unknown operation ${id}`);
	const issues: string[] = [];
	function record(issue: string) {
		const key = `${id} ${status} ${type ?? "no content type"} ${issue}`;
		if (!reviewed.has(key)) throw new Error(`Unreviewed response drift: ${key}`);
		issues.push(key);
		observedDrift.add(key);
	}
	const exact = op.responses.some((r) => r.status === String(status));
	const choices = op.responses.filter((r) => r.status === (exact ? String(status) : "default"));
	let selected = choices.find((r) => r.type === (type ?? null));
	if (!selected) {
		record("undeclared media");
		op.extraMedia.add(`${status} ${type ?? "no content type"}`);
		// The health endpoint advertises JSON but emits application/health+json.
		if (type?.endsWith("+json")) selected = choices.find((r) => r.type === "application/json");
	}
	if (!selected) return issues.join("\n");
	selected.observed.add(status);
	if (
		status >= 400 &&
		body &&
		typeof body === "object" &&
		"type" in body &&
		typeof body.type === "string"
	) {
		if (/^https:\/\/(?:shlink\.io|ziptwig\.org)\/api\/error\/[\w-]+$/.test(body.type))
			selected.problems.add(`${status} ${body.type}`);
	}
	const { validate, violations } = selected;
	if (!validate) {
		if (body !== "") throw new Error(`${id} ${status}: unexpected response body`);
		return issues.join("\n");
	}
	const value = body instanceof Uint8Array ? new TextDecoder("latin1").decode(body) : body;
	if (!validate(value)) {
		for (const error of validate.errors ?? []) {
			const issue = `${error.instancePath || "/"} ${error.message}`;
			record(issue);
			violations.add(issue);
		}
	}
	return issues.sort().join("\n");
}

export async function writeCoverage(configured: boolean) {
	const missing: string[] = [];
	for (const issue of configured ? reviewed : baseline.common) {
		if (!observedDrift.has(issue)) missing.push(`missing reviewed drift: ${issue}`);
	}
	const report = Array.from(operations, ([id, op]) => {
		const parameters = op.parameters.map(({ name, source, seen, values }) => {
			const untested = values.filter((value) => !seen.has(value));
			if (!seen.size || untested.length) missing.push(`${id}.${name} ${untested.join(",")}`);
			return { name, source, observed: seen.size > 0, values, untested };
		});
		const responses = op.responses.map(({ status, type, observed, violations, problems }) => {
			const needsFixture =
				(id === "mercureInfo" && status === "200") || (id === "health" && status === "503");
			if (!observed.size && (configured || !needsFixture)) missing.push(`${id} ${status} ${type}`);
			return {
				status,
				type,
				observed: [...observed],
				errors: [...problems],
				schemaIssues: [...violations],
				...(!observed.size && {
					reason: needsFixture && !configured ? "Requires configured comparison" : "Missing coverage",
				}),
			};
		});
		for (const [name, observed] of op.requestFields) if (!observed) missing.push(`${id}.${name}`);
		return {
			id,
			path: op.path,
			method: op.method,
			parameters,
			requestFields: Object.fromEntries(op.requestFields),
			responses,
			extraMedia: [...op.extraMedia],
		};
	});
	const file = ".local/contract-coverage.json";
	const json = `${JSON.stringify(report, null, 2)}\n`;
	await Bun.write(file, json);
	const responses = report.flatMap((op) => op.responses);
	const count = responses.filter((r) => r.observed.length).length;
	const issues = responses.filter((r) => r.schemaIssues.length).length;
	const witnessed = new Set(
		report.flatMap(({ id, responses }) =>
			responses.flatMap(({ errors }) =>
				errors.map(
					(error) => `${id} ${error.replace(/https:\/\/(?:shlink\.io|ziptwig\.org)\/api\/error\//, "")}`,
				),
			),
		),
	);
	for (const key of requiredProblems) if (!witnessed.has(key)) missing.push(`missing problem: ${key}`);
	for (const key of witnessed)
		if (!requiredProblems.has(key)) missing.push(`unreviewed problem: ${key}`);
	console.info(
		`Contract: ${count}/${responses.length} in-scope response variants observed; ${issues} with matching schema discrepancies. See ${file}.`,
	);
	if (missing.length) throw new Error(`Contract coverage mismatch: ${missing.join("; ")}`);
}
