import {
	withDatabases,
	withEdge,
	withNativePostgres,
	withPostgres,
} from "../../support/harness/fixtures";
import { localDocker, withReference } from "../../support/harness/reference";
import { withPostgresReference } from "../database/outage";
import { Difference, matrixClient } from "./client";
import type { Options } from "./sequences";
import { apiKey, type Dialect, origin, referenceOptions } from "./settings";

// Reproduce a failure on clean storage, not by resubmitting writes to the
// original servers. A state-dependent failure keeps its original seed and index.
export async function replay(dialect: Dialect, error: Difference, id: string, options: Options) {
	async function attempt(reference: URL, instance: URL) {
		const { check } = matrixClient(reference, { [error.backend]: instance });
		const customSlug = options.params?.shortCode;
		if (customSlug && id !== "createShortUrl")
			await check("createShortUrl", { data: { customSlug, longUrl: "https://dest.test/input" } });
		try {
			await check(id, options);
			return false;
		} catch (failure) {
			return failure instanceof Difference && failure.signature === error.signature;
		}
	}
	if (dialect === "postgres")
		return withPostgres(localDocker, (db, password) =>
			withPostgresReference(db, password, apiKey, referenceOptions, (reference) =>
				withNativePostgres(localDocker, db, password, apiKey, origin, "[]", (base) =>
					attempt(reference, base),
				),
			),
		);
	return withReference(apiKey, referenceOptions, (reference) => {
		if (error.backend === "D1") return withEdge(apiKey, "[]", (base) => attempt(reference, base));
		return withDatabases(localDocker, apiKey, origin, "[]", (sqlite, postgres) =>
			attempt(reference, error.backend === "SQLite" ? sqlite : postgres),
		);
	});
}
