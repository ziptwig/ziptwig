import { mkdir, mkdtemp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { $ } from "bun";

const binary = `${process.cwd()}/dist/ziptwig`;

type Docker = (...args: string[]) => Promise<string>;

export async function withServer<T>(
	cwd: string,
	env: Record<string, string>,
	fn: (base: URL) => Promise<T>,
	runtime: "binary" | "source" = "binary",
) {
	const command =
		runtime === "binary" ? [binary] : [process.execPath, "--no-env-file", `${process.cwd()}/server.ts`];
	const proc = Bun.spawn(command, { cwd, env, stdout: "pipe", stderr: "inherit" });
	try {
		const { value } = await proc.stdout.getReader().read();
		const line = new TextDecoder().decode(value).trim();
		const address = line.match(/^ZipTwig listening at (http:\/\/127\.0\.0\.1:\d+\/?)$/);
		if (!address) throw new Error(`Unexpected native startup: ${line}`);
		return await fn(new URL(address[1]));
	} finally {
		proc.kill();
		await proc.exited;
	}
}

let postgresImage: string | undefined;

export async function withPostgres<T>(
	docker: Docker,
	fn: (container: string, password: string) => Promise<T>,
): Promise<T> {
	postgresImage ??= await docker(
		"compose",
		"-f",
		"compose.yaml",
		"-f",
		"compose.postgres.yaml",
		"config",
		"--no-interpolate",
		"--images",
		"postgres",
	);
	const password = crypto.randomUUID();
	const credentials = (await $`mktemp`.text()).trim();
	let container: string;
	try {
		await Bun.write(credentials, `POSTGRES_PASSWORD=${password}\n`);
		container = await docker(
			"run",
			"--rm",
			"--pull=never",
			"-d",
			"-p",
			"127.0.0.1::5432",
			"--env-file",
			credentials,
			postgresImage,
		);
	} finally {
		await Bun.file(credentials).delete();
	}
	try {
		await docker(
			"exec",
			container,
			"sh",
			"-ec",
			"for i in $(seq 1 30); do if pg_isready -h 127.0.0.1 -U postgres; then exit 0; fi; sleep 1; done; exit 1",
		);
		return await fn(container, password);
	} finally {
		await docker("rm", "-f", container);
	}
}

function nativeEnv(apiKey: string, origin: string, apiKeys: string) {
	return { API_KEY: apiKey, API_KEYS: apiKeys, DEFAULT_ORIGIN: origin, PORT: "0", PATH: "" };
}

export async function withNativePostgres<T>(
	docker: Docker,
	container: string,
	password: string,
	apiKey: string,
	origin: string,
	apiKeys: string,
	fn: (base: URL) => Promise<T>,
): Promise<T> {
	const address = await docker("port", container, "5432/tcp");
	if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected loopback PostgreSQL");
	const cwd = (await $`mktemp -d`.text()).trim();
	const pg = {
		...nativeEnv(apiKey, origin, apiKeys),
		DATABASE_URL: `postgres://postgres:${password}@${address}/postgres`,
	};
	try {
		for (let i = 0; i < 2; i++) {
			const migrate = Bun.spawn([binary, "migrate:pg"], { cwd, env: pg, stderr: "inherit" });
			if ((await migrate.exited) !== 0) throw new Error("Native migration failed");
		}
		return await withServer(cwd, pg, fn);
	} finally {
		await $`rm -rf ${cwd}`;
	}
}

export async function withDatabases<T>(
	docker: Docker,
	apiKey: string,
	origin: string,
	apiKeys: string,
	fn: (sqlite: URL, postgres: URL, container: string, password: string) => Promise<T>,
): Promise<T> {
	return withPostgres(docker, async (container, password) => {
		const cwd = (await $`mktemp -d`.text()).trim();
		const env = { ...nativeEnv(apiKey, origin, apiKeys), SQLITE_PATH: "test.sqlite" };
		try {
			return await withServer(cwd, env, (sqlite) =>
				withNativePostgres(docker, container, password, apiKey, origin, apiKeys, (postgres) =>
					fn(sqlite, postgres, container, password),
				),
			);
		} finally {
			await $`rm -rf ${cwd}`;
		}
	});
}

export async function withEdge<T>(
	apiKey: string,
	apiKeys: string,
	fn: (base: URL) => Promise<T>,
	settings: Record<string, string> = {},
) {
	await mkdir(".local", { recursive: true });
	const dir = await mkdtemp(".local/compare-");
	let proc: Bun.Subprocess<"ignore", "pipe", "inherit"> | undefined;
	try {
		const result = await Bun.build({
			entrypoints: [fileURLToPath(new URL("../../support/edge.ts", import.meta.url))],
			target: "browser",
			format: "esm",
			outdir: dir,
			naming: "edge.js",
		});
		if (!result.success) throw new AggregateError(result.logs, "Failed to build D1 fixture");
		await Bun.write(
			`${dir}/wrangler.json`,
			JSON.stringify({
				name: "ziptwig-compare",
				compatibility_date: "2026-12-17",
				main: "edge.js",
				no_bundle: true,
				vars: { ...settings, API_KEY: apiKey, API_KEYS: apiKeys },
				d1_databases: [{ binding: "DB", database_name: "compare", database_id: crypto.randomUUID() }],
			}),
		);
		proc = Bun.spawn(
			[
				"workerd",
				"serve",
				"--experimental",
				"--data-dir",
				`${dir}/data`,
				"--control-fd",
				"1",
				"-s",
				"http=127.0.0.1:0",
				`${dir}/wrangler.json`,
			],
			{ stdout: "pipe", stderr: "inherit" },
		);
		const reader = proc.stdout.getReader();
		const { value } = await reader.read();
		const { port } = JSON.parse(new TextDecoder().decode(value));
		if (!Number.isInteger(port) || port < 1) throw new Error("Missing local workerd port");
		return await fn(new URL(`http://127.0.0.1:${port}`));
	} finally {
		if (proc) {
			proc.kill();
			await proc.exited;
		}
		await $`rm -rf ${dir}`;
	}
}
