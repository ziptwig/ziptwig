import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { withPostgres, withServer } from "../../support/harness/fixtures";

const binary = Boolean(Bun.env.ZIPTWIG_TEST_BINARY);
const command = binary
	? [resolve("dist/ziptwig")]
	: [process.execPath, "--no-env-file", resolve("server.ts")];
const origin = "https://go.test";
const answers = [origin, "sqlite", "links.sqlite", "false", "UTC"];

async function wizard(
	cwd: string,
	action: string,
	inputs: string[],
	path = "settings.json",
	extras: Record<string, string> = {},
) {
	let output = "";
	let pending = "";
	const proc = Bun.spawn([...command, "--config", join(cwd, path), "installer", action], {
		cwd,
		env: { NO_COLOR: "1", ...extras },
		timeout: 3500,
		terminal: {
			data(tty, data) {
				const chunk = new TextDecoder().decode(data);
				output += chunk;
				pending += chunk;
				if (pending.endsWith(" > ")) {
					pending = "";
					const answer = inputs.shift();
					tty.write(answer === undefined ? "\x04" : `${answer}\n`);
				}
			},
		},
	});
	try {
		return { code: await proc.exited, output };
	} finally {
		proc.terminal?.close();
	}
}

test("runtime flags fail before opening a database and never echo credential arguments", async () => {
	await fixture(async (cwd) => {
		for (const args of [
			["--api-key=private-test-value"],
			["--port"],
			["--disable-tracking=maybe"],
			["--port=65536"],
			["--config", "--help"],
		]) {
			const result = Bun.spawnSync([...command, ...args], { cwd, env: {}, timeout: 2000 });
			expect(result.exitCode).toBe(1);
			expect(result.stderr.toString()).toContain("runtime flag");
			expect(result.stderr.toString()).not.toContain("private-test-value");
			expect(await Bun.file(join(cwd, ".local/ziptwig.sqlite")).exists()).toBe(false);
		}
	});
});

async function fixture(fn: (cwd: string, path: string) => Promise<void>) {
	const cwd = await mkdtemp(join(tmpdir(), "ziptwig-install-"));
	try {
		await fn(cwd, join(cwd, "settings.json"));
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}

test("an interactive install provisions SQLite and authenticates a fresh server and CLI", async () => {
	await fixture(async (cwd, path) => {
		const result = await wizard(cwd, "install", [...answers, "yes"]);
		expect(result.code, result.output).toBe(0);
		expect((await stat(path)).mode & 0o777).toBe(0o600);
		const config = z
			.object({ API_KEY: z.string().min(32), SQLITE_PATH: z.string() })
			.parse(await Bun.file(path).json());
		expect(result.output).not.toContain(config.API_KEY);
		expect((await stat(config.SQLITE_PATH)).size).toBeGreaterThan(0);
		const env = { ZIPTWIG_CONFIG: path, PORT: "0" };
		const create = Bun.spawnSync(
			[
				...command,
				`--config=${path}`,
				"--default-origin",
				"https://override.test",
				"short-url:create",
				"--custom-slug=hello",
				"-n",
				"--",
				"https://dest.test/",
			],
			{ cwd, env: { DEFAULT_ORIGIN: "https://env.test", ZIPTWIG_CONFIG: join(cwd, "missing.json") } },
		);
		expect(create.exitCode, create.stderr.toString()).toBe(0);
		expect(create.stdout.toString()).toContain("https://override.test/hello");
		await withServer(
			cwd,
			env,
			async (base) => {
				const report = await fetch(new URL("rest/v3/short-urls", base), {
					headers: { "X-Api-Key": config.API_KEY },
				});
				expect(report.status).toBe(200);
				expect(await report.text()).toContain("https://dest.test/");
			},
			binary ? "binary" : "source",
		);
	});
});

test("update imports a private configuration and set-option changes only the chosen field", async () => {
	await fixture(async (cwd, path) => {
		expect((await wizard(cwd, "install", [...answers, "yes"])).code).toBe(0);
		const original = await Bun.file(path).json();
		expect((await wizard(cwd, "update", [path, "yes"], "copy.json")).code).toBe(0);
		await Bun.write(join(cwd, "unrelated"), "preserve");
		expect((await wizard(cwd, "update", [path, "yes"], "unrelated")).code).not.toBe(0);
		expect(await Bun.file(join(cwd, "unrelated")).text()).toBe("preserve");
		expect(
			(await wizard(cwd, "set-option", ["DISABLE_TRACKING", "true", "yes"], "copy.json")).code,
		).toBe(0);
		expect(await Bun.file(join(cwd, "copy.json")).json()).toEqual({
			...original,
			DISABLE_TRACKING: "true",
		});
		expect((await wizard(cwd, "set-option", ["TIMEZONE", "invalid", "yes"])).code).not.toBe(0);
		expect((await wizard(cwd, "install", [...answers, "yes"])).code).not.toBe(0);
		expect(await Bun.file(path).json()).toEqual(original);
	});
});

test("refuses cancelled, incomplete, invalid or unattended installs before persisting anything", async () => {
	await fixture(async (cwd, path) => {
		for (const input of [
			[...answers, "no"],
			[],
			["https://example.test/path", ...answers.slice(1), "yes"],
		]) {
			expect((await wizard(cwd, "install", input)).code).not.toBe(0);
		}
		const run = Bun.spawnSync([...command, "installer", "install"], {
			cwd,
			env: { ZIPTWIG_CONFIG: path },
			stdin: "ignore",
		});
		expect(run.exitCode).not.toBe(0);
		expect(await Bun.file(path).exists()).toBe(false);
		expect(await Bun.file(join(cwd, "links.sqlite")).exists()).toBe(false);
	});
});

test("init works from the environment, and unsafe or unexpected configuration cannot be loaded", async () => {
	await fixture(async (cwd, path) => {
		const env = { SQLITE_PATH: join(cwd, "db.sqlite") };
		const init = Bun.spawnSync([...command, "installer", "init", "--initial-api-key"], { cwd, env });
		expect(init.exitCode).toBe(0);
		expect(init.stdout.toString()).toContain("Generated API key");
		const valid = { API_KEY: crypto.randomUUID(), DEFAULT_ORIGIN: origin, ...env };
		for (const [mode, settings] of [
			[0o644, valid],
			[0o600, { ...valid, PATH: "denied" }],
		] as const) {
			await Bun.write(path, JSON.stringify(settings));
			await chmod(path, mode);
			const run = Bun.spawnSync([...command, "list"], { cwd, env: { ZIPTWIG_CONFIG: path } });
			expect(run.exitCode).not.toBe(0);
			expect(run.stderr.toString()).not.toContain(Object.values(settings)[0]);
		}
	});
});

test.if(Bun.env.ZIPTWIG_EXTERNAL === "1")(
	"PostgreSQL setup migrates the chosen database without echoing credentials",
	async () => {
		// The reference harness checks the local Docker socket at import time.
		const { localDocker } = await import("../../support/harness/reference");
		await withPostgres(localDocker, async (container, password) => {
			const address = await localDocker("port", container, "5432/tcp");
			if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected loopback PostgreSQL");
			await fixture(async (cwd, path) => {
				const result = await wizard(
					cwd,
					"install",
					[origin, "postgres", "false", "UTC", "yes"],
					"settings.json",
					{ DATABASE_URL: `postgres://postgres:${password}@${address}/postgres` },
				);
				expect(result.code).toBe(0);
				expect(result.output.includes(password)).toBe(false);
				const config = z.object({ API_KEY: z.string() }).parse(await Bun.file(path).json());
				await withServer(
					cwd,
					{ ZIPTWIG_CONFIG: path, PORT: "0" },
					async (base) => {
						const report = await fetch(new URL("rest/v3/short-urls", base), {
							headers: { "X-Api-Key": config.API_KEY },
						});
						expect(report.status).toBe(200);
						await report.body?.cancel();
					},
					binary ? "binary" : "source",
				);
			});
		});
	},
	30000,
);
