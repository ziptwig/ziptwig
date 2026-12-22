import Bowser from "bowser";

// Shlink's browser rules recognize a narrower set of products than Bowser.
// A compatibility token is not the active browser (notably on iOS and Silk).
const products: Record<string, string> = {
	Chrome: "chrome",
	Firefox: "firefox",
	"Microsoft Edge": "edge",
	Safari: "safari",
	Opera: "opera",
	"Android Browser": "android_browser",
};
// These recognized clients take precedence over their compatibility products.
const unsupportedProduct =
	/\b(?:HeadlessChrome|Kindle(?: Fire)?|OculusBrowser|Valve Steam(?: Tenfoot)?)\//i;

export function classifyClient(header: string) {
	const agent = header.slice(0, 2048);
	const { browser, os, platform } = Bowser.parse(agent);
	let product = browser.name && products[browser.name];
	if (unsupportedProduct.test(agent)) product = undefined;
	else if (/\bIce(?:Cat|weasel)\//i.test(agent)) product = "firefox";
	else if (
		["Pale Moon", "LibreWolf", "SeaMonkey"].includes(browser.name ?? "") &&
		/\bFirefox\//i.test(agent)
	)
		product = "firefox";
	else if ((browser.name === "Electron" || browser.name === "QQ Browser") && /\bChrome\//i.test(agent))
		product = "chrome";
	else if (product === "chrome" && !/\b(?:Chrome|CriOS)\//i.test(agent)) product = undefined;
	else if (product === "safari" && !/\bSafari\//i.test(agent)) product = undefined;
	else if (product === "android_browser" && !/\bAppleWebKit\//i.test(agent)) product = undefined;
	else if (
		(browser.name === "Chromium" ||
			browser.name === "Google Search" ||
			/\b(?:FxiOS|EdgiOS|OPiOS)\//i.test(agent)) &&
		/\bSafari\//i.test(agent)
	)
		product = "safari";

	let device = os.name?.toLowerCase().replaceAll(" ", "");
	const platformToken = agent.match(/\(([^)]*)\)/)?.[1] ?? "";
	if (
		platform.model === "iPod" ||
		/\b(?:Silk|Kindle(?: Fire)?)\//i.test(agent) ||
		/\b(?:Xbox(?: One)?|Windows Phone)\b/.test(platformToken) ||
		(device === "windows" && !/\bWindows\b/.test(platformToken))
	)
		device = undefined;
	else if (!device && /\(X11[;)]/.test(agent) && !/\b(?:Free|Open|Net)BSD\b/.test(agent))
		device = "linux";
	return { browser: product, device };
}
