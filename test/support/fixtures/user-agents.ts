const browsers = ["chrome", "edge", "safari", "firefox", "android_browser"];
export const clientRules = [...browsers, "android", "linux"].map((matchValue, index) => ({
	longUrl: `https://dest.test/${matchValue}`,
	conditions: [{ type: index < browsers.length ? "browser" : "device", matchValue }],
}));

// Expected path segment for the first matching rule, or the default destination.
export const clientCases = [
	[
		"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 HeadlessChrome/124.0 Safari/537.36",
		"android",
	],
	[
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 EdgiOS/122.0 Mobile/15E148 Safari/605.1.15",
		"safari",
	],
	[
		"Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 EdgA/126.0",
		"edge",
	],
	["Mozilla/5.0 (X11) Gecko/20000101", "linux"],
	["Mozilla/5.0 (X11; FreeBSD amd64) Gecko/20000101", "default"],
	[
		"Mozilla/5.0 (Linux; Android 9; SM-T580) AppleWebKit/537.36 Silk/80.0 like Chrome/80.0 Safari/537.36",
		"default",
	],
	["Mozilla/5.0 (X11; Ubuntu; Linux x86_64) Gecko/20000101 IceCat/125.0", "firefox"],
	["Android/11", "android"],
	["Mozilla/5.0 (Android 10; Mobile) AppleWebKit/537.36 Mobile Safari/537.36", "android_browser"],
	["Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/126.0 LibreWolf/126.0", "firefox"],
	["ChromeExtension/124.0 SafariTechnologyPreview/17.4", "default"],
	[
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 330.0.0",
		"default",
	],
];
