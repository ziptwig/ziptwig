import worker from "../../dist/worker.js";
import {
	migrationStatements,
	sqliteMigrationFiles,
} from "../../src/infrastructure/database/migrations.js";
import { defaults } from "../../src/runtime/settings.js";

// Bootstrap only the isolated D1 used by the local HTTP comparison.
let initialized: Promise<D1Result[]> | undefined;
export default {
	async fetch(
		request: Request,
		env: { DB: D1Database; API_KEY: string; API_KEYS: string } & Partial<typeof defaults> & {
				MERCURE_JWT_SECRET?: string;
			},
		ctx: ExecutionContext,
	) {
		initialized ??= env.DB.batch(
			sqliteMigrationFiles.flatMap(migrationStatements).map((query) => env.DB.prepare(query)),
		);
		await initialized;
		const origin = "https://go.test";
		return worker.fetch(
			request,
			{
				...defaults,
				...env,
				DEFAULT_ORIGIN: origin,
			},
			ctx,
		);
	},
};
