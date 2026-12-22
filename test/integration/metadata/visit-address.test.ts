import { expect, test } from "bun:test";
import worker from "../../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { defaults } from "../../../src/runtime/settings";

test("visit addresses follow Shlink masking and opt-outs without appearing in REST reports", async () => {
	using db = openDatabase();
	const env = {
		...defaults,
		DB: localBinding(db),
		DEFAULT_ORIGIN: "https://go.test",
		API_KEY: "test-key",
	};
	for (const [ip, settings] of [
		["203.0.113.7", {}],
		["127.0.0.1", {}],
		["2001:db8::7", {}],
		["2001:db8::7", { ANONYMIZE_REMOTE_ADDR: "false" }],
		["203.0.113.7", { DISABLE_IP_TRACKING: "true", ANONYMIZE_REMOTE_ADDR: "false" }],
	] as const) {
		await worker.fetch(new Request("https://go.test/missing", { headers: { "CF-Connecting-IP": ip } }), {
			...env,
			...settings,
		});
	}
	expect(db.query("SELECT remote_addr FROM visits ORDER BY id").values().flat()).toEqual([
		"203.0.113.0",
		"127.0.0.1",
		null,
		"2001:db8::7",
		null,
	]);
	const report = await worker.fetch(
		new Request("https://go.test/rest/v3/visits/orphan", { headers: { "X-Api-Key": env.API_KEY } }),
		env,
	);
	expect(report.status).toBe(200);
	expect(await report.text()).not.toMatch(/remote_?addr|203\.0\.113|2001:db8|127\.0\.0\.1/i);
});
