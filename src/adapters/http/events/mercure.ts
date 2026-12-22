import { SignJWT } from "jose";
import { restricted } from "../../../domain/identity/access";
import { addCalendarDay, formatCalendarDate } from "../../../domain/shared/dates";
import { enabledTopics } from "../../../domain/shared/deployment";
import type { Env } from "../../../runtime/settings";
import { type Context, json, problem } from "../shared/context";

function hub(url: string) {
	return `${url.replace(/\/+$/, "")}/.well-known/mercure`;
}

async function token(env: Env, action: "publish" | "subscribe", expiration: Date, endpoint: string) {
	if (!env.MERCURE_JWT_SECRET) throw new Error("Missing Mercure signing secret");
	const stable = env.MERCURE_VERSION === "stable";
	const claims = stable
		? {
				authorization_details: [
					{
						type: "https://mercure.rocks/authorization-detail",
						actions: [action],
						topics: [{ match: "*" }],
					},
				],
			}
		: { mercure: { [action]: ["*"] } };
	const jwt = new SignJWT(claims)
		.setProtectedHeader({ alg: "HS256", typ: stable ? "at+jwt" : "JWT" })
		.setIssuedAt()
		.setIssuer(env.MERCURE_JWT_ISSUER)
		.setExpirationTime(expiration);
	if (stable) jwt.setAudience(endpoint);
	return jwt.sign(new TextEncoder().encode(env.MERCURE_JWT_SECRET));
}

export async function mercureInfo({ env, scope }: Context) {
	if (!env.MERCURE_PUBLIC_HUB_URL)
		problem(
			501,
			"mercure-not-configured",
			"Mercure integration not configured",
			"This Shlink instance is not integrated with a mercure hub.",
		);
	// Hub topics span authors and domains. Never issue an all-topic token to a restricted key.
	if (restricted(scope) || scope.noOrphanVisits)
		problem(403, "forbidden", "Forbidden", "This API key cannot subscribe to all Mercure topics.");
	const expiration = addCalendarDay(new Date(), env.TIMEZONE);
	const endpoint = hub(env.MERCURE_PUBLIC_HUB_URL);
	// The 5.2.1 server emits "token" even though the published schema calls it "jwt".
	return json({
		mercureHubUrl: endpoint,
		token: await token(env, "subscribe", expiration, endpoint),
		jwtExpiration: formatCalendarDate(expiration, env.TIMEZONE),
		version: env.MERCURE_VERSION,
	});
}

async function send(env: Env, topics: string[], data: string) {
	const endpoint = hub(env.MERCURE_INTERNAL_HUB_URL || env.MERCURE_PUBLIC_HUB_URL);
	const jwt = await token(env, "publish", new Date(Date.now() + 600_000), endpoint);
	await Promise.all(
		topics.map(async (name) => {
			const response = await fetch(endpoint, {
				method: "POST",
				redirect: "error",
				signal: AbortSignal.timeout(5000),
				headers: { Authorization: `Bearer ${jwt}` },
				body: new URLSearchParams({ topic: `https://shlink.io/${name}`, private: "on", data }),
			});
			await response.body?.cancel();
			if (!response.ok) throw new Error("Mercure publication failed");
		}),
	);
}

export function publish(c: Context, topics: string[], payload: unknown) {
	const enabled = enabledTopics(c.env.REAL_TIME_UPDATES_TOPICS, topics);
	if (!enabled.length) return;
	const data = JSON.stringify(payload);
	if (c.env.MERCURE_PUBLIC_HUB_URL) {
		const task = send(c.env, enabled, data).catch(() => console.error("Mercure publication failed"));
		c.execution?.waitUntil(task);
	}
	if (!c.env.brokers?.length) return;
	for (const name of enabled) {
		const topic = `https://shlink.io/${name}`;
		for (const broker of c.env.brokers) {
			const task = broker(topic, data).catch(() => console.error("Broker publication failed"));
			c.execution?.waitUntil(task);
		}
	}
}
