import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveGeoIp } from "../../../src/infrastructure/bun/visits/live-geo-ip";

test("keeps the previous lookup across deletion and corrupt data, then accepts a valid replacement", async () => {
	const dir = await mkdtemp(join(tmpdir(), "geo-reload-"));
	const path = join(dir, "city.mmdb");
	const data = Buffer.from(
		await Bun.file(new URL("../../support/fixtures/metadata.mmdb", import.meta.url)).arrayBuffer(),
	);
	const request = new Request("https://go.test", { headers: { "CF-Connecting-IP": "2001:db8::7" } });
	try {
		await Bun.write(path, data);
		const reader = new LiveGeoIp(path);
		await reader.reload();
		await rm(path);
		await expect(reader.reload()).rejects.toThrow();
		expect(reader.locate(request)?.city).toBe("Montréal");
		await Bun.write(path, "invalid");
		await expect(reader.reload()).rejects.toThrow();
		expect(reader.locate(request)?.city).toBe("Montréal");
		data.write("Vancouver", data.indexOf("Montréal"));
		await Bun.write(path, data);
		await reader.reload();
		expect(reader.locate(request)?.city).toBe("Vancouver");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
