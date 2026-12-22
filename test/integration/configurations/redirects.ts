import { deepStrictEqual, equal } from "node:assert/strict";
import { z } from "zod";
import type { ConfigurationClient, RequestOptions } from "../../integration/configurations/client";
import type { Profile, RedirectObservation } from "./profiles";
import { destination, domain, domainFallbacks, excluded, rest, scopedDomain } from "./scenario";

const redirects = z.object({
	baseUrlRedirect: z.string().nullable(),
	regular404Redirect: z.string().nullable(),
	invalidShortUrlRedirect: z.string().nullable(),
});

export async function collectRedirects(
	{ api, denied, observations, request }: ConfigurationClient,
	profile: Profile,
	team: string,
	side: "shlink" | "ziptwig",
) {
	const { settings, matrix } = profile;
	const forwarded = "https://dest.test/page?source=request&keep=1&extra=added#section";
	async function redirect(path: string, target: string, options?: RequestOptions) {
		const response = await request(path, profile.status, options);
		const redirect = {
			status: response.status,
			location: response.headers.get("location"),
			media: response.headers.get("content-type")?.split(";", 1)[0] ?? null,
			cache: response.headers.get("cache-control"),
		};
		await response.body?.cancel();
		equal(redirect.location, target, `${profile.name}: ${path} redirect location`);
		equal(
			redirect.cache,
			profile.status === 301 || profile.status === 308
				? `${settings.REDIRECT_CACHE_VISIBILITY ?? "private"},max-age=${settings.REDIRECT_CACHE_LIFETIME ?? "30"}`
				: null,
		);
		observations.push(redirect);
	}
	const query = "source=request&extra=added";
	await redirect(`/forward?${query}`, forwarded);
	await redirect(`/sealed?${query}`, destination, { host: scopedDomain });
	await redirect(`/forward?${query}&no_track=0`, forwarded);
	await redirect(`/forward?${query}&no_track`, forwarded);
	await redirect(`/forward?${query}&case=excluded`, `${forwarded.split("#")[0]}&case=excluded#section`, {
		ip: excluded,
	});
	await redirect(`/forward?${query}`, forwarded, { method: "HEAD" });
	async function notFound(
		path: string,
		method: "GET" | "POST" | "HEAD",
		fallback: string | undefined,
		host?: string,
	) {
		if (fallback) {
			await redirect(path, fallback, { method, host });
			return;
		}
		const response = await request(path, 404, { method, host });
		const type = response.headers.get("content-type")?.split(";", 1)[0];
		await response.body?.cancel();
		equal(type, "text/html");
		equal(response.headers.get("location"), null);
		observations.push({ status: response.status, media: type, location: null });
	}
	await notFound("/forward?source=post", "POST", settings.DEFAULT_REGULAR_404_REDIRECT);
	for (const path of ["/config-not-found", "/config-not-found?no_track=1"])
		await notFound(path, "GET", settings.DEFAULT_INVALID_SHORT_URL_REDIRECT);
	await notFound("/config-not-found?source=head", "HEAD", settings.DEFAULT_INVALID_SHORT_URL_REDIRECT);

	const expectedOrphans = [
		{
			visitedUrl: `http://${domain}/config-not-found`,
			redirectUrl: settings.DEFAULT_INVALID_SHORT_URL_REDIRECT ?? null,
			type: "invalid_short_url",
		},
		{
			visitedUrl: `http://${domain}/forward?source=post`,
			redirectUrl: settings.DEFAULT_REGULAR_404_REDIRECT ?? null,
			type: "regular_404",
		},
	];
	const scopedRedirect = `${rest}/domains/redirects`;
	if (matrix) {
		const overrides = matrix.levels.domainOverrides;
		if (overrides) {
			const patch = await api(scopedRedirect, 200, redirects, {
				key: team,
				method: "PATCH",
				data: { domain: scopedDomain, ...domainFallbacks },
			});
			deepStrictEqual(patch, domainFallbacks);
			observations.push(patch);
			await denied(scopedRedirect, 404, "domain-not-found", {
				key: team,
				method: "PATCH",
				data: { domain, invalidShortUrlRedirect: domainFallbacks.invalidShortUrlRedirect },
			});
		}
		const cases = [
			[
				"/",
				"GET",
				"base_url",
				overrides ? domainFallbacks.baseUrlRedirect : settings.DEFAULT_BASE_URL_REDIRECT,
			],
			[
				"/sealed?source=post",
				"POST",
				"regular_404",
				overrides ? domainFallbacks.regular404Redirect : settings.DEFAULT_REGULAR_404_REDIRECT,
			],
			[
				"/scope-not-found",
				"GET",
				"invalid_short_url",
				overrides
					? domainFallbacks.invalidShortUrlRedirect
					: settings.DEFAULT_INVALID_SHORT_URL_REDIRECT,
			],
		] as const;
		await notFound("/", "GET", settings.DEFAULT_BASE_URL_REDIRECT);
		expectedOrphans.push({
			visitedUrl: `http://${domain}/`,
			redirectUrl: settings.DEFAULT_BASE_URL_REDIRECT ?? null,
			type: "base_url",
		});
		for (const [path, method, type, target] of cases) {
			await notFound(path, method, target, scopedDomain);
			expectedOrphans.push({
				visitedUrl: `http://${scopedDomain}${path}`,
				redirectUrl: target ?? null,
				type,
			});
		}
		if (overrides) {
			const patch = await api(scopedRedirect, 200, redirects, {
				key: team,
				method: "PATCH",
				data: { domain: scopedDomain, invalidShortUrlRedirect: null },
			});
			deepStrictEqual(patch, { ...domainFallbacks, invalidShortUrlRedirect: null });
			observations.push(patch);
			await notFound(
				"/scope-not-found",
				"HEAD",
				settings.DEFAULT_INVALID_SHORT_URL_REDIRECT,
				scopedDomain,
			);
		}
	}

	let bodySafety: RedirectObservation | undefined;
	if (matrix?.checkBodySafety) {
		// Shlink redirects; ZipTwig must not forward a body to a third party.
		const response = await request("/scope-body", side === "shlink" ? profile.status : 404, {
			host: scopedDomain,
			method: "POST",
			data: { fixture: "not-forwarded" },
		});
		bodySafety = { status: response.status, location: response.headers.get("location") };
		await response.body?.cancel();
		equal(bodySafety.location, side === "shlink" ? domainFallbacks.regular404Redirect : null);
	}
	return { forwarded, query, expectedOrphans, bodySafety };
}
