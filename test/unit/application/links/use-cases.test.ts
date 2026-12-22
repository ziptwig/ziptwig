import { expect, it } from "bun:test";
import { type Creation, createLink, type LinkFields } from "../../../../src/application/links/create";
import { editLink } from "../../../../src/application/links/edit";
import { type RedirectLink, resolveRedirect } from "../../../../src/application/redirects/resolve";
import type { Link } from "../../../../src/domain/links/link";

const url = "https://dest.test/page";
const createdAt = "2025-01-19T13:00:00Z";
const domain = "short.test";
const existing: Link = {
	id: 42,
	code: "prefix/abc",
	domain,
	long_url: url,
	created_at: createdAt,
	tags: "[]",
	valid_since: null,
	valid_until: null,
	max_visits: null,
	title: "Existing",
	crawlable: 1,
	forward_query: 1,
	total: 0,
	bots: 0,
	rules: "[]",
	api_key_name: "writer",
};
const actor = { createdAt, keyName: "writer" };
const createInput: Creation = {
	fields: { long_url: url },
	custom: null,
	prefix: "prefix/",
	domain,
	length: 3,
	reuse: false,
};

function unexpectedPort(): never {
	throw new Error("This path must not use that port");
}

it("returns a reusable link without generating a code, fetching its title or attempting a write", async () => {
	const result = await createLink({ ...createInput, reuse: true }, actor, {
		findReusable: async (input) =>
			input.fields.long_url === url && input.domain === domain ? existing : null,
		insert: unexpectedPort,
		generate: unexpectedPort,
		resolveTitle: unexpectedPort,
	});
	expect(result).toEqual({ kind: "existing", link: existing });
});

it("retries a colliding generated code and persists a different code under the same prefix", async () => {
	const stored = new Set(["prefix/abc"]);
	const generated = ["abc", "xyz"];
	const result = await createLink(createInput, actor, {
		findReusable: unexpectedPort,
		generate: (length) => {
			const code = generated.shift();
			if (code?.length !== length) throw new Error("Unexpected code generation");
			return code;
		},
		insert: async ({ code, domain, keyName }) => {
			if (stored.has(code)) return null;
			stored.add(code);
			return { kind: "created", link: { ...existing, code, domain, api_key_name: keyName } };
		},
	});
	expect(result).toMatchObject({
		kind: "created",
		link: { code: "prefix/xyz", domain, api_key_name: "writer" },
	});
	expect([...stored]).toEqual(["prefix/abc", "prefix/xyz"]);
});

it("reports a custom-code collision without substituting a generated code", async () => {
	const result = await createLink({ ...createInput, custom: "abc" }, actor, {
		findReusable: unexpectedPort,
		generate: unexpectedPort,
		insert: async () => null,
	});
	expect(result).toEqual({ kind: "conflict", code: "prefix/abc" });
});

it("returns exhaustion when each generated code collides instead of retrying indefinitely", async () => {
	let attempts = 0;
	const result = await createLink(createInput, actor, {
		findReusable: unexpectedPort,
		generate: () => "abc",
		insert: async () => {
			if (++attempts > 8) throw new Error("Collision retries exceeded their budget");
			return null;
		},
	});
	expect(result).toEqual({ kind: "exhausted" });
	expect(attempts).toBe(8);
});

it("clears omitted limits only after a successful implicit title lookup", async () => {
	const longUrl = "https://dest.test/new";
	const before = {
		...existing,
		valid_since: createdAt,
		valid_until: "2030-01-01T00:00:00Z",
		max_visits: 5,
	};
	const update = async (changes: LinkFields) => ({ ...before, ...changes });
	const get = async () => before;
	const unavailable = await editLink(
		{ long_url: longUrl },
		{ get, update, resolveTitle: async () => null },
	);
	expect(unavailable).toMatchObject({
		long_url: longUrl,
		title: "Existing",
		valid_since: createdAt,
		valid_until: "2030-01-01T00:00:00Z",
		max_visits: 5,
	});
	const available = await editLink(
		{ long_url: longUrl, max_visits: 10 },
		{ get, update, resolveTitle: async (destination) => (destination === longUrl ? "New" : null) },
	);
	expect(available).toMatchObject({
		long_url: longUrl,
		title: "New",
		valid_since: null,
		valid_until: null,
		max_visits: 10,
	});
});

it("withholds the exact destination when visit reservation rejects it, without falling back to a prefix", async () => {
	const findLink = async () => existing;
	const destinationFor = (link: RedirectLink) => link.long_url;
	const baseline = { findLink, findExtraPathLink: unexpectedPort, destinationFor };
	const reserve = (remaining: number) => async (id: number, destination: string | null) =>
		id === 42 && destination === url && remaining > 0;
	expect(await resolveRedirect({ ...baseline, recordVisit: reserve(1) }, "prefix/abc", false)).toBe(url);
	expect(
		await resolveRedirect({ ...baseline, recordVisit: reserve(0) }, "prefix/abc", false),
	).toBeNull();
});

it("does not turn a missing pixel code into a visit against a shorter prefix", async () => {
	expect(
		await resolveRedirect(
			{
				findLink: async () => null,
				findExtraPathLink: unexpectedPort,
				destinationFor: unexpectedPort,
				recordVisit: unexpectedPort,
			},
			"prefix/abc",
			true,
		),
	).toBeNull();
});
