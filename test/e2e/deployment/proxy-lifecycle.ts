import { z } from "zod";
import { normalizeHealth } from "../../support/identity";

export async function probeDeployment(base: URL, key: string) {
	if (base.hostname !== "127.0.0.1") throw new Error("Expected a loopback proxy");
	const root = base.href.replace(/\/$/, "");
	const links = "/rest/v3/short-urls";
	const customSlug = `probe-${crypto.randomUUID()}`;
	const path = `${links}/${customSlug}`;
	const longUrl = `https://target.invalid/${crypto.randomUUID()}`;
	const record = z.object({
		shortCode: z.literal(customSlug),
		longUrl: z.literal(longUrl),
		visitsSummary: z.object({ total: z.number() }),
	});
	async function request(
		route: string,
		method: string,
		status: number | readonly number[],
		authenticated: boolean,
		data?: object,
	) {
		const headers = new Headers();
		if (authenticated) headers.set("X-Api-Key", key);
		if (data) headers.set("Content-Type", "application/json");
		const response = await fetch(`${root}${route}`, {
			method,
			headers,
			body: data && JSON.stringify(data),
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.timeout(15000),
		});
		if (typeof status === "number" ? response.status !== status : !status.includes(response.status)) {
			await response.body?.cancel();
			throw new Error(`${method} ${route}: expected ${status}, got ${response.status}`);
		}
		return response;
	}
	const health = await request("/rest/health", "GET", 200, false);
	z.object({ status: z.literal("pass") }).parse(normalizeHealth("ZipTwig", await health.json()));
	await (await request(links, "GET", 401, false)).body?.cancel();
	await (await request(path, "GET", 404, true)).body?.cancel();
	let committed = false;
	const failures: unknown[] = [];
	try {
		const response = await request(links, "POST", 200, true, { customSlug, longUrl });
		committed = true;
		const created = record.safeParse(await response.json());
		if (!created.success || created.data.visitsSummary.total !== 0)
			throw new Error("Unexpected created link");
		const visit = await request(`/${customSlug}`, "GET", 302, false);
		await visit.body?.cancel();
		if (visit.headers.get("location") !== longUrl) throw new Error("Unexpected redirect destination");
		const saved = record.safeParse(await (await request(path, "GET", 200, true)).json());
		if (!saved.success || saved.data.visitsSummary.total !== 1) throw new Error("Visit did not persist");
	} catch (error) {
		failures.push(error);
	}
	try {
		// A failed response can follow a committed write. Only delete our own marker.
		const current = await request(path, "GET", committed ? 200 : [200, 404], true);
		if (current.ok) {
			if (!record.safeParse(await current.json()).success)
				throw new Error(`Refusing to delete unrecognized ${customSlug}`);
			await (await request(path, "DELETE", 204, true)).body?.cancel();
			await (await request(path, "GET", 404, true)).body?.cancel();
		} else await current.body?.cancel();
	} catch (error) {
		failures.push(error);
	}
	if (failures.length) throw new AggregateError(failures, `Deployment probe failed: ${customSlug}`);
	return { health: 200, unauthenticated: 401, redirect: 302, visits: 1, deleted: 204, afterDelete: 404 };
}
