import { deepStrictEqual, ok } from "node:assert/strict";
import { z } from "zod";
import { interrupted } from "../../support/harness/reference";
import { type Matrix, parse, type Send } from "./matrix";
import { type Credential, creation, defaultHost, detail, list, makeLink, scopedHost } from "./model";
import { visit } from "./schemas";

export type MercureEvidence = { restricted: number; sameSlugDomains: number; deliveries: number };
const subscription = z.object({ token: z.string().min(1), mercureHubUrl: z.string() });

export async function mercure(
	m: Matrix,
	reference: Send,
	native: Send,
	roles: Credential[],
	endpoint: string,
	ca: string,
): Promise<MercureEvidence> {
	const scopedOwner = roles.find((entry) => entry.domain && entry.authorOnly);
	ok(scopedOwner, "Missing author-and-domain role");
	const slug = "mercure-same-slug";
	const fixtures = [makeLink(roles[0], defaultHost, slug), makeLink(scopedOwner, scopedHost, slug)];
	for (const target of fixtures) {
		await m.compare(`Mercure seed ${target.host}`, list, 200, {
			key: target.owner.key,
			method: "POST",
			data: creation(target),
		});
		await m.compare(
			`Mercure scoped lookup ${target.host}`,
			detail(target),
			target.owner === scopedOwner ? 200 : 404,
			{ key: scopedOwner.key },
		);
	}
	const scoped = roles.filter((actor) => actor.domain || actor.authorOnly || actor.noOrphanVisits);
	for (const actor of scoped) {
		const label = `${actor.name} Mercure`;
		const [expected, actual] = await m.both(label, "/mercure-info", { key: actor.key });
		m.status(`Shlink ${label}`, expected, 200);
		m.status(`ZipTwig ${label}`, actual, 403);
		parse(label, subscription, expected.body);
		ok(
			actual.body &&
				typeof actual.body === "object" &&
				!("token" in actual.body) &&
				!("jwt" in actual.body),
			`${label}: denial included a subscription credential`,
		);
		m.difference("scoped-mercure", 200, 403);
	}
	let deliveries = 0;
	for (const [name, send] of [
		["Shlink", reference],
		["ZipTwig", native],
	] as const) {
		const info = await send(`${name} administrator Mercure`, "/mercure-info");
		m.status(name, info, 200);
		const { token, mercureHubUrl } = parse(name, subscription, info.body);
		deepStrictEqual(mercureHubUrl, endpoint);
		const controller = new AbortController();
		const url = new URL(endpoint);
		url.searchParams.set("match", `https://shlink.io/new-visit/${slug}`);
		try {
			const response = await fetch(url, {
				tls: { ca, rejectUnauthorized: true },
				proxy: false,
				redirect: "error",
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.any([interrupted.signal, controller.signal, AbortSignal.timeout(4500)]),
			});
			ok(
				response.ok &&
					response.headers.get("content-type")?.startsWith("text/event-stream") &&
					response.body,
				`${name}: administrator could not subscribe to same-slug topic`,
			);
			const reader = response.body.getReader();
			try {
				for (const target of fixtures)
					m.status(
						`${name} same-slug visit`,
						await send("same-slug visit", `/${slug}`, { key: null, publicHost: target.host }),
						302,
					);
				const wanted = new Map(
					fixtures.map((target) => [target.longUrl, `http://${target.host}/${slug}`]),
				);
				const decoder = new TextDecoder();
				const event = z.object({ visit });
				let buffer = "";
				while (wanted.size > 0) {
					const chunk = await reader.read();
					ok(!chunk.done, `${name}: missing cross-domain topic deliveries`);
					buffer += decoder.decode(chunk.value, { stream: true });
					for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
						const line = buffer.slice(0, end);
						buffer = buffer.slice(end + 1);
						if (!line.startsWith("data:")) continue;
						const { visit: payload } = parse(name, event, JSON.parse(line.slice(5)));
						const expectedUrl =
							payload.redirectUrl === null ? undefined : wanted.get(payload.redirectUrl);
						if (expectedUrl) {
							deepStrictEqual(
								payload.visitedUrl,
								expectedUrl,
								`${name}: Mercure delivered the wrong domain`,
							);
							if (payload.redirectUrl !== null && wanted.delete(payload.redirectUrl)) deliveries++;
						}
					}
				}
			} finally {
				controller.abort();
				reader.releaseLock();
			}
		} finally {
			controller.abort();
		}
	}
	return { restricted: scoped.length, sameSlugDomains: 2, deliveries };
}
