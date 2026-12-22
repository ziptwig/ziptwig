import { expect, it } from "bun:test";

it.each([
	["Serverless durability: Vercel", { VERCEL: "1" }, "DATABASE_URL"],
	["Serverless durability: Lambda", { AWS_LAMBDA_FUNCTION_NAME: "links" }, "DATABASE_URL"],
	["Safe credentials", { API_KEY: `${"x".repeat(32)} ` }, "API_KEY"],
	["Reject ambiguous mounts", { BASE_PATH: "/team/../other" }, "BASE_PATH"],
] as const)("%s", async (_name, extra, reason) => {
	const proc = Bun.spawn([process.execPath, "--no-env-file", "server.ts"], {
		env: {
			API_KEY: "x".repeat(32),
			PORT: "0",
			SQLITE_PATH: ":memory:",
			DEFAULT_ORIGIN: "https://go.test",
			...extra,
		},
		stdout: "pipe",
		stderr: "pipe",
		timeout: 2000,
	});
	try {
		expect(await proc.exited).toBe(1);
		expect(await proc.stderr.text()).toContain(reason);
	} finally {
		if (proc.exitCode === null) proc.kill();
		await proc.exited;
	}
});

it.each([
	["migrate:pg", ""],
	["migrate:mysql", ""],
	["migrate:mysql", "postgres://127.0.0.1/other"],
	["migrate:pg", "mysql://127.0.0.1/other"],
])("refuses %s with missing or incompatible DATABASE_URL (%s)", async (command, url) => {
	const task = Bun.spawn([process.execPath, "--no-env-file", "server.ts", command], {
		env: { SQLITE_PATH: ":memory:", DATABASE_URL: url },
		stdout: "pipe",
		stderr: "pipe",
		timeout: 2000,
	});
	expect(await task.exited).toBe(1);
	expect(await task.stderr.text()).toContain("DATABASE_URL");
});

it.each([false, true])(
	"uses the peer address unless a trusted proxy is configured (%s)",
	async (proxy) => {
		const key = "x".repeat(32);
		const proc = Bun.spawn([process.execPath, "--no-env-file", "server.ts"], {
			env: {
				API_KEY: key,
				PORT: "0",
				SQLITE_PATH: ":memory:",
				...(proxy ? { TRUST_CF_CONNECTING_IP: "true" } : {}),
			},
			stdout: "pipe",
			stderr: "inherit",
			timeout: 4000,
		});
		try {
			const { value } = await proc.stdout.getReader().read();
			const base = new URL(new TextDecoder().decode(value).trim().replace("ZipTwig listening at ", ""));
			const write = (path: string, method: string, body: unknown) =>
				fetch(new URL(`/rest/v3/short-urls${path}`, base), {
					method,
					headers: { "X-Api-Key": key, "Content-Type": "application/json" },
					body: JSON.stringify(body),
				});
			const created = await write("", "POST", {
				customSlug: "peer",
				longUrl: "https://dest.test/unknown",
			});
			expect(created.status).toBe(200);
			const saved = await write("/peer/redirect-rules", "PATCH", {
				redirectRules: ["127.0.0.1", "203.0.113.7"].map((ip) => ({
					longUrl: `https://dest.test/${ip}`,
					conditions: [{ type: "ip-address", matchValue: ip }],
				})),
			});
			expect(saved.status).toBe(200);
			const result = await fetch(new URL("/peer", base), {
				headers: { "CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": "192.0.2.1" },
				redirect: "manual",
			});
			expect(result.headers.get("Location")).toBe(
				`https://dest.test/${proxy ? "203.0.113.7" : "127.0.0.1"}`,
			);
		} finally {
			proc.kill();
			await proc.exited;
		}
	},
);
