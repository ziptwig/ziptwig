import { equal } from "node:assert/strict";
import { z } from "zod";
import { interrupted } from "../../support/harness/reference";
import { type Brand, problemType } from "../../support/identity";
import type { Profile } from "./profiles";
import { address, agent, domain, referer, rest } from "./scenario";

export type RequestOptions = {
	method?: string;
	key?: string | null;
	data?: unknown;
	host?: string;
	ip?: string;
};

const problem = z.looseObject({
	type: z.string(),
	title: z.string(),
	detail: z.string(),
	status: z.number().int(),
});

export function configurationClient(base: URL, profile: Profile, apiKey: string, brand: Brand) {
	const started = Date.now();
	const observations: unknown[] = [];

	async function request(path: string, status: number, options: RequestOptions = {}) {
		const {
			method = "GET",
			key = path.startsWith(`${rest}/`) ? apiKey : null,
			data,
			host = domain,
			ip = address,
		} = options;
		const headers = new Headers({
			Host: host,
			"User-Agent": agent,
			Referer: referer,
			"CF-Connecting-IP": ip,
		});
		if (key !== null) headers.set("X-Api-Key", key);
		if (data !== undefined) headers.set("Content-Type", "application/json");
		const response = await fetch(new URL(path, base), {
			method,
			headers,
			body: JSON.stringify(data),
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
		});
		if (response.status !== status) {
			await response.body?.cancel();
			throw new Error(
				`${profile.name}: ${method} ${path}: expected HTTP ${status}, received ${response.status}`,
			);
		}
		return response;
	}

	async function api<T>(path: string, status: number, schema: z.ZodType<T>, options?: RequestOptions) {
		const response = await request(path, status, options);
		try {
			const type = response.headers.get("content-type")?.split(";", 1)[0];
			equal(
				type,
				status >= 400 ? "application/problem+json" : "application/json",
				`${path}: media type`,
			);
			const value: unknown = await response.json();
			return schema.parse(value);
		} finally {
			if (!response.bodyUsed) await response.body?.cancel();
		}
	}

	async function denied(path: string, status: number, kind: string, options?: RequestOptions) {
		const body = await api(path, status, problem, options);
		equal(body.status, status);
		equal(body.type, problemType(brand, kind));
		observations.push({ ...body, type: problemType("Shlink", kind) });
	}

	return { started, request, api, denied, observations };
}

export type ConfigurationClient = ReturnType<typeof configurationClient>;
