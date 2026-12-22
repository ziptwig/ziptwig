import type { Database } from "bun:sqlite";
import { afterEach, beforeEach } from "bun:test";
import worker from "../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../src/infrastructure/bun/database/sqlite";
import type { Database as Store } from "../../src/infrastructure/database/connection";
import { defaults, type Env } from "../../src/runtime/settings";

const origin = "https://go.test";
const apiKey = "local-test-key";

export function createTestClient() {
	let db: Database;
	let store: Store;
	beforeEach(() => {
		db = openDatabase();
		store = localBinding(db);
	});
	afterEach(() => db.close());

	function request(
		path: string,
		{ cf, ...init }: Omit<RequestInit, "cf"> & { cf?: Record<string, unknown> } = {},
		options: Partial<typeof defaults> & Pick<Env, "API_KEYS" | "DISABLE_TRACKING_FROM"> = {},
	) {
		const req = new Request(new URL(path, origin).href, init);
		if (cf) Object.defineProperty(req, "cf", { value: cf });
		return worker.fetch(req, {
			...defaults,
			...options,
			DB: store,
			DEFAULT_ORIGIN: origin,
			API_KEY: apiKey,
		});
	}

	function api(path: string, method = "GET", data?: unknown) {
		return request(`/rest/v3${path}`, {
			method,
			headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
			body: JSON.stringify(data),
		});
	}

	function visit(path: string, headers?: Record<string, string>) {
		return request(path, { headers, redirect: "manual" });
	}

	return { api, request, visit };
}
