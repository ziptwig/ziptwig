interface PageView {
	url: string;
	title: string;
	date: string;
	referrer: string;
	userAgent: string;
	remoteAddr: string | null;
	visitType: string;
	isOrphan: boolean;
	domain: string;
	location: unknown;
}

export type MatomoTracker = (visit: PageView) => Promise<void>;

function trackingUrl(raw: string | undefined) {
	if (!raw) throw new Error("Missing Matomo base URL");
	const url = new URL(raw);
	if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
		throw new Error("Invalid Matomo base URL");
	}
	if (!url.pathname.includes("/matomo.php") && !url.pathname.includes("/proxy-matomo.php")) {
		url.pathname = `${url.pathname.replace(/\/+$/, "")}/matomo.php`;
	}
	return url;
}

function trackerInteger(raw: string) {
	if (raw === "true") return "1";
	return raw.match(/^[+-]?\d+/) ? String(Math.trunc(Number.parseInt(raw, 10))) : "0";
}

function dimension(raw: string | undefined) {
	return raw === undefined ? undefined : `dimension${trackerInteger(raw)}`;
}

async function post(endpoint: URL, body: URLSearchParams, userAgent: string) {
	const signal = AbortSignal.timeout(10_000);
	let url = endpoint;
	for (let redirects = 0; ; redirects++) {
		const response = await fetch(url, {
			method: "POST",
			headers: { "user-agent": userAgent },
			body,
			redirect: "manual",
			signal,
		});
		await response.body?.cancel();
		// The PHP tracker counts completed HTTP requests, regardless of the response status.
		const target = response.headers.get("location");
		if (!target || ![301, 302, 303, 307, 308].includes(response.status)) return;
		url = new URL(target, url);
		// Do not forward the tracker token to an unconfigured endpoint.
		if (url.origin !== endpoint.origin || url.username || url.password)
			throw new Error("Matomo redirected the tracking request to a different origin");
		if (redirects === 10) throw new Error("Too many Matomo tracking redirects");
	}
}

export async function matomoTracker(
	load: (name: string) => Promise<string | undefined>,
): Promise<MatomoTracker> {
	const [baseUrl, siteId, token, typeId, orphanId, domainId] = await Promise.all([
		load("MATOMO_BASE_URL"),
		load("MATOMO_SITE_ID"),
		load("MATOMO_API_TOKEN"),
		load("MATOMO_VISIT_TYPE_DIMENSION_ID"),
		load("MATOMO_IS_ORPHAN_DIMENSION_ID"),
		load("MATOMO_VISIT_DOMAIN_DIMENSION_ID"),
	]);
	if (baseUrl === undefined || siteId === undefined || token === undefined) {
		throw new Error(
			"Cannot create MatomoTracker. Either site ID, base URL or api token are not defined",
		);
	}
	const endpoint = trackingUrl(baseUrl);
	const fixedParams = endpoint.search;
	endpoint.search = "";
	const type = dimension(typeId);
	const orphan = dimension(orphanId);
	const domain = dimension(domainId);
	return async (visit: PageView) => {
		const id = crypto.randomUUID().replaceAll("-", "");
		const body = new URLSearchParams(fixedParams);
		body.append("idsite", trackerInteger(siteId));
		body.append("rec", "1");
		body.append("apiv", "1");
		body.append("r", String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0"));
		if (visit.remoteAddr && token && token !== "0") body.append("cip", visit.remoteAddr);
		body.append("cdt", visit.date);
		body.append("_idts", String(Math.floor(Date.now() / 1000)));
		body.append("_id", id.slice(0, 16));
		body.append("url", visit.url);
		body.append("urlref", visit.referrer);
		body.append("pv_id", id.slice(-6));
		const location = visit.location;
		if (typeof location === "object" && location !== null) {
			if ("countryCode" in location && typeof location.countryCode === "string" && location.countryCode)
				body.set("country", location.countryCode.toLowerCase());
			if ("cityName" in location && typeof location.cityName === "string" && location.cityName)
				body.set("city", location.cityName);
			if ("latitude" in location && typeof location.latitude === "number" && location.latitude)
				body.set("lat", String(location.latitude));
			if ("longitude" in location && typeof location.longitude === "number" && location.longitude)
				body.set("long", String(location.longitude));
		}
		if (type) body.set(type, visit.visitType);
		if (orphan) body.set(orphan, String(visit.isOrphan));
		if (domain) body.set(domain, visit.domain);
		if (visit.title) body.append("action_name", visit.title);
		if (token && token !== "0") body.append("token_auth", token);
		await post(endpoint, body, visit.userAgent);
	};
}
