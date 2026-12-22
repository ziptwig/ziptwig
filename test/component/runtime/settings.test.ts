import { expect, it } from "bun:test";
import { deployment } from "../../../src/runtime/settings";

it.each([
	[
		"Reject credentialed reflection",
		{ CORS_ALLOW_CREDENTIALS: "true", CORS_ALLOW_ORIGIN: "<origin>" },
		"CORS_ALLOW_ORIGIN",
	],
	["Reject wildcard credentials", { CORS_ALLOW_CREDENTIALS: "true" }, "CORS_ALLOW_ORIGIN"],
	[
		"Reject header injection",
		{ REDIRECT_CACHE_VISIBILITY: "public\nx-bad: yes" },
		"REDIRECT_CACHE_VISIBILITY",
	],
	["Reject unknown calendars", { TIMEZONE: "No/Such" }, "TIMEZONE"],
	["Reject unknown topics", { REAL_TIME_UPDATES_TOPICS: "NEW_VISITS" }, "REAL_TIME_UPDATES_TOPICS"],
	[
		"Reject insecure publishing",
		{
			MERCURE_PUBLIC_HUB_URL: "https://hub.test",
			MERCURE_INTERNAL_HUB_URL: "http://private.test",
			MERCURE_JWT_SECRET: "x".repeat(32),
		},
		"MERCURE_INTERNAL_HUB_URL",
	],
] as const)("%s", (_label, env, field) => {
	expect(() => deployment(env)).toThrow(field);
});
