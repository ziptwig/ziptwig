import { observeRequest, observeResponse, operations } from "../../support/contract";
import { interrupted } from "../../support/harness/reference";
import { type Brand, normalizeHealth, normalizeProblem } from "../../support/identity";
import type { Options } from "./sequences";
import { apiKey, origin } from "./settings";

export function equal(label: string, expected: unknown, actual: unknown) {
	if (Bun.deepEquals(expected, actual, true)) return;
	throw new Error(
		`${label}\nExpected: ${JSON.stringify(expected, null, 2)}\nReceived: ${JSON.stringify(actual, null, 2)}`,
	);
}

function client(name: string, base: URL, brand: Brand) {
	const started = Date.now();
	const timestamps = new Map<string, string>();
	return async (id: string, path: string, init: RequestInit) => {
		const label = `${name} ${id}`;
		const response = await fetch(new URL(path, base), {
			...init,
			proxy: false,
			redirect: "manual",
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		});
		const type = response.headers.get("content-type")?.split(";", 1)[0];
		const location = response.headers.get("location");
		let body: unknown;
		const contractMethod = init.method !== "OPTIONS" && init.method !== "HEAD";
		if (type === "image/gif") body = new Uint8Array(await response.arrayBuffer());
		else if (type?.endsWith("json") && init.method !== "HEAD") body = await response.json();
		else body = await response.text();
		const schemaDrift = contractMethod ? observeResponse(id, response.status, type, body) : "";
		if (contractMethod) {
			body =
				id === "health" &&
				(response.status === 200 || response.status === 503) &&
				(type === "application/health+json" || type === "application/json")
					? normalizeHealth(brand, body)
					: normalizeProblem(brand, type, body);
		}
		function normalize(record: unknown) {
			if (!record || typeof record !== "object") return;
			for (const [key, value] of Object.entries(record)) {
				if (key !== "dateCreated" && key !== "date") {
					normalize(value);
					continue;
				}
				const time = Date.parse(value);
				if (
					!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/.test(value) ||
					!Number.isFinite(time) ||
					time < started - 5000 ||
					time > Date.now() + 5000
				) {
					throw new Error(`${label}: invalid ${key}: ${value}`);
				}
				// Each visited URL is requested once before reading its reports. Repeated reads must agree.
				const identity =
					"shortUrl" in record ? record.shortUrl : "visitedUrl" in record ? record.visitedUrl : null;
				if (typeof identity !== "string") throw new Error(`${label}: missing timestamp identity`);
				if (timestamps.has(identity)) equal(`${label} changed ${key}`, timestamps.get(identity), value);
				timestamps.set(identity, value);
				Reflect.set(record, key, `<${key}>`);
			}
		}
		if (type?.endsWith("json")) normalize(body);
		if (id === "shortenUrl" && response.ok && contractMethod) {
			if (type === "text/plain") {
				if (typeof body !== "string" || !/^https:\/\/go\.test\/[a-zA-Z0-9]{5}$/.test(body))
					throw new Error(`${label}: invalid plain short URL`);
				body = `${origin}/<generated>`;
			} else {
				if (
					!body ||
					typeof body !== "object" ||
					!("shortCode" in body) ||
					typeof body.shortCode !== "string" ||
					!("shortUrl" in body)
				)
					throw new Error(`${label}: missing generated link`);
				if (!/^[a-zA-Z0-9]{5}$/.test(body.shortCode))
					throw new Error(`${label}: invalid generated code`);
				equal(`${label} generated URL`, `${origin}/${body.shortCode}`, body.shortUrl);
				body.shortCode = "<generated>";
				body.shortUrl = `${origin}/<generated>`;
			}
		}
		const headers = Object.fromEntries(
			[
				"allow",
				"access-control-allow-origin",
				"access-control-allow-methods",
				"access-control-allow-headers",
				"access-control-max-age",
				"access-control-allow-credentials",
				"access-control-expose-headers",
				"cache-control",
				"expires",
				"etag",
				"last-modified",
				"pragma",
				"vary",
				"www-authenticate",
				"retry-after",
				"content-disposition",
				"content-language",
				"content-location",
				"link",
				"set-cookie",
				"x-request-id",
			].map((key) => [key, response.headers.get(key)]),
		);
		return { status: response.status, type, location, headers, body, schemaDrift };
	};
}

export class Difference extends Error {
	constructor(
		readonly backend: string,
		readonly signature: string,
		label: string,
	) {
		super(`${label}: Shlink vs ${backend}, ${signature}`);
	}
}

function firstDifference(expected: unknown, actual: unknown): string {
	if (expected && actual && typeof expected === "object" && typeof actual === "object") {
		const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
		for (const key of keys) {
			const left: unknown = Reflect.get(expected, key);
			const right: unknown = Reflect.get(actual, key);
			if (!Bun.deepEquals(left, right, true)) return `/${key}${firstDifference(left, right)}`;
		}
	}
	return "";
}

export function matrixClient(reference: URL, instances: Record<string, URL>) {
	const shlink = client("Shlink", reference, "Shlink");
	const clients = Object.entries(instances).map(([name, url]) => ({
		name,
		send: client(name, url, "ZipTwig"),
	}));
	const covered = new Set<string>();
	let requests = 0;
	async function check(id: string, options: Options = {}) {
		const operation = operations.get(id);
		if (!operation) throw new Error(`Unknown operation ${id}`);
		const { path } = operation;
		const method = options.method ?? operation.method;
		const { status = 200, query, data, key = apiKey } = options;
		const params: Record<string, string> = {
			version: "3",
			shortCode: "campaign",
			tag: "after",
			domain: "go.test",
			...options.params,
		};
		const route = path.replace(/\{(\w+)\}/g, (_, field) => encodeURIComponent(params[field]));
		const search = new URLSearchParams();
		for (const [name, value] of Object.entries(query ?? {})) {
			if (Array.isArray(value)) for (const item of value) search.append(name, item);
			else search.append(name, value);
		}
		const target = search.size ? `${route}?${search}` : route;
		const headers = new Headers({
			Host: "go.test",
			"X-Request-Id": "ziptwig-comparison",
			"User-Agent":
				options.agent ??
				"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
		});
		if (path.startsWith("/rest/")) headers.set("Origin", "https://ui.test");
		if (options.accept) headers.set("Accept", options.accept);
		if (method === "OPTIONS") {
			headers.set("Access-Control-Request-Headers", "X-Api-Key, Content-Type");
			headers.set("Access-Control-Request-Method", operation.method);
		}
		if (key && path.startsWith("/rest/v")) headers.set("X-Api-Key", key);
		if (data !== undefined) headers.set("Content-Type", "application/json");
		const init = { method, headers, body: typeof data === "string" ? data : JSON.stringify(data) };
		const [expected, ...responses] = await Promise.all([
			shlink(id, target, init),
			...clients.map(({ send }) => send(id, target, init)),
		]);
		const label = `${id} (${method}, case ${++requests})`;
		if (expected.status !== status) {
			throw new Error(
				`${label}: expected Shlink status ${status}, received ${JSON.stringify(expected)}`,
			);
		}
		for (const [i, response] of responses.entries()) {
			if (!Bun.deepEquals(expected, response, true)) {
				const signature = `${expected.status} vs ${response.status} at ${firstDifference(expected, response)}`;
				throw new Difference(clients[i].name, signature, label);
			}
		}
		if (!options.method) {
			observeRequest(id, params, search, data);
			if (status < 400 || (id === "mercureInfo" && status === 501)) covered.add(id);
		}
		return expected;
	}
	return {
		check,
		shlink,
		clients,
		covered,
		get requests() {
			return requests;
		},
	};
}
