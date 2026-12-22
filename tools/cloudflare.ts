import { z } from "zod";
import { credentials } from "../src/domain/identity/access";
import { validateCredentials } from "../src/domain/shared/configuration";
import { trackingExclusions } from "../src/domain/visits/address";
import { d1Migrations } from "../src/infrastructure/bun/migrations/d1";
import { deployment } from "../src/runtime/settings";

function required(name: string) {
	const value = Bun.env[name];
	if (!value) throw new Error(`Set ${name} in the deployment environment.`);
	return value;
}
const token = required("CLOUDFLARE_API_TOKEN");
const account = required("CLOUDFLARE_ACCOUNT_ID");
const name = Bun.env.WORKER_NAME || "ziptwig";
if (!/^[\da-f]{32}$/i.test(account) || !/^[a-z][a-z0-9-]{0,62}$/.test(name))
	throw new Error("Invalid Cloudflare account ID or Worker name.");

const envelopeSchema = z.object({ success: z.boolean(), errors: z.unknown(), result: z.unknown() });

async function api(path: string, body: FormData | Record<string, unknown>, method = "POST") {
	const headers = new Headers({ Authorization: `Bearer ${token}` });
	if (!(body instanceof FormData)) headers.set("Content-Type", "application/json");
	const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
		method,
		headers,
		body: body instanceof FormData ? body : JSON.stringify(body),
		redirect: "error",
	});
	const envelope = envelopeSchema.parse(await response.json());
	if (!response.ok || !envelope.success)
		throw new Error(`Cloudflare ${response.status}: ${JSON.stringify(envelope.errors)}`);
	return envelope.result;
}

const command = Bun.argv[2];
if (command === "create") {
	const result = z.object({ uuid: z.string() }).parse(await api("d1/database", { name }));
	console.info(`Set D1_DATABASE_ID=${result.uuid} before migrating.`);
} else {
	const id = required("D1_DATABASE_ID");
	if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))
		throw new Error("Invalid D1 database ID.");
	const migrations = d1Migrations((path, body) => api(`d1/database/${id}/${path}`, body));
	if (command === "migrate") {
		await migrations.migrate();
		console.info(`D1 schema: ${migrations.version} migrations applied.`);
	} else if (command === "deploy") {
		const key = required("API_KEY");
		validateCredentials(key);
		const settings = deployment(Bun.env);
		const origin = new URL(required("DEFAULT_ORIGIN"));
		if (origin.protocol !== "https:" || origin.href !== `${origin.origin}/`)
			throw new Error("DEFAULT_ORIGIN must be an HTTPS origin without a path.");
		if (!(await migrations.current())) throw new Error("Migrate the target database first.");
		const bindings = [
			{ type: "d1", name: "DB", id },
			{ type: "secret_text", name: "API_KEY", text: key },
			...Object.entries(settings).map(([name, value]) => ({
				type: "plain_text",
				name,
				text: value,
			})),
		];
		if (Bun.env.DISABLE_TRACKING_FROM) {
			trackingExclusions(Bun.env.DISABLE_TRACKING_FROM);
			bindings.push({
				type: "secret_text",
				name: "DISABLE_TRACKING_FROM",
				text: Bun.env.DISABLE_TRACKING_FROM,
			});
		}
		if (Bun.env.API_KEYS) {
			credentials(Bun.env.API_KEYS, key, Bun.env.API_KEY_NAME ?? "", origin.origin);
			bindings.push({ type: "secret_text", name: "API_KEYS", text: Bun.env.API_KEYS });
		}
		if (Bun.env.MERCURE_PUBLIC_HUB_URL) {
			const secret = required("MERCURE_JWT_SECRET");
			bindings.push({ type: "secret_text", name: "MERCURE_JWT_SECRET", text: secret });
		}
		const form = new FormData();
		form.set(
			"metadata",
			JSON.stringify({
				main_module: "worker.js",
				compatibility_date: "2026-12-17",
				bindings,
				observability: { enabled: false },
			}),
		);
		form.set(
			"worker.js",
			Bun.file("dist/worker.js", { type: "application/javascript+module" }),
			"worker.js",
		);
		await api(`workers/scripts/${name}`, form, "PUT");
		console.info(
			`Published ${name}. Attach ${origin.hostname} as a Worker Custom Domain before sending traffic.`,
		);
	} else throw new Error("Expected create, migrate or deploy.");
}
