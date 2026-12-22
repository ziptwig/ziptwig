import { fileURLToPath } from "node:url";
import { $ } from "bun";

// Native workerd provides its own local D1 implementation. Never point tests at a deployed binding.
const dir = `.local/runtime-${crypto.randomUUID()}`;
try {
	const build = await Bun.build({
		entrypoints: [fileURLToPath(new URL("./runtime.ts", import.meta.url))],
		target: "browser",
		format: "esm",
		outdir: dir,
		naming: "test.js",
	});
	if (!build.success) throw new AggregateError(build.logs, "Failed to build Worker test");
	const config = {
		name: "ziptwig-test",
		compatibility_date: "2026-12-17",
		main: "test.js",
		no_bundle: true,
		d1_databases: [{ binding: "DB", database_name: "ziptwig-test", database_id: crypto.randomUUID() }],
	};
	await Bun.write(`${dir}/wrangler.json`, JSON.stringify(config));
	await $`workerd test --experimental -s http=127.0.0.1:0 --data-dir ${dir}/data ${dir}/wrangler.json`;
} finally {
	await $`rm -rf ${dir}`;
}
