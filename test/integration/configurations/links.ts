import { equal } from "node:assert/strict";
import { z } from "zod";
import type { ConfigurationClient, RequestOptions } from "../../integration/configurations/client";
import { destination, duringRun, links, rest, scopedDomain } from "./scenario";

const date = z.iso.datetime({ offset: true });
const shortUrl = z.looseObject({
	shortCode: z.string(),
	dateCreated: date,
	longUrl: z.string(),
	forwardQuery: z.boolean(),
	title: z.string().nullable(),
});

export async function collectLinks(
	{ api, denied, observations, started }: ConfigurationClient,
	author: string,
	team: string,
) {
	const invalid = crypto.randomUUID();
	async function link(path: string, code: string, forwardQuery: boolean, options?: RequestOptions) {
		const { dateCreated, ...saved } = await api(path, 200, shortUrl, options);
		duringRun(dateCreated, started);
		equal(saved.shortCode, code);
		equal(saved.longUrl, destination);
		equal(saved.forwardQuery, forwardQuery);
		equal(saved.title, null, "automatic title provider disabled");
		observations.push(saved);
	}

	await link(links, "forward", true, {
		method: "POST",
		data: { customSlug: "forward", longUrl: destination, forwardQuery: true },
	});
	const sealed = `${links}/sealed?domain=${scopedDomain}`;
	await link(links, "sealed", false, {
		key: team,
		method: "POST",
		data: { customSlug: "sealed", domain: scopedDomain, longUrl: destination, forwardQuery: false },
	});
	await link(links, "own-link", true, {
		key: author,
		method: "POST",
		data: { customSlug: "own-link", longUrl: destination },
	});
	await link(sealed, "sealed", false);
	await link(sealed, "sealed", false, { key: team });
	await link(`${links}/own-link`, "own-link", true, { key: author });
	for (const key of [author, team])
		await denied(`${links}/forward`, 404, "short-url-not-found", { key });
	for (const key of [null, invalid])
		await denied(links, 401, key === null ? "missing-authentication" : "invalid-api-key", {
			key,
			method: "POST",
			data: { customSlug: "rejected", longUrl: destination },
		});
	await denied(`${links}/rejected`, 404, "short-url-not-found");
	await denied(`${rest}/mercure-info`, 501, "mercure-not-configured");
}
