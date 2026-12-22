import { deepStrictEqual, ok } from "node:assert/strict";
import { z } from "zod";
import { interrupted } from "../../support/harness/reference";
import { type Brand, normalizeProblem } from "../../support/identity";
import { defaultHost, type Host } from "./model";

type Options = { key?: string | null; method?: string; data?: unknown; publicHost?: Host };
export type Observation = { status: number; body: unknown; location: string | null };
export type Send = (label: string, path: string, options?: Options) => Promise<Observation>;
type Difference = { policy: string; shlink: number; ziptwig: number; observations: number };
export type MatrixEvidence = { requests: number; differences: Difference[] };
export type Matrix = {
	both(label: string, path: string, options?: Options): Promise<[Observation, Observation]>;
	status(label: string, result: Observation, want: number): void;
	compare(label: string, path: string, want: number, options?: Options): Promise<Observation>;
	difference(policy: string, upstream: number, ziptwig: number): void;
	evidence(): MatrixEvidence;
};

const problem = z.object({ status: z.number(), type: z.string() });

export function parse<T>(label: string, schema: z.ZodType<T>, value: unknown): T {
	const result = schema.safeParse(value);
	if (!result.success) throw new Error(`${label}: invalid response shape`);
	return result.data;
}

export function client(name: Brand, base: URL, primary: string, secrets: string[]): Send {
	const started = Date.now();
	return async (label, path, { key = primary, method = "GET", data, publicHost } = {}) => {
		const headers = new Headers({
			Host: publicHost ?? defaultHost,
			"User-Agent":
				"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
		});
		if (key !== null) headers.set("X-Api-Key", key);
		if (data !== undefined) headers.set("Content-Type", "application/json");
		let response: Response;
		let raw: string;
		try {
			response = await fetch(new URL(publicHost ? path : `/rest/v3${path}`, base), {
				headers,
				method,
				body: JSON.stringify(data),
				redirect: "manual",
				proxy: false,
				signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
			});
			raw = await response.text();
		} catch {
			throw new Error(`${name} ${label}: fixture request failed`);
		}
		const location = response.headers.get("location");
		if (secrets.some((secret) => raw.includes(secret) || location?.includes(secret)))
			throw new Error(`${name} ${label}: response exposed a fixture credential`);
		const mediaType = response.headers.get("content-type")?.split(";", 1)[0];
		const body: unknown = mediaType?.includes("json")
			? JSON.parse(raw, (field, value: unknown) => {
					if (field !== "dateCreated" && field !== "date") return value;
					const date = typeof value === "string" ? Date.parse(value) : NaN;
					ok(
						Number.isFinite(date) && date >= started - 1000 && date <= Date.now() + 1000,
						`${name} ${label}: invalid fixture timestamp`,
					);
					return `<${field}>`;
				})
			: publicHost
				? null
				: raw;
		return { status: response.status, body: normalizeProblem(name, mediaType, body), location };
	};
}

export function matrix(reference: Send, native: Send): Matrix {
	let requests = 0;
	const differences = new Map<string, Difference>();
	function status(label: string, result: Observation, want: number) {
		deepStrictEqual(result.status, want, `${label}: expected HTTP ${want}, got ${result.status}`);
		if (want >= 400) deepStrictEqual(parse(label, problem, result.body).status, want, label);
	}
	async function both(label: string, path: string, options?: Options) {
		const result = await Promise.all([reference(label, path, options), native(label, path, options)]);
		requests++;
		return result;
	}
	async function compare(label: string, path: string, want: number, options?: Options) {
		const [expected, actual] = await both(label, path, options);
		if (options?.publicHost) {
			deepStrictEqual(expected.status, want, `Shlink ${label}`);
			deepStrictEqual(actual.status, want, `ZipTwig ${label}`);
		} else {
			status(`Shlink ${label}`, expected, want);
			status(`ZipTwig ${label}`, actual, want);
		}
		deepStrictEqual(actual, expected, label);
		return actual;
	}
	function difference(policy: string, upstream: number, ziptwig: number) {
		const name = `${policy}:${upstream}:${ziptwig}`;
		const existing = differences.get(name);
		if (existing) existing.observations++;
		else differences.set(name, { policy, shlink: upstream, ziptwig, observations: 1 });
	}
	return {
		both,
		status,
		compare,
		difference,
		evidence: () => ({ requests, differences: [...differences.values()] }),
	};
}
