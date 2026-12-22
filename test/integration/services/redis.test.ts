import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { redisConnection } from "../../../src/infrastructure/bun/redis-connection";
import { withServer } from "../../support/harness/fixtures";

const live = it.skipIf(Bun.env.ZIPTWIG_REDIS_INTEGRATION !== "1");
const image = "redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe";
const password = "fixture@+/,:";
const apiKey = crypto.randomUUID();
const topic = "https://shlink.io/new-short-url";

function uri(port: number, user = "", secret = password) {
	return `tcp://${encodeURIComponent(user)}:${encodeURIComponent(secret)}@127.0.0.1:${port}`;
}

async function until(activity: string, ready: () => Promise<boolean>) {
	const deadline = Date.now() + 9000;
	// External Redis state transitions have no test clock; wait on their observed state.
	while (Date.now() < deadline) {
		if (await ready()) return;
		await Bun.sleep(50);
	}
	throw new Error(`Timed out waiting for ${activity}`);
}

async function withRedis(
	count: number,
	fn: (fixture: {
		ports: number[];
		start: (port: number, ...args: string[]) => Promise<string>;
		cli: (port: number, ...args: string[]) => Promise<string>;
		exec: (...args: string[]) => Promise<string>;
	}) => Promise<void>,
) {
	// This helper checks Docker on import. Do not require Docker in a skipped suite.
	const { localDocker } = await import("../../support/harness/reference");
	// Use matching host and container ports: the slot map and Sentinel replies
	// must give the real client reachable addresses, not fixture-specific rewrites.
	const sockets = Array.from({ length: count }, () =>
		Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }),
	);
	const ports = sockets.map((socket) => socket.port);
	for (const socket of sockets) socket.stop();
	const container = await localDocker(
		"run",
		"--rm",
		"--pull=never",
		"-d",
		"--init",
		"--tmpfs",
		"/fixture",
		...ports.flatMap((port) => ["-p", `127.0.0.1:${port}:${port}`]),
		"--entrypoint",
		"tail",
		image,
		"-f",
		"/dev/null",
	);
	const exec = (...args: string[]) => localDocker("exec", container, ...args);
	try {
		await fn({
			ports,
			exec,
			start: (port, ...args) =>
				exec(
					"redis-server",
					"--bind",
					"0.0.0.0",
					"--port",
					String(port),
					"--dir",
					"/fixture",
					"--save",
					"",
					"--daemonize",
					"yes",
					"--requirepass",
					password,
					...args,
				),
			cli: (port, ...args) =>
				exec(
					"env",
					`REDISCLI_AUTH=${password}`,
					"redis-cli",
					"--raw",
					"-e",
					"-p",
					String(port),
					...args,
				),
		});
	} finally {
		await localDocker("rm", "-f", container);
	}
}

async function withPublisher(env: Record<string, string>, fn: (base: URL) => Promise<void>) {
	const dir = await mkdtemp(join(process.cwd(), ".redis-test-"));
	try {
		await withServer(
			dir,
			{
				API_KEY: apiKey,
				DEFAULT_ORIGIN: "https://go.test",
				PORT: "0",
				REDIS_PUB_SUB_ENABLED: "true",
				CACHE_NAMESPACE: "not-a-channel-prefix",
				...env,
			},
			fn,
			Bun.env.ZIPTWIG_REDIS_RUNTIME === "binary" ? "binary" : "source",
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function create(base: URL, slug: string) {
	const reply = await fetch(new URL("/rest/v3/short-urls", base), {
		method: "POST",
		headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
		body: JSON.stringify({ customSlug: slug, longUrl: "https://example.test/", title: "Café" }),
		signal: AbortSignal.timeout(2000),
	});
	expect(reply.status).toBe(200);
	const shortUrl: unknown = await reply.json();
	expect(shortUrl).toMatchObject({ shortCode: slug, title: "Café" });
	return shortUrl;
}

async function expectNotification(base: URL, slug: string, ports: number[]) {
	const clients = ports.map(
		(port) => new Bun.RedisClient(uri(port).replace(/^tcp:/, "redis:"), { autoReconnect: false }),
	);
	const notifications = clients.map(() => Promise.withResolvers<{ message: string; channel: string }>());
	try {
		await Promise.all(
			clients.map((client, index) =>
				client.subscribe(topic, (message, channel) => {
					notifications[index].resolve({ message, channel });
				}),
			),
		);
		const signal = AbortSignal.timeout(3000);
		signal.addEventListener("abort", () => {
			for (const notification of notifications)
				notification.reject(new Error("No Redis publication received"));
		});
		const [shortUrl, ...updates] = await Promise.all([
			create(base, slug),
			...notifications.map(({ promise }) => promise),
		]);
		const message = JSON.stringify({ shortUrl });
		for (const update of updates) expect(update).toEqual({ channel: topic, message });
	} finally {
		for (const client of clients) client.close();
	}
}

live(
	"publishes directly with URI authentication and still creates links when Redis is down",
	async () => {
		await withRedis(1, async ({ ports: [port], start, cli }) => {
			await start(port);
			const env = { REDIS_SERVERS: ` ${uri(port)}?database=3 ` };
			const client = redisConnection(env);
			if (!client) throw new Error("Missing standalone Redis connection");
			try {
				await client.connect();
				await client.set("standalone-fixture", "db-three");
				expect(await cli(port, "-n", "3", "GET", "standalone-fixture")).toBe("db-three");
				expect(await cli(port, "GET", "standalone-fixture")).toBe("");
			} finally {
				client.disconnect();
			}
			await withPublisher(env, async (base) => {
				await expectNotification(base, "direct", [port]);
				await cli(port, "SHUTDOWN", "NOSAVE");
				await create(base, "during-outage");
				const saved = await fetch(new URL("/rest/v3/short-urls/during-outage", base), {
					headers: { "X-Api-Key": apiKey },
					signal: AbortSignal.timeout(2000),
				});
				expect(saved.status).toBe(200);
			});
		});
	},
	15_000,
);

live(
	"discovers an unlisted Cluster node and sends the same event across nodes",
	async () => {
		await withRedis(3, async ({ ports, start, cli }) => {
			await Promise.all(
				ports.map((port, index) =>
					start(
						port,
						"--cluster-enabled",
						"yes",
						"--cluster-config-file",
						`cluster-${port}.conf`,
						"--cluster-port",
						String(10000 + index),
						"--cluster-announce-ip",
						"127.0.0.1",
					),
				),
			);
			await cli(
				ports[0],
				"--cluster",
				"create",
				...ports.map((port) => `127.0.0.1:${port}`),
				"--cluster-yes",
			);
			await until("Cluster slots", async () =>
				(await cli(ports[2], "CLUSTER", "INFO")).includes("cluster_state:ok"),
			);
			const env = { REDIS_SERVERS: ` ${uri(ports[0])}, ${uri(ports[1])} ` };
			const client = redisConnection(env);
			if (!client) throw new Error("Missing Redis Cluster connection");
			try {
				await client.connect();
				// Slot 12182 belongs to the third, unlisted node.
				await client.set("foo", "through-discovery");
				expect(await cli(ports[2], "GET", "foo")).toBe("through-discovery");
			} finally {
				client.disconnect();
			}
			await withPublisher(env, (base) => expectNotification(base, "cluster", [ports[0], ports[2]]));
		});
	},
	20_000,
);

live(
	"authenticates to Sentinel and data nodes separately and follows a promotion",
	async () => {
		await withRedis(3, async ({ ports: [primary, replica, sentinel], start, cli, exec }) => {
			await start(primary, "--repl-diskless-sync-delay", "0");
			await start(replica, "--replicaof", "127.0.0.1", String(primary), "--masterauth", password);
			const dataPassword = "data@redis+";
			const sentinelPassword = "discovery@sentinel+";
			await Promise.all(
				[primary, replica].map((port) =>
					cli(
						port,
						"ACL",
						"SETUSER",
						"fixture-data",
						"on",
						`>${dataPassword}`,
						"+@all",
						"allkeys",
						"allchannels",
					),
				),
			);
			const config = [
				"bind 0.0.0.0",
				`port ${sentinel}`,
				"dir /fixture",
				"daemonize yes",
				`requirepass ${password}`,
				`user fixture-sentinel on >${sentinelPassword} +@all allkeys allchannels`,
				`sentinel monitor primary 127.0.0.1 ${primary} 1`,
				`sentinel auth-pass primary ${password}`,
				"sentinel down-after-milliseconds primary 500",
				"sentinel failover-timeout primary 5000",
			].join("\n");
			await exec(
				"sh",
				"-ec",
				'printf "%s\\n" "$1" > /fixture/sentinel.conf; redis-server /fixture/sentinel.conf --sentinel',
				"redis-fixture",
				config,
			);
			await until("replica discovery", async () =>
				(await cli(sentinel, "SENTINEL", "REPLICAS", "primary")).includes("master-link-status\nok"),
			);
			await withPublisher(
				{
					REDIS_SERVERS: uri(sentinel, "fixture-sentinel", sentinelPassword),
					REDIS_SENTINEL_SERVICE: "primary",
					REDIS_SERVERS_USER: "fixture-data",
					REDIS_SERVERS_PASSWORD: dataPassword,
				},
				async (base) => {
					await expectNotification(base, "before-promotion", [primary]);
					await cli(sentinel, "SENTINEL", "FAILOVER", "primary");
					// Wait for the existing publisher to reconnect; the old primary is still running.
					await until(
						"publisher on promoted replica",
						async () =>
							(await cli(replica, "CLIENT", "LIST")).includes("user=fixture-data") &&
							(await cli(sentinel, "SENTINEL", "GET-MASTER-ADDR-BY-NAME", "primary")) ===
								`127.0.0.1\n${replica}`,
					);
					await expectNotification(base, "after-promotion", [replica]);
				},
			);
		});
	},
	25_000,
);
