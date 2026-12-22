import { reduceInput } from "../../support/reduce";
import { Difference, equal, type matrixClient } from "./client";
import { properties, seeds, stateMachine } from "./properties";
import { replay } from "./replay";
import type { Options } from "./sequences";
import { apiKey, type Dialect } from "./settings";

export async function generatedCases(
	matrix: ReturnType<typeof matrixClient>,
	owner: string,
	dialect: Dialect,
) {
	const { check, shlink, clients } = matrix;
	async function generated(id: string, options: Options = {}) {
		try {
			return await check(id, options);
		} catch (failure) {
			if (!(failure instanceof Difference)) throw failure;
			const reduced = await reduceInput(options, (candidate) =>
				replay(dialect, failure, id, { ...candidate, status: options.status }),
			);
			throw new Error(`${failure.message}; isolated reproducer: ${JSON.stringify(reduced)}`);
		}
	}

	// SQLite stores the broken title. PostgreSQL rejects the write instead.
	// In either case ZipTwig must preserve the complete UTF-8 prefix.
	let splitTitles = 0;
	async function splitTitle(code: string, title: string, previous: unknown) {
		const path = `/rest/v3/short-urls/${code}`;
		const headers = {
			Host: "go.test",
			"X-Api-Key": apiKey,
			Origin: "https://ui.test",
			"Content-Type": "application/json",
			"X-Request-Id": "ziptwig-comparison",
		};
		for (const [id, method] of [
			["editShortUrl", "PATCH"],
			["getShortUrl", "GET"],
		]) {
			const init = { headers, method, body: method === "PATCH" ? JSON.stringify({ title }) : undefined };
			const upstream = await shlink(id, path, init);
			if (dialect === "postgres" && method === "GET") {
				equal(
					"PostgreSQL retained the pre-write title",
					{ ...upstream, status: 200, type: "application/json", body: previous, schemaDrift: "" },
					upstream,
				);
				for (const { name, send } of clients)
					equal(`${name} retained the valid prefix`, upstream, await send(id, path, init));
				continue;
			}
			equal(
				`Shlink ${id} split title`,
				{
					status: 500,
					type: "application/problem+json",
					body: {
						type: "https://shlink.io/api/error/internal-server-error",
						title: "Internal Server Error",
						status: 500,
						detail: "An unknown error occurred.",
					},
					location: null,
					schemaDrift: "",
					headers: upstream.headers,
				},
				upstream,
			);
			for (const { name, send } of clients) {
				equal(
					`${name} ${id} split title`,
					{ ...upstream, status: 200, type: "application/json", body: previous },
					await send(id, path, init),
				);
			}
		}
		splitTitles++;
	}

	const runs = [];
	for (const seed of seeds) {
		console.info(`Generating HTTP cases with ZIPTWIG_SEED=${seed}.`);
		const before = splitTitles;
		const inputs = await properties(seed, generated, splitTitle);
		if (splitTitles === before) throw new Error(`ZIPTWIG_SEED=${seed} missed UTF-8 truncation`);
		const transitions = await stateMachine(seed, check, owner);
		runs.push({ seed, inputs, transitions, splitTitles: splitTitles - before });
	}
	return runs;
}
