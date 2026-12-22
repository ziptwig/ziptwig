import { isRecord } from "../../domain/shared/validation";
import { createBunTitleTransport } from "../../infrastructure/bun/services/title-transport";
import type { Database } from "../../infrastructure/database/connection";
import { deployment } from "../../runtime/settings";
import app from "../http/router";
import { RequestError } from "./console/context";

// Local operators use the same request validation and transactions as HTTP clients.
// This transient credential belongs only to the in-process binding, never to the listener.
export function management(db: Database) {
	const settings = deployment(Bun.env);
	const origin = new URL(Bun.env.DEFAULT_ORIGIN || `http://127.0.0.1:${Bun.env.PORT || 8787}`).origin;
	const env = {
		...settings,
		DEFAULT_ORIGIN: origin,
		DB: db,
		API_KEY: crypto.randomUUID(),
		API_KEY_NAME: "",
		fetchTitle: createBunTitleTransport(false),
		MERCURE_JWT_SECRET: Bun.env.MERCURE_JWT_SECRET,
	};
	async function request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await app.fetch(
			new Request(`${origin + settings.BASE_PATH}/rest/v3${path}`, {
				method,
				headers: { "X-Api-Key": env.API_KEY, "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
			env,
		);
		const text = await response.text();
		const data = text ? JSON.parse(text) : undefined;
		if (!response.ok)
			throw new RequestError(
				isRecord(data) && typeof data.detail === "string"
					? data.detail
					: `Operation failed: ${response.status}`,
				response.status,
				data,
			);
		return data;
	}
	return { origin, request };
}
