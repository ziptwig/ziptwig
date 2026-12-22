import type { RedirectRule } from "../../../domain/redirects/rule";
import { formatCalendarDate, parseLinkDate } from "../../../domain/shared/dates";
import { isUrl } from "../../../domain/shared/validation";
import { consoleLinkDomain } from "../../../infrastructure/database/links/maintenance";
import { findStoredLink } from "../../../infrastructure/database/links/store";
import { replaceRedirectRules } from "../../../infrastructure/database/redirects";
import { CommandError, type Context } from "../console/context";
import { color } from "../console/terminal";
import { choose, message, validatedAnswer } from "./style";

type Condition = RedirectRule["conditions"][number];
const types = [
	"device",
	"language",
	"query-param",
	"any-value-query-param",
	"valueless-query-param",
	"ip-address",
	"geolocation-country-code",
	"geolocation-city-name",
	"before-date",
	"after-date",
	"browser",
] as const satisfies readonly Condition["type"][];
const devices = ["android", "ios", "mobile", "windows", "macos", "linux", "chromeos", "desktop"];
const browsers = ["chrome", "firefox", "edge", "safari", "opera", "android_browser"];
const actions = [
	"Add new rule",
	"Remove existing rule",
	"Re-arrange rule",
	"Save and exit",
	"Discard changes",
] as const;

function describe({ type, matchKey, matchValue }: Condition) {
	const key = matchKey ?? "";
	const value = matchValue ?? "";
	switch (type) {
		case "device":
			return `device is ${value}`;
		case "language":
			return `${value} language is accepted`;
		case "query-param":
			return `query string contains ${key}=${value}`;
		// These two labels use the value, not the key, in Shlink 5.2.1.
		case "any-value-query-param":
			return `query string contains ${value} param`;
		case "valueless-query-param":
			return `query string contains ${value} param without a value (https://example.com?foo)`;
		case "ip-address":
			return `IP address matches ${value}`;
		case "geolocation-country-code":
			return `country code is ${value}`;
		case "geolocation-city-name":
			return `city name is ${value}`;
		case "before-date":
			return `date is before ${value}`;
		case "after-date":
			return `date is after ${value}`;
		case "browser":
			return `browser is ${value}`;
	}
}

function mandatory(ctx: Context, prompt: string) {
	return validatedAnswer(ctx, prompt, (answer) => answer || undefined, "The value is mandatory");
}

async function askCondition(ctx: Context): Promise<Condition> {
	const type = await choose(ctx, "Type of the condition?", types);
	let matchKey: string | null = null;
	let matchValue: string | null = null;
	switch (type) {
		case "device":
			matchValue = await choose(ctx, "Device to match?", devices);
			break;
		case "browser":
			matchValue = await choose(ctx, "Browser to match?", browsers);
			break;
		case "query-param":
		case "any-value-query-param":
		case "valueless-query-param":
			matchKey = await mandatory(ctx, "Query param name?");
			if (type === "query-param") matchValue = await ctx.ask("Query param value?");
			break;
		case "language":
			matchValue = await mandatory(ctx, "Language to match?");
			break;
		case "ip-address":
			matchValue = await mandatory(ctx, "IP address, CIDR block or wildcard-pattern (1.2.*.*)");
			break;
		case "geolocation-country-code":
			matchValue = await mandatory(ctx, "Country code to match?");
			break;
		case "geolocation-city-name":
			matchValue = await mandatory(ctx, "City name to match?");
			break;
		case "before-date":
		case "after-date": {
			const timeZone = ctx.env.TIMEZONE || "UTC";
			const input = await mandatory(ctx, "Date to match?");
			const date = parseLinkDate(input, timeZone);
			if (!Number.isFinite(date.getTime())) throw new CommandError(`Could not parse date "${input}"`);
			matchValue = formatCalendarDate(date, timeZone);
			break;
		}
	}
	return { type, matchKey, matchValue };
}

function askPriority(ctx: Context, max: number) {
	return validatedAnswer(
		ctx,
		"Rule priority (the lower the value, the higher the priority)",
		(answer) => {
			if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(answer)) return undefined;
			const numeric = Number(answer);
			return Number.isFinite(numeric) ? Math.max(1, Math.min(max, Math.trunc(numeric))) : 1;
		},
		"The priority must be a numeric positive value",
		{ fallback: String(max) },
	);
}

async function addRule(ctx: Context, rules: RedirectRule[]) {
	const priority = await askPriority(ctx, rules.length + 1);
	const longUrl = await validatedAnswer(
		ctx,
		"Long URL to redirect when the rule matches",
		(answer) => (isUrl(answer) ? answer : undefined),
		(answer) =>
			answer === "" ? "The long URL is mandatory" : "Provided value does not match a loose URI pattern",
	);
	const conditions: Condition[] = [];
	do {
		conditions.push(await askCondition(ctx));
	} while (await ctx.confirm("Do you want to add another condition?"));
	rules.splice(priority - 1, 0, { priority, longUrl, conditions });
}

async function askRule(ctx: Context, prompt: string, rules: RedirectRule[]) {
	const choices = rules.map(({ longUrl }, index) => `${index + 1} - ${longUrl}`);
	return choices.indexOf(await choose(ctx, prompt, choices, { first: 1 }));
}

function showRules(ctx: Context, rules: RedirectRule[]) {
	if (!rules.length) {
		ctx.print("\n // No rules found.");
		return;
	}
	const width = String(rules.length).length;
	ctx.table(
		["Priority", "Conditions", "Redirect to"],
		rules.map(({ longUrl, conditions }, index) => [
			String(index + 1).padStart(width, "0"),
			conditions.map((condition) => color(describe(condition), "33", ctx.ansi)).join(" AND "),
			longUrl,
		]),
		{ style: "default" },
	);
}

export async function manageRedirectRules(ctx: Context) {
	const code = ctx.args[0];
	if (code === undefined) throw new CommandError('Not enough arguments (missing: "short-code").');
	const domain = ctx.value("domain");
	const key = consoleLinkDomain(domain);
	const link = key === undefined ? undefined : await findStoredLink(ctx.db, key, code, {});
	const missing = () => {
		message(
			ctx,
			"ERROR",
			`Short URL for ${domain === undefined ? code : `${domain}/${code}`} not found`,
		);
		return new CommandError("");
	};
	if (!link) throw missing();
	const rules: RedirectRule[] = JSON.parse(link.rules);

	while (true) {
		showRules(ctx, rules);
		switch (await choose(ctx, "What do you want to do next?", actions, { fallback: "Save and exit" })) {
			case "Add new rule":
				await addRule(ctx, rules);
				break;
			case "Remove existing rule":
				if (!rules.length) {
					message(ctx, "WARNING", "There are no rules to remove");
				} else {
					rules.splice(await askRule(ctx, "What rule do you want to delete?", rules), 1);
					if (!rules.length) ctx.print("");
				}
				break;
			case "Re-arrange rule":
				if (!rules.length) {
					message(ctx, "WARNING", "There are no rules to re-arrange");
				} else {
					const oldIndex = await askRule(ctx, "What rule do you want to re-arrange?", rules);
					const newIndex = (await askPriority(ctx, rules.length)) - 1;
					const [rule] = rules.splice(oldIndex, 1);
					rules.splice(newIndex, 0, rule);
				}
				break;
			case "Save and exit":
				// The interactive editor accepts conditions the REST request mapper rejects.
				for (let index = 0; index < rules.length; index++) rules[index].priority = index + 1;
				if (!(await replaceRedirectRules(ctx.db, link.id, JSON.stringify(rules)))) throw missing();
				message(ctx, "OK", "Rules properly saved");
				return;
			case "Discard changes":
				ctx.print("");
				return;
		}
	}
}
