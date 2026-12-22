import { parseLinkDate } from "../shared/dates";
import { isUrl } from "../shared/validation";
import { isAddressPattern, matchesAddress } from "../visits/address";
import { encodeQueryPart, queryPairs } from "./query";

const devices = ["android", "ios", "mobile", "windows", "macos", "linux", "chromeos", "desktop"];
const browsers = ["chrome", "firefox", "edge", "safari", "opera", "android_browser"];
const countries = new Set(
	`AF AX AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO BN BG BF BI CV KH CM CA KY CF
TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE GH GI GR GL GD GP GU GT GG GN GW GY HT HM VA HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UM UY UZ VU VE VN VG VI WF EH YE ZM ZW`.split(
		/\s+/,
	),
);

function ruleDate(value: string, timeZone: string): number {
	return parseLinkDate(value, timeZone, true).getTime();
}

const validators = {
	device: (value: string) => devices.includes(value),
	browser: (value: string) => browsers.includes(value),
	"query-param": (value: string) => value !== "",
	"ip-address": isAddressPattern,
	"geolocation-country-code": (value: string) => countries.has(value),
	"before-date": (value: string, timeZone: string) => Number.isFinite(ruleDate(value, timeZone)),
	"after-date": (value: string, timeZone: string) => Number.isFinite(ruleDate(value, timeZone)),
	language: null,
	"geolocation-city-name": null,
	"any-value-query-param": null,
	"valueless-query-param": null,
};

type ConditionType = keyof typeof validators;
interface Condition {
	type: ConditionType;
	matchKey: string | null;
	matchValue: string | null;
}
export interface RedirectRule {
	longUrl: string;
	priority: number;
	conditions: Condition[];
}

type ParsedRules =
	| { kind: "valid"; rules: RedirectRule[] }
	| { kind: "invalid"; fields: (string | number)[] }
	| { kind: "invalid-priority" };

function isConditionType(type: unknown): type is ConditionType {
	return typeof type === "string" && Object.hasOwn(validators, type);
}

function isContainer(input: unknown): input is Record<string, unknown> {
	return input !== null && typeof input === "object";
}

function entries(container: Record<string, unknown>): Iterable<[string | number, unknown]> {
	return Array.isArray(container) || container instanceof Map
		? container.entries()
		: Object.entries(container);
}

function arrayKey(key: string | number): string | number {
	if (typeof key === "number") return key;
	const number = Number(key);
	return /^(?:0|-?[1-9]\d*)$/.test(key) && Number.isSafeInteger(number) ? number : key;
}

export function parseRules(input: unknown, timeZone: string): ParsedRules {
	if (!isContainer(input)) return { kind: "invalid", fields: ["redirectRules"] };
	const errors = new Set<string | number>();
	function field(value: unknown, name: string) {
		if (value == null) return null;
		if (typeof value === "string") return value.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, "");
		if (typeof value === "number") return String(value);
		errors.add(name);
		return undefined;
	}
	const rules: RedirectRule[] = [];
	let invalidPriority = false;
	for (const [index, rule] of entries(input)) {
		if (!isContainer(rule)) {
			errors.add(arrayKey(index));
			continue;
		}
		const { longUrl } = rule;
		const validUrl = isUrl(longUrl);
		if (!validUrl) errors.add("longUrl");
		if (!isContainer(rule.conditions)) {
			errors.add("conditions");
			continue;
		}
		const conditions: Condition[] = [];
		for (const [position, condition] of entries(rule.conditions)) {
			if (!isContainer(condition)) {
				errors.add(arrayKey(position));
				continue;
			}
			const type = isConditionType(condition.type) ? condition.type : undefined;
			if (type === undefined) errors.add("type");
			const matchKey = field(condition.matchKey, "matchKey");
			const matchValue = field(condition.matchValue, "matchValue");
			if (type === undefined || matchKey === undefined || matchValue === undefined) continue;
			if (matchValue !== null && validators[type]?.(matchValue, timeZone) === false)
				errors.add(arrayKey(position));
			conditions.push({ type, matchKey, matchValue });
		}
		const priority = Number(index) + 1;
		if (
			typeof index === "string" &&
			(!index.trim() || !Number.isSafeInteger(priority) || /^0[xob]/i.test(index.trim()))
		)
			invalidPriority = true;
		if (validUrl) rules.push({ longUrl, conditions, priority });
	}
	if (errors.size) return { kind: "invalid", fields: [...errors] };
	return invalidPriority ? { kind: "invalid-priority" } : { kind: "valid", rules };
}

function asciiLower(value: string): string {
	return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

function locales(value: string): string[] {
	return asciiLower(value.trim()).replaceAll("_", "-").split("-", 2);
}

function matchesLanguage(header: string | null, value: string): boolean {
	if (!header?.trim()) return false;
	const [language, country] = locales(value);
	return header.split(",").some((entry) => {
		const [name, weight] = entry.split(";", 2);
		const [accepted, region] = locales(name);
		if (accepted === "*" || accepted !== language || (country !== undefined && country !== region))
			return false;
		let quality: string | null | undefined;
		for (const [key, raw] of queryPairs(weight?.trim() ?? "")) {
			if (key !== "q") continue;
			// Duplicate qualities are a PHP array, cast to 1 by the reference.
			if (quality !== undefined) return true;
			quality = raw;
		}
		if (quality == null) return true;
		const decoded = quality.replace(/%([0-7][\dA-F])/g, (_, hex: string) =>
			String.fromCharCode(Number.parseInt(hex, 16)),
		);
		return /^[\t\n\r\v\f ]*[+-]?(?:\d|\.\d)/.test(decoded) && Number.parseFloat(decoded) >= 0.9;
	});
}

const queryArray = Symbol("query-array");
type ConditionQuery = Map<string, string | typeof queryArray>;

function conditionQuery(raw: string): ConditionQuery {
	const query: ConditionQuery = new Map();
	// PSR request query parameters use PHP-style names and arrays, unlike the
	// separately parsed query string that is forwarded to the destination.
	for (const [name, value] of queryPairs(raw)) {
		const [base] = name.split("%00", 1);
		let key = base.replace(/^(?:%20)+/, "").replace(/%20|\./g, "_");
		const bracket = key.indexOf("%5B");
		const array = bracket >= 0 && key.indexOf("%5D", bracket) >= 0;
		if (array) key = key.slice(0, bracket);
		else if (bracket >= 0) key = key.replaceAll("%5B", "_");
		if (key) query.set(key, array ? queryArray : (value ?? ""));
	}
	return query;
}

interface RedirectFacts {
	query: string;
	classifyClient: () => { browser?: string; device?: string } | undefined;
	language: string | null;
	ip: string | null;
	country: string | null;
	city: string | null;
}

export function selectRedirectTarget(
	rules: readonly RedirectRule[],
	facts: RedirectFacts,
	timeZone: string,
): string | undefined {
	let client: ReturnType<RedirectFacts["classifyClient"]>;
	let query: ConditionQuery | undefined;
	function matches({ type, matchKey: key, matchValue: value }: Condition): boolean {
		if (type === "query-param" || type === "any-value-query-param" || type === "valueless-query-param") {
			query ??= conditionQuery(facts.query);
			const actual = key === null ? null : (query.get(encodeQueryPart(key)) ?? null);
			if (type === "any-value-query-param") return actual !== null;
			if (type === "valueless-query-param") return actual === "" || actual === "0";
			return actual === (value === null ? null : encodeQueryPart(value));
		}
		if (value === null) return false;
		switch (type) {
			case "device":
			case "browser": {
				client ??= facts.classifyClient();
				if (type === "browser") return client?.browser === value;
				const os = client?.device;
				if (value === "mobile") return os === "ios" || os === "android";
				if (value === "desktop")
					return os === "macos" || os === "linux" || os === "windows" || os === "chromeos";
				return os === value;
			}
			case "language":
				return matchesLanguage(facts.language, value);
			case "ip-address":
				return matchesAddress(facts.ip, value);
			case "geolocation-country-code":
				return facts.country !== null && asciiLower(facts.country) === asciiLower(value);
			case "geolocation-city-name":
				return facts.city !== null && asciiLower(facts.city) === asciiLower(value);
			case "before-date": {
				const date = ruleDate(value, timeZone);
				return Date.now() < date;
			}
			case "after-date": {
				const date = ruleDate(value, timeZone);
				return Date.now() > date || value.toLowerCase() === "now";
			}
		}
	}
	return rules.find((rule) => rule.conditions.length > 0 && rule.conditions.every(matches))?.longUrl;
}
