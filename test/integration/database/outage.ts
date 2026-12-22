import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { z } from "zod";
import { observeResponse } from "../../support/contract";
import { interrupted, localDocker, withReference } from "../../support/harness/reference";
import { type Brand, normalizeHealth, problemType } from "../../support/identity";

const api = "/rest/v3/short-urls";
const internalError = (brand: Brand) => ({
	status: 500,
	type: "application/problem+json",
	location: null,
	body: {
		title: "Internal Server Error",
		type: problemType(brand, "internal-server-error"),
		status: 500,
		detail: "An unknown error occurred.",
	},
});

type Reply = { status: number; type: string | undefined; location: string | null; body: unknown };

async function request(base: URL, path: string, method = "GET", apiKey?: string, data?: object) {
	const headers = new Headers({ Host: "go.test" });
	if (apiKey) headers.set("X-Api-Key", apiKey);
	if (data) headers.set("Content-Type", "application/json");
	const response = await fetch(new URL(path, base), {
		method,
		headers,
		body: data && JSON.stringify(data),
		proxy: false,
		redirect: "manual",
		signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
	});
	const type = response.headers.get("content-type")?.split(";", 1)[0];
	const location = response.headers.get("location");
	const body: unknown = type?.endsWith("json") ? await response.json() : await response.text();
	return { status: response.status, type, location, body };
}

function assertHealth(reply: Reply, status: 200 | 503, brand: Brand) {
	const normalized = { ...reply, body: normalizeHealth(brand, reply.body) };
	deepStrictEqual(normalized, {
		status,
		type: "application/health+json",
		location: null,
		body: {
			status: status === 200 ? "pass" : "fail",
			version: "5.2.1",
			links: { about: "https://shlink.io", project: "https://github.com/shlinkio/shlink" },
		},
	});
	observeResponse("health", reply.status, reply.type, reply.body);
	return normalized;
}

export async function withPostgresReference<T>(
	container: string,
	password: string,
	apiKey: string,
	options: string[],
	fn: (reference: URL, shlinkContainer: string) => Promise<T>,
): Promise<T> {
	const network = await localDocker("network", "create", `ziptwig-reference-${crypto.randomUUID()}`);
	try {
		await localDocker("network", "connect", "--alias", "storage", network, container);
		try {
			await localDocker("exec", container, "createdb", "-U", "postgres", "shlink");
			try {
				return await withReference(
					apiKey,
					[
						"-e",
						"SKIP_INITIAL_GEOLITE_DOWNLOAD=true",
						...options,
						"--network",
						network,
						"-e",
						"DB_DRIVER=postgres",
						"-e",
						"DB_HOST=storage",
						"-e",
						"DB_USER=postgres",
						"-e",
						`DB_PASSWORD=${password}`,
						"-e",
						"DB_NAME=shlink",
					],
					fn,
				);
			} finally {
				await localDocker("exec", container, "dropdb", "--force", "-U", "postgres", "shlink");
			}
		} finally {
			await localDocker("network", "disconnect", network, container);
		}
	} finally {
		await localDocker("network", "rm", network);
	}
}

// Each server uses its own database inside the same disposable fixture.
export async function compareOutage(native: URL, container: string, apiKey: string, reference: URL) {
	async function sql(database: string, ...queries: string[]) {
		return localDocker(
			"exec",
			container,
			"psql",
			"-U",
			"postgres",
			"-d",
			database,
			"-At",
			"-v",
			"ON_ERROR_STOP=1",
			...queries.flatMap((query) => ["-c", query]),
		);
	}
	const targets = [reference, native];
	const brands = ["Shlink", "ZipTwig"] as const;
	const health = (base: URL) => request(base, "/rest/health");
	async function bothHealthy() {
		for (const [i, reply] of (await Promise.all(targets.map(health))).entries())
			assertHealth(reply, 200, brands[i]);
	}
	await bothHealthy();

	// Hide the fixture schema without disconnecting PostgreSQL. Both databases
	// still accept SQL; only ZipTwig health requires the application schema.
	async function withoutSchema(database: string, base: URL, status: 200 | 503, brand: Brand) {
		await sql(database, "ALTER SCHEMA public RENAME TO outage_hidden");
		try {
			equal(await sql(database, "SELECT to_regnamespace('public') IS NULL"), "t");
			const reply = await health(base);
			assertHealth(reply, status, brand);
			return reply.status;
		} finally {
			await sql(database, "ALTER SCHEMA outage_hidden RENAME TO public");
		}
	}
	const uninitialized = {
		shlink: await withoutSchema("shlink", reference, 200, "Shlink"),
		ziptwig: await withoutSchema("postgres", native, 503, "ZipTwig"),
	};
	await bothHealthy();

	const start = Date.now();
	const identity = `outage-${crypto.randomUUID()}`;
	const existing = {
		customSlug: `${identity}-existing`,
		longUrl: `https://recovery.test/${identity}/existing`,
	};
	const pending = {
		customSlug: `${identity}-pending`,
		longUrl: `https://recovery.test/${identity}/pending`,
	};
	const write = (base: URL, data: typeof existing) => request(base, api, "POST", apiKey, data);
	const read = (base: URL, code: string) => request(base, `${api}/${code}`, "GET", apiKey);
	const created = z.looseObject({ shortCode: z.string(), longUrl: z.string(), dateCreated: z.string() });
	async function snapshot(base: URL, data: typeof existing) {
		const { status, type, location, body } = await write(base, data);
		deepStrictEqual([status, type, location], [200, "application/json", null]);
		observeResponse("createShortUrl", status, type, body);
		const record = created.parse(body);
		equal(record.shortCode, data.customSlug);
		equal(record.longUrl, data.longUrl);
		match(record.dateCreated, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
		const time = Date.parse(record.dateCreated);
		ok(time >= start - 5000 && time <= Date.now() + 5000, "Invalid creation timestamp");
		return { status, type, location, body };
	}
	const before = await Promise.all(targets.map((target) => snapshot(target, existing)));
	let upstreamTransitionError = false;
	try {
		await sql(
			"template1",
			"ALTER DATABASE shlink ALLOW_CONNECTIONS false",
			"ALTER DATABASE postgres ALLOW_CONNECTIONS false",
			"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('shlink', 'postgres')",
		);
		const actual = assertHealth(await health(native), 503, "ZipTwig");
		let expected = await health(reference);
		// If Shlink first used its killed connection, its next fresh connection
		// must be rejected cleanly and produce the normal disconnected document.
		if (expected.status === 500) {
			deepStrictEqual(expected, internalError("Shlink"));
			upstreamTransitionError = true;
			expected = await health(reference);
		}
		deepStrictEqual(actual, assertHealth(expected, 503, "Shlink"));
		for (const [i, target] of targets.entries()) {
			const error = internalError(brands[i]);
			deepStrictEqual(await read(target, existing.customSlug), error);
			deepStrictEqual(await write(target, pending), error);
		}
	} finally {
		await sql(
			"template1",
			"ALTER DATABASE shlink ALLOW_CONNECTIONS true",
			"ALTER DATABASE postgres ALLOW_CONNECTIONS true",
		);
	}

	await bothHealthy();
	for (const [i, base] of targets.entries()) {
		deepStrictEqual(await read(base, existing.customSlug), before[i], "Outage lost a committed link");
		deepStrictEqual(await read(base, pending.customSlug), {
			status: 404,
			type: "application/problem+json",
			location: null,
			body: {
				shortCode: pending.customSlug,
				title: "Short URL not found",
				type: problemType(brands[i], "short-url-not-found"),
				status: 404,
				detail: `No URL found with short code "${pending.customSlug}"`,
			},
		});
		const saved = await snapshot(base, pending);
		deepStrictEqual(await read(base, pending.customSlug), saved, "Recovered write did not persist");
	}
	return {
		uninitialized,
		disconnected: { shlink: 503, ziptwig: 503, read: 500, write: 500, upstreamTransitionError },
		recovered: {
			shlink: 200,
			ziptwig: 200,
			committedRead: 200,
			failedWriteAbsent: 404,
			write: 200,
			readback: 200,
		},
	};
}
