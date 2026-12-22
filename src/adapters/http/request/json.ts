import { isRecord } from "../../../domain/shared/validation";

const floatMembers = new WeakMap<object, Set<string>>();

export function isJsonFloat(input: object, field: string): boolean {
	return floatMembers.get(input)?.has(field) ?? false;
}

// JavaScript enumerates integer keys first. PHP preserves insertion order even
// for sparse keys, including duplicates (first position, last value).
function restoreMembers(name: string, value: Record<string, unknown>, floats: Set<string> | undefined) {
	const members = Object.entries(value);
	for (const pair of members) pair[0] = pair[0].slice(1);
	if (name === "~redirectRules" || name === "~conditions" || name === "~tags") return new Map(members);
	const restored = Object.fromEntries(members);
	if (floats) floatMembers.set(restored, new Set([...floats].map((field) => field.slice(1))));
	return restored;
}

// Keep JSON.parse responsible for JSON syntax and decoding. Scan structural
// characters outside strings to enforce PHP's nesting limit before parsing.
export function parseRequestJson(source: string): unknown {
	const indexed = /"(?:\d|\\u003\d){1,10}"[ \t\r\n]*:/.test(source);
	let depth = 0;
	let start = 0;
	let escapedKeys = "";
	let floats = false;
	for (let i = 0; i < source.length; i++) {
		const char = source[i];
		if (char === "{" || char === "[") {
			if (++depth >= 512) throw new SyntaxError("JSON too deep");
		} else if (char === "}" || char === "]") {
			depth--;
		} else if (char === '"') {
			const open = i;
			let unicodeEscape = false;
			while (++i < source.length && source[i] !== '"') {
				if (source[i] === "\\") {
					i++;
					if (source[i] === "u") unicodeEscape = true;
				}
			}
			if (unicodeEscape) {
				const decoded: string = JSON.parse(source.slice(open, i + 1));
				if (!decoded.isWellFormed()) throw new SyntaxError("Unpaired Unicode surrogate");
			}
			if (!indexed) continue;
			let next = i + 1;
			while (next < source.length && /[ \t\r\n]/.test(source[next])) next++;
			if (source[next] === ":") {
				// Prefix every name, not just numbers: user-supplied prefixes cannot collide.
				escapedKeys += `${source.slice(start, open + 1)}~`;
				start = open + 1;
			}
		} else if (char === "." || char === "e" || char === "E") {
			const previous = source[i - 1];
			if (previous >= "0" && previous <= "9") floats = true;
		}
	}
	if (start === 0 && !floats) return JSON.parse(source);
	const json = start === 0 ? source : escapedKeys + source.slice(start);
	return JSON.parse(json, function (this: object, name, value: unknown, context?: { source?: string }) {
		// 1 and 1.0 are distinct PHP types. Keep that information off the data
		// itself so integer/string coercion and duplicate-key semantics still work.
		if (floats && Number.isInteger(value) && /[.eE]/.test(context?.source ?? "")) {
			let fields = floatMembers.get(this);
			if (!fields) {
				fields = new Set();
				floatMembers.set(this, fields);
			}
			fields.add(name);
		}
		return start !== 0 && isRecord(value) ? restoreMembers(name, value, floatMembers.get(value)) : value;
	});
}
