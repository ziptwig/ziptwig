// The reference negotiates four priorities independently. An exact match
// overrides a wildcard, and a repeated range keeps its first quality.
const formats = ["json", "*+json", "xml", "*+xml"];
function representation(accept: string | undefined) {
	if (!accept || accept === "*/*" || accept === "application/json") return "json";
	const scores = [-1, -1, -1, -1];
	const qualities = [-Infinity, -Infinity, -Infinity, -Infinity];
	for (const range of accept.toLowerCase().split(",")) {
		const [media, ...params] = range.split(";");
		const [type, subtype, extra] = (media.trim() === "*" ? "*/*" : media.trim()).split("/");
		if (!subtype || extra !== undefined || (type !== "application" && type !== "*")) continue;
		let quality = 1;
		let supported = true;
		for (const param of params) {
			const [name, value, rest] = param.split("=");
			if (value === undefined || rest !== undefined) continue;
			if (name.trim() !== "q") {
				supported = false;
				break;
			}
			quality = Number.parseFloat(value.trim().replace(/^"/, "")) || 0;
		}
		if (!supported) continue;
		const plus = subtype.indexOf("+");
		const suffix = plus < 0 ? "" : subtype.slice(plus + 1);
		for (const [i, format] of formats.entries()) {
			let score = type === "*" ? 0 : 100;
			if (subtype === format) score += 10;
			else if (subtype !== "*") {
				if (!format.startsWith("*+") || (suffix !== "*" && suffix !== format.slice(2))) continue;
				if (subtype.startsWith("*+")) score += 10;
				if (suffix !== "*") score++;
			}
			if (score <= scores[i]) continue;
			scores[i] = score;
			qualities[i] = quality;
		}
	}
	const best = Math.max(...qualities);
	if (best === -Infinity) return "text";
	return qualities.indexOf(best) < 2 ? "json" : "xml";
}

function element(name: string, value: unknown): string {
	// Never interpolate client-supplied names into XML markup. The reference
	// maps numeric array keys to the same '_' element, retaining the last.
	const key = /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name) ? name : "_";
	const text = Array.isArray(value)
		? element("_", value.at(-1))
		: String(value ?? "")
				.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
				.replaceAll("&", "&amp;")
				.replaceAll("<", "&lt;")
				.replaceAll(">", "&gt;")
				.replaceAll("\r", "&#13;");
	return text ? `<${key}>${text}</${key}>` : `<${key}/>`;
}

export class ApiProblem extends Error {
	constructor(
		private readonly payload: { title: string; type: string; status: number; detail: string },
	) {
		super(payload.title);
	}

	response(accept?: string) {
		const { status, type } = this.payload;
		switch (representation(accept)) {
			case "xml": {
				const fields = Object.entries(this.payload)
					.map(([name, value]) => element(name, value))
					.join("");
				return new Response(
					`<?xml version="1.0" encoding="UTF-8"?>\n<problem xmlns="urn:ietf:rfc:7807">${fields}</problem>\n`,
					{
						status,
						headers: { "Content-Type": "application/problem+xml" },
					},
				);
			}
			case "text":
				// Never turn access denials or upload limits into generic server errors.
				return new Response("An unexpected error occurred", {
					status: type.endsWith("/invalid-data") || [401, 403, 413].includes(status) ? status : 500,
					headers: { "Content-Type": "text/plain; charset=utf-8" },
				});
			default:
				return Response.json(this.payload, {
					status,
					headers: { "Content-Type": "application/problem+json" },
				});
		}
	}
}
