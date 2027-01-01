import type { Creation, LinkFields } from "../../../application/links/create";
import { iso, parseLinkDate } from "../../../domain/shared/dates";
import { isUrl } from "../../../domain/shared/validation";
import { arrayIndex } from "../request/form";
import { isJsonFloat } from "../request/json";
import { type Context, domainKey, flag, internalError, invalid } from "../shared/context";

type Input = Record<string, unknown>;
type Errors = (string | number)[];
type Validation = { errors: Errors; invalidDate: boolean };

const dateFields = [
	["validSince", "valid_since"],
	["validUntil", "valid_until"],
] as const;

// PHP trim() deliberately excludes NBSP and other Unicode spaces.
export function trim(value: string): string {
	const space = (code: number) => code === 0 || code === 32 || (code >= 9 && code <= 13 && code !== 12);
	let first = 0;
	let last = value.length;
	while (first < last && space(value.charCodeAt(first))) first++;
	while (last > first && space(value.charCodeAt(last - 1))) last--;
	return first === 0 && last === value.length ? value : value.slice(first, last);
}

function dateValue(value: unknown) {
	if (value && typeof value === "object" && "date" in value) value = value.date;
	return typeof value === "string" || typeof value === "number" ? value : undefined;
}

function normalizedDate(value: string | number, timeZone: string): string | null {
	const date = parseLinkDate(value, timeZone);
	const year = date.getUTCFullYear();
	return year >= 0 && year <= 9999 ? iso(date) : null;
}

export function queryDate(c: Context, name: string) {
	const value = c.url.searchParams.get(name);
	return value === null ? null : (normalizedDate(value, c.env.TIMEZONE) ?? internalError());
}

function integer(value: unknown, field: string, errors: Errors, min = Number.MIN_SAFE_INTEGER): number {
	const text = typeof value === "string" ? trim(value) : null;
	const n = text !== null && /^[+-]?\d+$/.test(text) ? Number(text) : value;
	if (typeof n === "number" && Number.isSafeInteger(n) && n >= min) return n;
	errors.push(field);
	return 0;
}

export function linkFlag(value: unknown, field: string, errors: Errors): boolean {
	if (
		typeof value !== "boolean" &&
		value !== 0 &&
		value !== 1 &&
		value !== "true" &&
		value !== "false" &&
		value !== "0" &&
		value !== "1"
	) {
		errors.push(field);
		return false;
	}
	return flag(value);
}

function inputFlag(input: Input, field: string, errors: Errors): boolean {
	return linkFlag(isJsonFloat(input, field) ? undefined : input[field], field, errors);
}

function stringValue(value: unknown): string | undefined {
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);
}

function initialFields(
	input: Input,
	creating: boolean,
	validation: Validation,
	timeZone: string,
): LinkFields {
	const fields: LinkFields = {};
	if (creating || input.longUrl != null) {
		// Valinor casts numbers to strings without running the URI converter.
		const url = input.longUrl;
		if (typeof url === "number") fields.long_url = String(url);
		else if (isUrl(url)) fields.long_url = url;
		else validation.errors.push("longUrl");
	}
	for (const [field, column] of dateFields) {
		if (!(field in input)) continue;
		const value = input[field];
		const parsed = dateValue(value);
		if (value == null) fields[column] = null;
		else if (parsed === undefined) {
			// Creation reports the nested mapping error only for a date-shaped container.
			const nested =
				creating && typeof value === "object" && ("date" in value || !Object.keys(value).length);
			validation.errors.push(nested ? "date" : field);
		} else {
			const date = normalizedDate(parsed, timeZone);
			if (date !== null) fields[column] = date;
			else validation.invalidDate = true;
		}
	}
	return fields;
}

function applyMaxVisits(fields: LinkFields, input: Input, errors: Errors) {
	if ("maxVisits" in input) {
		fields.max_visits = input.maxVisits === null ? null : integer(input.maxVisits, "maxVisits", errors);
	}
}

// Consume nested markup in one pass so removing an inner tag cannot form another tag.
function markupEnd(value: string, start: number) {
	let depth = 1;
	let quote = "";
	for (let i = start + 1; i < value.length; i++) {
		const char = value[i];
		if (quote) {
			if (char === quote) quote = "";
		} else if (char === '"' || char === "'") quote = char;
		else if (char === "<") depth++;
		else if (char === ">" && --depth === 0) return i + 1;
	}
	return value.length;
}

function stripTag(value: string) {
	let text = "";
	let from = 0;
	for (let i = value.indexOf("<"); i !== -1; i = value.indexOf("<", from)) {
		if (value.startsWith("<!--", i)) {
			const end = value.indexOf("-->", i + 4);
			text += value.slice(from, i);
			from = end === -1 ? value.length : end + 3;
		} else if (/[a-z/!?<]/i.test(value.charAt(i + 1))) {
			text += value.slice(from, i);
			from = markupEnd(value, i);
		} else {
			text += value.slice(from, i + 1);
			from = i + 1;
		}
	}
	return trim(text + value.slice(from));
}

export function normalizeInputTag(value: string) {
	return stripTag(value).toLowerCase().replaceAll(" ", "-");
}

function tagsValue(value: unknown, errors: Errors) {
	if (!value || typeof value !== "object") {
		errors.push("tags");
		return;
	}
	const tags = new Map<string, string>();
	let sparse = false;
	const entries: [string, unknown][] = value instanceof Map ? [...value] : Object.entries(value);
	// The collection converter only runs when all entries already have string type.
	const converted = entries.every(([, tag]) => typeof tag === "string");
	for (const [key, tag] of entries) {
		const text = stringValue(tag);
		if (text === undefined) errors.push(arrayIndex(key) ?? key);
		else {
			const name = converted ? normalizeInputTag(text) : stripTag(text);
			if (tags.has(name)) continue;
			if (key !== String(tags.size)) sparse = true;
			tags.set(name, key);
		}
	}
	// PHP preserves the first input key on writes. Persist a dense set for later reads.
	const values = [...tags.keys()];
	const stored = JSON.stringify(values);
	if (!sparse) return { stored, response: values };
	const response: Record<string, string> = Object.create(null);
	for (const [name, key] of tags) response[key] = name;
	return { stored, response };
}

function titleValue(title: string): string {
	const value = trim(title);
	if (value.length * 3 <= 512) return value;
	const { read } = new TextEncoder().encodeInto(value, new Uint8Array(512));
	return value.slice(0, read);
}

// Only include supplied mutable fields. A PATCH must not overwrite unrelated concurrent changes.
function applyOptionalFields(fields: LinkFields, input: Input, creating: boolean, errors: Errors) {
	const tags =
		"tags" in input && (creating || input.tags !== null) ? tagsValue(input.tags, errors) : undefined;
	if (tags) fields.tags = tags.stored;
	if ("title" in input) {
		const title = input.title === null ? null : stringValue(input.title);
		if (title !== undefined) fields.title = title === null ? null : titleValue(title);
		else errors.push("title");
	}
	if ("crawlable" in input && (creating || input.crawlable !== null)) {
		fields.crawlable = Number(inputFlag(input, "crawlable", errors));
	}
	if ("forwardQuery" in input && (creating || input.forwardQuery !== null)) {
		fields.forward_query = Number(inputFlag(input, "forwardQuery", errors));
	}
	return tags?.response;
}

export function patchFields(input: Input, timeZone: string) {
	const validation: Validation = { errors: [], invalidDate: false };
	const fields = initialFields(input, false, validation, timeZone);
	applyMaxVisits(fields, input, validation.errors);
	const tags = applyOptionalFields(fields, input, false, validation.errors);
	check(validation);
	return { fields, tags };
}

function check({ errors, invalidDate }: Validation) {
	if (errors.length) invalid(...new Set(errors));
	if (invalidDate) internalError();
}

function slugInput(value: unknown, key: string, errors: Errors): string | null {
	if (value == null) return null;
	const slug = stringValue(value);
	if (slug !== undefined) return slug;
	errors.push(key);
	return null;
}

function slug(c: Context, value: string | null, key: string): string | null {
	if (value === null) return null;
	const text = trim(value);
	const normalized =
		c.env.MULTI_SEGMENT_SLUGS_ENABLED === "true"
			? text.replaceAll(" ", "-").replace(/^\/+|\/+$/g, "")
			: text.replace(/[ /]/g, "-");
	if (/[:?#[\]@]/.test(normalized)) internalError();
	// Do not issue shortcuts that the URL parser would rewrite before they reach us.
	if ((!normalized && key === "customSlug") || /[\\\p{Cc}]|(^|\/)\.{1,2}(\/|$)/u.test(normalized)) {
		invalid(key);
	}
	return c.env.SHORT_URL_MODE === "loose"
		? normalized.replace(/[A-Z]/g, (char) => char.toLowerCase())
		: normalized;
}

export function creation(c: Context, input: Input) {
	const validation: Validation = { errors: [], invalidDate: false };
	const { errors } = validation;
	const fields = initialFields(input, true, validation, c.env.TIMEZONE);
	const custom = slugInput(input.customSlug, "customSlug", errors);
	const prefix = slugInput(input.pathPrefix, "pathPrefix", errors);
	applyMaxVisits(fields, input, errors);
	const reuse = "findIfExists" in input && inputFlag(input, "findIfExists", errors);
	let domain = c.scope.domain ?? "";
	// The physically stored default domain uses an empty sentinel; a literal
	// empty Shlink role must never authorize writes against that sentinel.
	if (c.scope.domain === "") errors.push("domain");
	if (!domain && input.domain != null) {
		const key = domainKey(c, input.domain);
		if (key === null) errors.push("domain");
		else domain = key;
	}
	const length = integer(
		input.shortCodeLength ?? (c.env.DEFAULT_SHORT_CODES_LENGTH || 5),
		"shortCodeLength",
		errors,
		4,
	);
	// Workers cannot route URLs longer than 16 KiB. Bound untrusted lengths before allocating random bytes.
	if (length > 16_384) errors.push("shortCodeLength");
	const tags = applyOptionalFields(fields, input, true, errors);
	check(validation);
	const command: Creation = {
		fields,
		custom: slug(c, custom, "customSlug"),
		prefix: slug(c, prefix, "pathPrefix") ?? "",
		domain,
		length,
		reuse,
	};
	return { command, tags };
}
