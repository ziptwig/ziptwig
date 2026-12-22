import type { Cluster, Redis } from "ioredis";
import { redisConnection } from "./redis-connection";

const ttlMs = 30_000;
const renewEveryMs = 2_500;
const waitMs = 180_000;
const redisTimeoutMs = 4_000;
// One key per script also works when the connection routes commands to a Cluster slot.
const renewOwned = `if redis.call('GET', KEYS[1]) == ARGV[1] then
	return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0`;
const releaseOwned = `if redis.call('GET', KEYS[1]) == ARGV[1] then
	return redis.call('DEL', KEYS[1])
end
return 0`;

type Operation = "db:schema" | "geolocation-db-update" | "visit:locate";
type Client = Redis | Cluster;

export interface MaintenanceLease {
	readonly signal: AbortSignal;
	checkpoint(): Promise<void> | undefined;
	verify(): Promise<void>;
}

async function redisRequest<T>(request: Promise<T>, message: string): Promise<T> {
	const { promise, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(reject, redisTimeoutMs);
	try {
		return await Promise.race([request, promise]);
	} catch {
		// Driver failures may carry Redis URLs, credentials or command arguments.
		throw new Error(message);
	} finally {
		clearTimeout(timer);
	}
}

async function runWithLease<T>(
	client: Client,
	key: string,
	token: string,
	operation: Operation,
	validUntil: number,
	work: (lease: MaintenanceLease) => Promise<T>,
) {
	const owner = new AbortController();
	const lostMessage = `Lost Redis maintenance lock "${operation}".`;
	let renewAt = validUntil - ttlMs + renewEveryMs;
	let pending: Promise<void> | undefined;

	function check() {
		const now = performance.now();
		if (!owner.signal.aborted && now >= validUntil) owner.abort(new Error(lostMessage));
		owner.signal.throwIfAborted();
		return now;
	}

	function renew() {
		pending ??= (async () => {
			try {
				const started = check();
				const updated = await redisRequest(client.eval(renewOwned, 1, key, token, ttlMs), lostMessage);
				check();
				if (updated !== 1) throw new Error(lostMessage);
				validUntil = started + ttlMs;
				renewAt = started + renewEveryMs;
			} catch {
				owner.abort(new Error(lostMessage));
			}
		})().finally(() => {
			pending = undefined;
		});
		return pending;
	}

	async function verify() {
		await renew();
		check();
	}

	const lease: MaintenanceLease = {
		signal: owner.signal,
		checkpoint() {
			// A SQLite backfill can stay in microtasks and delay the heartbeat timer.
			if (check() >= renewAt) return verify();
		},
		verify,
	};
	const heartbeat = setInterval(() => void renew(), renewEveryMs);
	let succeeded = false;
	try {
		check();
		const result = await work(lease);
		check();
		succeeded = true;
		return result;
	} finally {
		clearInterval(heartbeat);
		await pending;
		try {
			const released = await redisRequest(
				client.eval(releaseOwned, 1, key, token),
				`Could not release Redis maintenance lock "${operation}". The lease will expire.`,
			);
			if (released !== 1) owner.abort(new Error(lostMessage));
		} catch (error) {
			owner.abort(error);
		}
		// A release failure must not mask an error raised by the operation itself.
		if (succeeded) owner.signal.throwIfAborted();
	}
}

/** Guard a maintenance operation. Without an onBusy handler, wait for the lease. */
export async function withMaintenanceLock<T>(
	env: Record<string, string | undefined>,
	operation: Operation,
	work: (lease?: MaintenanceLease) => Promise<T>,
	onBusy?: () => T,
): Promise<T> {
	const client = redisConnection(env);
	if (!client) return work();

	try {
		await redisRequest(client.connect(), "Could not connect to Redis for maintenance locks.");
		const key = `ziptwig:lock:${env.CACHE_NAMESPACE?.trim() || "Shlink"}:${operation}`;
		const token = crypto.randomUUID();
		const waitUntil = performance.now() + waitMs;
		for (;;) {
			const started = performance.now();
			const acquired = await redisRequest(
				client.set(key, token, "PX", ttlMs, "NX"),
				`Could not acquire Redis maintenance lock "${operation}".`,
			);
			if (acquired === "OK")
				return await runWithLease(client, key, token, operation, started + ttlMs, work);
			if (onBusy) return onBusy();
			const remaining = waitUntil - performance.now();
			if (remaining <= 0)
				throw new Error(`Timed out waiting for Redis maintenance lock "${operation}".`);
			await Bun.sleep(Math.min(remaining, 100 + Math.random() * 100));
		}
	} finally {
		client.disconnect();
	}
}
