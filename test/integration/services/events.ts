import { z } from "zod";
import { interrupted } from "../../support/harness/reference";

export const slug = "services-event";
const topics = ["new-short-url", "new-visit", `new-visit/${slug}`, "new-orphan-visit"] as const;
const timestamp = z.iso.datetime({ offset: true });
const dataSchema = z.strictObject({
	shortUrl: z
		.looseObject({
			shortCode: z.string(),
			dateCreated: timestamp,
			longUrl: z.string(),
			title: z.string().nullable(),
		})
		.optional(),
	visit: z
		.looseObject({
			date: timestamp,
			visitedUrl: z.string(),
			redirectUrl: z.string().nullable(),
		})
		.optional(),
});

async function nextEvent(response: Response, topic: string) {
	const reader = response.body?.getReader();
	if (!reader) throw new Error(`Missing Mercure stream for ${topic}`);
	const decoder = new TextDecoder();
	let pending = "";
	let data: string[] = [];
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) throw new Error(`Mercure stream ended before ${topic}`);
			pending += decoder.decode(chunk.value, { stream: true });
			for (let end = pending.indexOf("\n"); end >= 0; end = pending.indexOf("\n")) {
				const line = pending.slice(0, end).replace(/\r$/, "");
				pending = pending.slice(end + 1);
				if (line.startsWith("data:")) {
					data.push(line.slice(5).replace(/^ /, ""));
				} else if (line === "" && data.length) {
					let event: unknown;
					try {
						event = JSON.parse(data.join("\n"));
					} catch {
						throw new Error(`Invalid Mercure event JSON for ${topic}`);
					}
					data = [];
					const matched = dataSchema.safeParse(event);
					if (
						!matched.success ||
						(topic !== "new-short-url") !== Boolean(matched.data.visit) ||
						(topic !== "new-orphan-visit") !== Boolean(matched.data.shortUrl)
					)
						throw new Error(`Invalid Mercure event for ${topic}`);
					// Earlier title-fixture writes may still be queued on the reference task worker.
					if (topic === "new-orphan-visit" || matched.data.shortUrl?.shortCode === slug)
						return matched.data;
				}
			}
		}
	} finally {
		void reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}

export async function collectEvents(
	endpoint: string,
	token: string,
	ca: string,
	version: "stable" | "legacy",
	create: () => Promise<void>,
	visit: () => Promise<void>,
	restricted = false,
) {
	const stop = new AbortController();
	const options = {
		tls: { ca, rejectUnauthorized: true },
		headers: { Authorization: `Bearer ${token}` },
		proxy: false,
		redirect: "error",
		signal: AbortSignal.any([interrupted.signal, stop.signal, AbortSignal.timeout(6000)]),
	} as const;
	try {
		const streams = await Promise.all(
			topics.map(async (topic) => {
				const target = new URL(endpoint);
				target.searchParams.set(version === "stable" ? "match" : "topic", `https://shlink.io/${topic}`);
				const response = await fetch(target, options);
				if (
					response.status !== 200 ||
					!response.headers.get("content-type")?.startsWith("text/event-stream")
				)
					throw new Error(`Mercure did not subscribe to ${topic} (HTTP ${response.status})`);
				return response;
			}),
		);
		const [creation, ...visits] = streams;
		await create();
		// The asynchronously published creation should precede any mutation of its visit count.
		const created = await nextEvent(creation, topics[0]);
		await visit();
		if (!restricted) {
			const observed = await Promise.all(
				visits.map((response, i) => nextEvent(response, topics[i + 1])),
			);
			return [created, ...observed];
		}
		// Watch the disabled general topic until both enabled events have arrived.
		// A paused or broken publisher cannot satisfy this check by emitting nothing.
		const unexpected = nextEvent(visits[0], topics[1]).then(() => {
			throw new Error("Disabled NEW_VISIT event received");
		});
		const enabled = Promise.all([nextEvent(visits[1], topics[2]), nextEvent(visits[2], topics[3])]);
		return [created, ...(await Promise.race([unexpected, enabled]))];
	} finally {
		stop.abort();
	}
}

export async function checkSubscribeOnly(
	endpoint: string,
	token: string,
	ca: string,
	expected: 401 | 403,
) {
	const response = await fetch(endpoint, {
		method: "POST",
		tls: { ca, rejectUnauthorized: true },
		proxy: false,
		redirect: "error",
		headers: { Authorization: `Bearer ${token}` },
		body: new URLSearchParams({ topic: "https://shlink.io/services-negative-control", data: "{}" }),
		signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(3000)]),
	});
	await response.body?.cancel();
	if (response.status !== expected)
		throw new Error(`Subscriber publication: expected HTTP ${expected}, received ${response.status}`);
}
