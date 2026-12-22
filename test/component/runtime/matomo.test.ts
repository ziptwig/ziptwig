import { expect, it } from "bun:test";
import { liveMatomo } from "../../../src/infrastructure/bun/visits/live";

it.each([
	{ MATOMO_ENABLED: "true" },
	{ MATOMO_ENABLED: "false", MATOMO_LIVE_ENABLED: "true" },
	{ MATOMO_ENABLED: "true", MATOMO_LIVE_ENABLED: "false" },
])("requires both Matomo opt-ins (%j)", (env) => {
	expect(liveMatomo(env)).toBeUndefined();
});

it("posts a new page view to the configured Matomo site", async () => {
	const requests: Array<{ path: string; method: string; body: URLSearchParams }> = [];
	const sink = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			requests.push({
				path: new URL(request.url).pathname,
				method: request.method,
				body: new URLSearchParams(await request.text()),
			});
			return new Response(null, { status: 204 });
		},
	});
	try {
		const track = liveMatomo({
			MATOMO_ENABLED: "true",
			MATOMO_LIVE_ENABLED: "true",
			MATOMO_BASE_URL: `${sink.url.origin}/analytics/`,
			MATOMO_SITE_ID: "7",
			MATOMO_API_TOKEN: "local-test-token",
			MATOMO_VISIT_TYPE_DIMENSION_ID: "4",
			MATOMO_IS_ORPHAN_DIMENSION_ID: "5",
			MATOMO_VISIT_DOMAIN_DIMENSION_ID: "6",
		});
		await track?.({
			url: "https://short.test/not-found?test=1",
			title: "",
			date: "2026-01-02 03:04:05",
			referrer: "",
			userAgent: "",
			remoteAddr: null,
			visitType: "regular_404",
			isOrphan: true,
			domain: "short.test",
			location: null,
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.path).toBe("/analytics/matomo.php");
		expect(requests[0]?.method).toBe("POST");
		const body = requests[0]?.body;
		expect(Object.fromEntries(body ?? [])).toMatchObject({
			idsite: "7",
			token_auth: "local-test-token",
			url: "https://short.test/not-found?test=1",
			cdt: "2026-01-02 03:04:05",
			dimension4: "regular_404",
			dimension5: "true",
			dimension6: "short.test",
		});
		expect(body?.has("cip")).toBe(false);
	} finally {
		await sink.stop(true);
	}
});
