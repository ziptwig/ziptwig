import assert from "node:assert/strict";
import type { Request as BrowserRequest, Page } from "playwright-core";
import { z } from "zod";
import { hubPath } from "../../integration/services/fixture";

export const slug = "web-client-test";
export const timeout = 8_000;

const originalTitle = "ZipTwig browser fixture";
const editedTitle = "ZipTwig browser fixture, edited";
const originalTag = "browser-original";
const renamedTag = "browser-renamed";
const ownerSlug = "web-client-owned";
const ownerTitle = "Restricted browser fixture";
const ownerTag = "browser-owned";

export const destinations: Record<string, string> = {
	"/test-destination": "Original destination",
	"/test-destination-edited": "Edited destination",
	"/test-destination-rule": "Rule destination",
	"/test-destination-domain": "Domain destination",
};

const shortUrlData = z.object({
	shortCode: z.string(),
	shortUrl: z.string(),
	longUrl: z.string(),
	title: z.string(),
	tags: z.array(z.string()),
	visitsSummary: z.object({ total: z.number() }),
});
const rulesData = z.object({
	redirectRules: z.array(
		z.object({
			longUrl: z.string(),
			conditions: z.array(z.object({ type: z.string(), matchKey: z.string(), matchValue: z.string() })),
		}),
	),
});
const tagsData = z.object({ tags: z.object({ data: z.array(z.string()) }) });
const domainsData = z.object({
	domains: z.object({
		data: z.array(
			z.object({ domain: z.string(), redirects: z.object({ baseUrlRedirect: z.string().nullable() }) }),
		),
	}),
});
const visitsData = z.object({
	visits: z.object({ data: z.array(z.object({ visitedUrl: z.string(), redirectUrl: z.string() })) }),
});

type Rest = (path: string, method?: string, body?: object) => Promise<Response>;

export function rest(api: URL, apiKey: string): Rest {
	return (path: string, method = "GET", body?: object) =>
		fetch(new URL(`/rest/v3${path}`, api), {
			method,
			headers: { "X-Api-Key": apiKey, ...(body && { "Content-Type": "application/json" }) },
			body: body && JSON.stringify(body),
			redirect: "error",
			proxy: false,
			signal: AbortSignal.timeout(timeout),
		});
}

export function linkPath(short: URL, suffix = "") {
	return `/short-urls${short.pathname}${suffix}?${new URLSearchParams({ domain: short.host })}`;
}

async function json(response: Promise<Response>) {
	const received = await response;
	assert.equal(received.status, 200, new URL(received.url).pathname);
	return received.json();
}

async function verifyLink(
	send: Rest,
	short: URL,
	long: URL,
	title: string,
	tags: string[],
	visits: number,
) {
	assert.deepEqual(shortUrlData.parse(await json(send(linkPath(short)))), {
		shortCode: short.pathname.slice(1),
		shortUrl: short.href,
		longUrl: long.href,
		title,
		tags,
		visitsSummary: { total: visits },
	});
}

function linkRow(page: Page, title: string) {
	return page.getByRole("row").filter({ has: page.getByRole("link", { name: title, exact: true }) });
}

async function openLinkAction(page: Page, title: string, action: string) {
	await linkRow(page, title).getByRole("button", { name: "Options", exact: true }).click();
	await page.getByRole("menuitem", { name: action, exact: true }).click();
}

function dialog(page: Page, title: string) {
	return page
		.getByRole("dialog")
		.filter({ has: page.getByRole("heading", { name: title, exact: true }) });
}

function tagRow(page: Page, tag: string) {
	return page.getByRole("row").filter({ has: page.getByRole("cell", { name: tag, exact: true }) });
}

async function openTagAction(page: Page, tag: string, action: string) {
	await tagRow(page, tag).getByRole("button", { name: "Options", exact: true }).click();
	await page.getByRole("menuitem", { name: action, exact: true }).click();
	return dialog(page, action === "Edit" ? "Edit tag" : action);
}

export async function connect(page: Page, web: URL, api: URL, apiKey: string, name: string) {
	await page.goto(web.href);
	await page.getByRole("link", { name: "Add a server", exact: true }).click();
	await page.getByLabel("Name*", { exact: true }).fill(name);
	await page.getByLabel("URL*", { exact: true }).fill(api.origin);
	await page.getByLabel("API key*", { exact: true }).fill(apiKey);
	await page.getByRole("button", { name: "Create server", exact: true }).click();
}

async function createLink(page: Page, short: URL, destination: URL, title: string, tag: string) {
	await page.getByRole("link", { name: "Create short URL", exact: true }).click();
	await page.getByPlaceholder("Title", { exact: true }).fill(title);
	await page.getByPlaceholder("Custom slug", { exact: true }).fill(short.pathname.slice(1));
	await page.getByRole("button", { name: "Domain", exact: true }).click();
	await page.getByText("New domain", { exact: true }).click();
	await page.getByPlaceholder("Domain", { exact: true }).fill(short.host);
	await page.getByPlaceholder("URL to be shortened", { exact: true }).fill(destination.href);
	const tags = page.getByPlaceholder("Add tags to the URL", { exact: true });
	await tags.fill(tag);
	await tags.press("Enter");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.getByText(short.href, { exact: true }).waitFor();
}

async function saveRules(page: Page) {
	await page.getByRole("button", { name: "Save rules", exact: true }).click();
	await page.getByText("Redirect rules properly saved.", { exact: true }).waitFor();
}

async function verifyRedirect(url: URL, expected: URL, method = "HEAD") {
	const response = await fetch(url, {
		method,
		proxy: false,
		redirect: "manual",
		signal: AbortSignal.timeout(timeout),
	});
	assert.equal(response.status, 302, url.pathname);
	assert.equal(response.headers.get("Location"), expected.href, url.pathname);
	await response.body?.cancel();
}

export async function exerciseAdmin(
	page: Page,
	web: URL,
	short: URL,
	admin: Rest,
	selector: "match" | "topic",
) {
	const original = new URL("/test-destination", web);
	const edited = new URL("/test-destination-edited", web);
	const rule = new URL("/test-destination-rule", web);
	const domain = new URL("/test-destination-domain", web);
	const matched = new URL("?source=live", short);
	const matchedDestination = new URL(matched.search, rule);
	const list = page.getByRole("link", { name: "List short URLs", exact: true });
	const shortLink = page.locator(`a[href="${short.href}"]`);

	await createLink(page, short, original, originalTitle, originalTag);
	await verifyLink(admin, short, original, originalTitle, [originalTag], 0);
	await list.click();
	await openLinkAction(page, originalTitle, "Edit short URL");
	await page.getByPlaceholder("URL to be shortened", { exact: true }).fill(edited.href);
	await page.getByPlaceholder("Title", { exact: true }).fill(editedTitle);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.getByText("Short URL properly edited.", { exact: true }).waitFor();
	await verifyLink(admin, short, edited, editedTitle, [originalTag], 0);

	await list.click();
	await openLinkAction(page, editedTitle, "Manage redirect rules");
	await page.getByRole("button", { name: "Add rule", exact: true }).click();
	const ruleDialog = dialog(page, "Redirect rule");
	await ruleDialog.getByPlaceholder("https://www.example.com", { exact: true }).fill(rule.href);
	await ruleDialog.getByRole("button", { name: "Add condition", exact: true }).click();
	await ruleDialog.getByLabel("Type:", { exact: true }).selectOption("query-param");
	await ruleDialog.getByPlaceholder("hello", { exact: true }).fill("source");
	await ruleDialog.getByPlaceholder("world", { exact: true }).fill("live");
	await ruleDialog.getByRole("button", { name: "Confirm", exact: true }).click();
	await saveRules(page);
	assert.deepEqual(
		rulesData.parse(await json(admin(linkPath(short, "/redirect-rules")))).redirectRules,
		[
			{
				longUrl: rule.href,
				conditions: [{ type: "query-param", matchKey: "source", matchValue: "live" }],
			},
		],
	);
	await verifyRedirect(matched, matchedDestination);

	const manageTags = page.getByRole("link", { name: "Manage tags", exact: true });
	await manageTags.click();
	// This release loads tag statistics when connecting, before the fixture tag is created.
	await page.reload();
	const editTag = await openTagAction(page, originalTag, "Edit");
	await editTag.getByPlaceholder("Tag", { exact: true }).fill(renamedTag);
	await editTag.getByRole("button", { name: "Save", exact: true }).click();
	await tagRow(page, renamedTag).waitFor();
	assert.deepEqual(tagsData.parse(await json(admin("/tags"))).tags.data, [renamedTag]);
	await verifyLink(admin, short, edited, editedTitle, [renamedTag], 0);

	const manageDomains = page.getByRole("link", { name: "Manage domains", exact: true });
	await manageDomains.click();
	const domainRow = page
		.getByRole("row")
		.filter({ has: page.getByRole("cell", { name: short.host, exact: true }) });
	await domainRow.getByRole("button", { name: "Options", exact: true }).click();
	await page.getByRole("menuitem", { name: "Edit redirects", exact: true }).click();
	const domainDialog = dialog(page, `Edit redirects for ${short.host}`);
	await domainDialog.getByPlaceholder("No redirect", { exact: true }).first().fill(domain.href);
	await domainDialog.getByRole("button", { name: "Save", exact: true }).click();
	await domainRow.getByRole("cell", { name: domain.href, exact: true }).waitFor();
	const savedDomain = domainsData
		.parse(await json(admin("/domains")))
		.domains.data.find((entry) => entry.domain === short.host);
	assert.equal(
		savedDomain?.redirects.baseUrlRedirect,
		domain.href,
		"Persist the selected domain's redirect",
	);
	await verifyRedirect(new URL("/", short), domain);

	await list.click();
	const [visitor] = await Promise.all([page.waitForEvent("popup"), shortLink.click()]);
	try {
		await visitor.waitForURL(edited.href);
		await visitor.getByRole("heading", { name: "Edited destination", exact: true }).waitFor();
	} finally {
		await visitor.close();
	}
	await verifyLink(admin, short, edited, editedTitle, [renamedTag], 1);

	const [stream] = await Promise.all([
		page.waitForResponse((response) => {
			const url = new URL(response.url());
			return (
				url.origin === web.origin &&
				url.pathname === hubPath &&
				url.searchParams.get(selector) === `https://shlink.io/new-visit/${slug}` &&
				response.request().method() === "GET"
			);
		}),
		openLinkAction(page, editedTitle, "Visit stats"),
	]);
	assert.equal(stream.status(), 200, "Authenticated Mercure subscription opened");
	assert.match((await stream.headerValue("content-type")) ?? "", /^text\/event-stream\b/);
	await page.getByRole("heading", { name: /^Go back Visits for .* Visits: 1$/ }).waitFor();
	await page.getByRole("menuitem", { name: "List", exact: true }).click();
	await page.getByRole("cell", { name: short.href, exact: true }).waitFor();
	const visitsPath = `/rest/v3/short-urls${short.pathname}/visits`;
	let refreshed = false;
	const observeVisits = (request: BrowserRequest) => {
		if (request.method() === "GET" && new URL(request.url()).pathname === visitsPath) {
			refreshed = true;
		}
	};
	page.on("request", observeVisits);
	try {
		// The analytics page stays open while a separate visitor creates the event.
		await verifyRedirect(matched, matchedDestination, "GET");
		await page.getByRole("heading", { name: /^Go back Visits for .* Visits: 2$/ }).waitFor();
		await page.getByRole("cell", { name: matched.href, exact: true }).waitFor();
		assert.equal(refreshed, false, "The new visit appeared without refetching the visit report");
	} finally {
		page.off("request", observeVisits);
	}
	await verifyLink(admin, short, edited, editedTitle, [renamedTag], 2);
	const report = visitsData.parse(await json(admin(linkPath(short, "/visits"))));
	assert.deepEqual(
		report.visits.data.sort((a, b) => a.visitedUrl.localeCompare(b.visitedUrl)),
		[
			{ visitedUrl: short.href, redirectUrl: edited.href },
			{ visitedUrl: matched.href, redirectUrl: matchedDestination.href },
		],
	);

	await manageTags.click();
	await tagRow(page, renamedTag).getByRole("link", { name: "2", exact: true }).click();
	await page.getByRole("heading", { name: /^Go back Visits for .* Visits: 2$/ }).waitFor();
	await page.getByRole("menuitem", { name: "List", exact: true }).click();
	await page.getByRole("cell", { name: matched.href, exact: true }).waitFor();
	return report.visits.data.length;
}

export async function exerciseRestricted(
	page: Page,
	web: URL,
	short: URL,
	admin: Rest,
	restricted: Rest,
) {
	const own = new URL(`/${ownerSlug}`, short);
	const destination = new URL("/test-destination", web);
	await createLink(page, own, destination, ownerTitle, ownerTag);
	await verifyLink(admin, own, destination, ownerTitle, [ownerTag], 0);
	await verifyLink(restricted, own, destination, ownerTitle, [ownerTag], 0);
	await page.getByRole("link", { name: "List short URLs", exact: true }).click();
	await linkRow(page, ownerTitle).waitFor();
	assert.equal(
		await linkRow(page, editedTitle).count(),
		0,
		"Restricted short URL list hides another author",
	);

	await page.getByRole("link", { name: "Manage tags", exact: true }).click();
	await page.reload();
	const editTag = await openTagAction(page, ownerTag, "Edit");
	await editTag.getByPlaceholder("Tag", { exact: true }).fill("browser-forbidden");
	const [denied] = await Promise.all([
		page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === "/rest/v3/tags" && response.request().method() === "PUT",
		),
		editTag.getByRole("button", { name: "Save", exact: true }).click(),
	]);
	assert.equal(denied.status(), 403, "Scoped key cannot rename tags globally");
	await editTag.getByText(/cannot|not allowed|forbidden/i).waitFor();
	assert.deepEqual(tagsData.parse(await json(restricted("/tags"))).tags.data, [ownerTag]);
	await verifyLink(admin, own, destination, ownerTitle, [ownerTag], 0);
	assert.equal(
		(await restricted(linkPath(short))).status,
		404,
		"Scoped key cannot read another author's link",
	);
	assert.equal(
		(await restricted("/mercure-info")).status,
		403,
		"Scoped key cannot subscribe to unscoped live visits",
	);
}

export async function finishAdmin(page: Page, short: URL, web: URL, admin: Rest) {
	const edited = new URL("/test-destination-edited", web);
	await page.getByRole("link", { name: "Manage tags", exact: true }).click();
	const deleteTag = await openTagAction(page, renamedTag, "Delete tag");
	await deleteTag.getByRole("button", { name: "Delete tag", exact: true }).click();
	await tagRow(page, renamedTag).waitFor({ state: "detached" });
	assert.deepEqual(tagsData.parse(await json(admin("/tags"))).tags.data, [ownerTag]);
	await verifyLink(admin, short, edited, editedTitle, [], 2);

	const list = page.getByRole("link", { name: "List short URLs", exact: true });
	await list.click();
	await openLinkAction(page, editedTitle, "Manage redirect rules");
	await page.getByRole("button", { name: "Delete rule with priority 1", exact: true }).click();
	await saveRules(page);
	assert.deepEqual(
		rulesData.parse(await json(admin(linkPath(short, "/redirect-rules")))).redirectRules,
		[],
	);
	const unmatched = new URL("?source=live", short);
	await verifyRedirect(unmatched, new URL(unmatched.search, edited));

	await list.click();
	await openLinkAction(page, editedTitle, "Delete short URL");
	const confirmation = page.getByRole("dialog");
	await confirmation.getByPlaceholder("delete", { exact: true }).fill("delete");
	await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
	await page.locator(`a[href="${short.href}"]`).waitFor({ state: "detached" });
	assert.equal((await admin(linkPath(short))).status, 404, "Delete persisted");
}
