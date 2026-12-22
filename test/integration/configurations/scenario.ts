export const domain = "go.test";
export const scopedDomain = "links.test";
export const origin = `https://${domain}`;
export const rest = "/rest/v3";
export const links = `${rest}/short-urls`;
export const visits = `${rest}/visits`;
export const destination = "https://dest.test/page?source=original&keep=1#section";

export const domainFallbacks = {
	baseUrlRedirect: "https://dest.test/scope/base",
	regular404Redirect: "https://dest.test/scope/regular",
	invalidShortUrlRedirect: "https://dest.test/scope/invalid",
};
export const agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
export const referer = "https://source.test/configured";
export const address = "203.0.113.7";
export const excluded = "198.51.100.10";

export function duringRun(value: string, start: number) {
	const time = Date.parse(value);
	if (time < start - 1000 || time > Date.now() + 1000 || !Number.isFinite(time))
		throw new Error("Configuration response date outside fixture window");
}
