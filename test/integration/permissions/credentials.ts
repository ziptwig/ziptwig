import { deepStrictEqual, ok } from "node:assert/strict";
import { type Matrix, type Observation, parse } from "./matrix";
import { type Credential, list, orderedLinks, scopedHost } from "./model";
import { link, linkList } from "./schemas";

export async function credentials(
	m: Matrix,
	roles: Credential[],
	expired: Credential[],
	disabled: Credential,
) {
	const active = roles.find((actor) => actor.domain && actor.authorOnly && actor.noOrphanVisits);
	ok(active, "Missing fully scoped key");
	const invalid = crypto.randomUUID();
	function shorten(label: string, keys: (string | null)[]) {
		const params = new URLSearchParams({ longUrl: `https://dest.test/credential/${label}` });
		for (const key of keys) if (key !== null) params.append("apiKey", key);
		return `${list}/shorten?${params}`;
	}
	const expiredKey = expired.at(-1)?.key;
	ok(expiredKey, "Missing expired scoped key");
	const rejected = [
		...expired,
		disabled,
		{ name: "invalid", key: invalid },
		{ name: "missing", key: null },
	];
	for (const { name: label, key } of rejected) {
		await m.compare(
			`${label} header with valid query key`,
			`/tags?${new URLSearchParams({ apiKey: active.key })}`,
			401,
			{ key },
		);
		await m.compare(`${label} query with valid header`, shorten(label, [key]), 401, { key: active.key });
	}
	for (const [label, keys, upstream] of [
		["expired-then-valid", [expiredKey, active.key], 200],
		["valid-then-expired", [active.key, expiredKey], 401],
		["different-valid", [roles[0].key, active.key], 200],
		["repeated-valid", [active.key, active.key], 200],
	] as const) {
		const [expected, actual] = await m.both(label, shorten(label, [...keys]), { key: null });
		m.status(`Shlink ${label}`, expected, upstream);
		m.status(`ZipTwig ${label}`, actual, 401);
		if (upstream !== 401) m.difference("ambiguous-query-credential", upstream, 401);
		else deepStrictEqual(actual, expected, label);
		if (upstream === 200) {
			const created = parse(label, link, expected.body);
			deepStrictEqual(created.domain, scopedHost, "Reference uses the final query key");
			const response = await m.both(
				`${label} persisted state`,
				`${list}${orderedLinks}&searchTerm=credential%2F${label}`,
			);
			deepStrictEqual(parse(label, linkList, response[0].body).shortUrls.data, [created]);
			deepStrictEqual(parse(label, linkList, response[1].body).shortUrls.data, []);
			// Remove only the reference fixture's intentionally different write before the next parity case.
			const cleanup = await m.both(
				`${label} cleanup`,
				`${list}${new URL(created.shortUrl).pathname}?domain=${scopedHost}`,
				{ method: "DELETE" },
			);
			m.status(`Shlink ${label} cleanup`, cleanup[0], 204);
			m.status(`ZipTwig ${label} absent`, cleanup[1], 404);
		}
	}
	const label = "valid-query-ignores-expired-header";
	const [expected, actual] = await m.both(label, shorten(label, [active.key]), { key: expiredKey });
	for (const [backend, response] of [
		["Shlink", expected],
		["ZipTwig", actual],
	] as const) {
		m.status(`${backend} ${label}`, response, 200);
		deepStrictEqual(parse(label, link, response.body).domain, scopedHost);
	}
	// Generated identities are independent; look up the resulting link using the same scoped principal.
	const [savedReference, savedNative] = await m.both(
		label,
		`${list}${orderedLinks}&searchTerm=credential%2F${label}`,
		{ key: active.key },
	);
	for (const [created, saved] of [
		[expected, savedReference],
		[actual, savedNative],
	]) {
		m.status(label, saved, 200);
		deepStrictEqual(parse(label, linkList, saved.body).shortUrls.data, [
			parse(label, link, created.body),
		]);
	}
	const cleanup = (response: Observation) =>
		`${list}${new URL(parse(label, link, response.body).shortUrl).pathname}?domain=${scopedHost}`;
	// Clean up the independent generated identities without attempting a cross-instance delete.
	return [cleanup(expected), cleanup(actual)] as const;
}
