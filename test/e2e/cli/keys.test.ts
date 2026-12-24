import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const admin = "a".repeat(32);
const existing = "b".repeat(32);

function installation(directory: string, environmentKeys = true) {
	const cwd = join(import.meta.dir, "../../..");
	const env = {
		...(environmentKeys
			? {
					API_KEY: admin,
					API_KEYS: JSON.stringify([{ name: "environment", key: existing, authorOnly: true }]),
				}
			: {}),
		DEFAULT_ORIGIN: "https://sho.rt",
		PORT: "0",
		SQLITE_PATH: join(directory, "keys.sqlite"),
	};
	const command = (args: string[]) => [process.execPath, "--no-env-file", "server.ts", ...args];
	return {
		start: () => Bun.spawn(command([]), { cwd, env, stdout: "pipe", stderr: "inherit" }),
		run(...args: string[]) {
			return Bun.spawnSync(command([...args, "--no-interaction"]), {
				cwd,
				env,
				stdout: "pipe",
				stderr: "pipe",
				timeout: 5_000,
			});
		},
		prompt(stdin: string, ...args: string[]) {
			return Bun.spawnSync(command(args), {
				cwd,
				env,
				stdin: Buffer.from(stdin),
				stdout: "pipe",
				stderr: "pipe",
				timeout: 5_000,
			});
		},
	};
}

async function listenerUrl(stdout: ReadableStream<Uint8Array>) {
	const reader = stdout.getReader();
	const startupTimeout = setTimeout(() => reader.cancel(), 4_000);
	try {
		const { done, value } = await reader.read();
		if (done) throw new Error("Server did not announce its listener within 4 seconds");
		return new TextDecoder().decode(value).trim().replace("ZipTwig listening at ", "");
	} finally {
		clearTimeout(startupTimeout);
		reader.releaseLock();
	}
}

function generatedKey(output: string) {
	const key = output.match(/Generated API key: "([^"]+)"/)?.[1];
	if (!key) throw new Error("The generation command did not disclose a new key");
	return key;
}

test("managed keys take effect on a running server without weakening environment roles", async () => {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-keys-"));
	const { start, run } = installation(directory);
	const server = start();
	try {
		const origin = await listenerUrl(server.stdout);
		const request = (key: string, slug = "", body?: unknown) =>
			fetch(new URL(`/rest/v3/short-urls${slug}`, origin), {
				headers: { "X-Api-Key": key, "Content-Type": "application/json" },
				method: body ? "POST" : "GET",
				body: body ? JSON.stringify(body) : undefined,
			});

		expect((await request("not-an-api-key")).status).toBe(401);
		const created = run("api-key:generate", "--name=managed", "--author-only");
		expect(created.exitCode).toBe(0);
		const key = generatedKey(created.stdout.toString());
		const listed = run("api-key:list");
		expect(listed.exitCode).toBe(0);
		expect(listed.stdout.toString()).not.toContain(key);
		expect(run("api-key:generate", "--name=environment").exitCode).toBe(1);
		expect(
			(await request(existing, "", { longUrl: "https://example.test/env", customSlug: "env" })).status,
		).toBe(200);
		expect(
			(await request(key, "", { longUrl: "https://example.test/owned", customSlug: "owned" })).status,
		).toBe(200);
		expect((await request(existing, "/owned")).status).toBe(404);
		expect((await request(key, "/env")).status).toBe(404);
		expect(run("api-key:rename", "managed", "").exitCode).toBe(0);
		expect((await request(key, "/owned")).status).toBe(200);
		expect(run("api-key:rename", "", "renamed").exitCode).toBe(0);
		expect((await request(key, "/owned")).status).toBe(200);
		expect(await (await request(admin, "?apiKeyName=renamed")).json()).toMatchObject({
			shortUrls: { data: [{ shortCode: "owned" }] },
		});
		const reused = run("api-key:generate", "--name=managed", "--author-only");
		expect(reused.exitCode).toBe(0);
		const reusedKey = generatedKey(reused.stdout.toString());
		expect((await request(reusedKey, "/owned")).status).toBe(404);
		expect(run("api-key:disable", "renamed").exitCode).toBe(0);
		expect((await request(key, "/owned")).status).toBe(401);
		expect((await request(existing, "/env")).status).toBe(200);
		expect(run("api-key:delete", "renamed").exitCode).toBe(0);
		expect((await request(admin, "/owned")).status).toBe(200);
		const regenerated = run("api-key:generate", "--name=renamed", "--author-only");
		expect(regenerated.exitCode).toBe(0);
		expect((await request(generatedKey(regenerated.stdout.toString()), "/owned")).status).toBe(404);
	} finally {
		server.kill();
		await server.exited;
		rmSync(directory, { recursive: true, force: true });
	}
});

test("key prompts distinguish invalid choices, refusals and confirmations", () => {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-keys-"));
	try {
		const { run, prompt } = installation(directory);
		expect(run("api-key:generate", "--name=alpha").exitCode).toBe(0);
		expect(run("api-key:generate", "--name=beta").exitCode).toBe(0);
		const disable = prompt("01\n1\n", "api-key:disable");
		expect(disable.exitCode).toBe(0);
		expect(disable.stdout.toString()).toContain('Value "01" is invalid');
		expect(run("api-key:list", "-e").stdout.toString()).not.toContain("beta");

		const refused = prompt("no\n", "api-key:delete", "alpha");
		expect(refused.exitCode).toBe(2);
		expect(refused.stdout.toString()).toEndWith(" > \n");
		expect(run("api-key:list", "-e").stdout.toString()).toContain("alpha");
		expect(prompt("Yup\n", "api-key:delete", "alpha").exitCode).toBe(0);
		expect(run("api-key:list").stdout.toString()).not.toContain("alpha");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("the initial key survives a fresh server process without an environment key and cannot be replaced", async () => {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-keys-"));
	try {
		const { start, run } = installation(directory, false);
		const key = `initial-${"0".repeat(32)}`;
		expect(run("api-key:initial", key).exitCode).toBe(0);
		const replacement = `replacement-${"0".repeat(32)}`;
		expect(run("api-key:initial", replacement, "-v").stdout.toString()).toContain(
			"Initial API key creation skipped.",
		);
		const listed = run("api-key:list");
		expect(listed.exitCode).toBe(0);
		expect(listed.stdout.toString()).toContain("Initial API key");
		expect(listed.stdout.toString()).not.toContain(key);
		const server = start();
		try {
			const url = new URL("/rest/v3/short-urls", await listenerUrl(server.stdout));
			for (const [credential, status] of [
				[key, 200],
				[replacement, 401],
				["", 401],
			] as const) {
				expect((await fetch(url, { headers: { "X-Api-Key": credential } })).status).toBe(status);
			}
		} finally {
			server.kill();
			await server.exited;
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("key roles retain the supplied authority and share a domain identity", async () => {
	const directory = mkdtempSync(join(tmpdir(), "ziptwig-cli-keys-"));
	try {
		const { run, start } = installation(directory);
		let blankKey = "";
		for (const [name, domain, id] of [
			["combined", "Other.Test:8443", 1],
			["empty", "", 2],
			["reused", "Other.Test:8443", 1],
		] as const) {
			const expires = name === "combined" ? ["--expiration-date=2020-01-01"] : [];
			const result = run(
				"api-key:generate",
				`--name=${name}`,
				`--domain-only=${domain}`,
				"-a",
				"-o",
				...expires,
			);
			expect(result.exitCode).toBe(0);
			expect(result.stdout.toString()).toContain(`'domain_id' => ${id}`);
			expect(result.stdout.toString()).toContain(`'authority' => ${domain}`);
			if (domain === "") blankKey = generatedKey(result.stdout.toString());
		}
		const denied = run("api-key:generate", "--domain-only=sho.rt");
		expect(denied.exitCode).toBe(1);
		expect(denied.stderr.toString()).toContain("default domain");
		expect(run("api-key:list").stdout.toString()).toMatch(
			/\| combined +\| --- +\| 2020-01-01T00:00:00\+00:00/,
		);
		expect(run("api-key:list", "-e").stdout.toString()).toContain("combined");
		expect(run("api-key:disable", "combined").exitCode).toBe(0);
		expect(run("api-key:list", "-e").stdout.toString()).not.toContain("combined");

		const server = start();
		try {
			const origin = await listenerUrl(server.stdout);
			const result = await fetch(new URL("/rest/v3/short-urls", origin), {
				method: "POST",
				headers: { "X-Api-Key": blankKey, "Content-Type": "application/json" },
				body: JSON.stringify({ longUrl: "https://example.test/blank-role", customSlug: "blank-role" }),
			});
			expect(result.status).toBe(400);
			const lookup = await fetch(new URL("/rest/v3/short-urls/blank-role", origin), {
				headers: { "X-Api-Key": admin },
			});
			expect(lookup.status).toBe(404);
		} finally {
			server.kill();
			await server.exited;
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
