const maxFields = 1_000;
const maxNesting = 64;

export function arrayIndex(key: string): number | undefined {
	const index = Number(key);
	return Number.isSafeInteger(index) && String(index) === key ? index : undefined;
}

class FormFields extends Map<string, string | FormFields> {
	next = 0;
}

export type { FormFields };

// PHP form syntax: later assignments replace the value at a key, while []
// appends to the highest numeric index rather than allocating a sparse array.
export function parseFields(entries: Iterable<[string, string | File]>): FormFields | null {
	const root = new FormFields();
	let count = 0;
	for (const [field, value] of entries) {
		if (++count > maxFields || typeof value !== "string" || field.includes("\0")) return null;
		const bracket = field.indexOf("[");
		const base = (bracket < 0 ? field : field.slice(0, bracket))
			.replace(/^ +/, "")
			.replace(/[. ]/g, "_");
		if (!base) continue;
		if (bracket < 0) {
			root.set(base, value);
			continue;
		}
		if (!field.endsWith("]")) continue;
		const keys = field.slice(bracket + 1, -1).split("][", maxNesting + 1);
		if (keys.length > maxNesting) return null;
		if (keys.some((key) => key.includes("[") || key.includes("]"))) continue;
		let group = root;
		let name = base;
		for (const key of keys) {
			let next = group.get(name);
			if (!(next instanceof FormFields)) {
				next = new FormFields();
				group.set(name, next);
			}
			group = next;
			const index = key === "" ? group.next : arrayIndex(key);
			if (index !== undefined && index >= group.next) group.next = index + 1;
			if (key === "" && !Number.isSafeInteger(index)) return null;
			name = key || String(index);
		}
		group.set(name, value);
	}
	return root;
}

function* formMembers(group: FormFields): Generator<[string, unknown]> {
	for (const [key, value] of group) {
		if (!(value instanceof FormFields)) {
			yield [key, value];
			continue;
		}
		const members = formMembers(value);
		yield [
			key,
			key === "tags" || key === "redirectRules" || key === "conditions"
				? new Map(members)
				: Object.fromEntries(members),
		];
	}
}

function* urlEncoded(text: string): Generator<[string, string]> {
	const decode = (value: string) => decodeURIComponent(value.replaceAll("+", " "));
	let start = 0;
	while (start < text.length) {
		const separator = text.indexOf("&", start);
		const end = separator < 0 ? text.length : separator;
		if (start !== end) {
			const field = text.slice(start, end);
			const equals = field.indexOf("=");
			yield equals < 0
				? [decode(field), ""]
				: [decode(field.slice(0, equals)), decode(field.slice(equals + 1))];
		}
		start = end + 1;
	}
}

export async function parseRequestForm(text: string, contentType: string, encoded: boolean) {
	const entries = encoded
		? urlEncoded(text)
		: (await new Response(text, { headers: { "Content-Type": contentType } }).formData()).entries();
	const fields = parseFields(entries);
	if (fields === null) throw new SyntaxError("Invalid form fields");
	return Object.fromEntries(formMembers(fields));
}
