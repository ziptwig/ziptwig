import { decode } from "html-entities";

const MAX_REDIRECTS = 15;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_HTML_BYTES = 64 * 1024;
const MAX_ACTIVE_LOOKUPS = 8;
let activeLookups = 0;
const CHARSET_PARAMETER = /;\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]+))/i;
const LATIN1 = /^(?:iso[-_]?8859[-_]?1(?::1987)?|latin-?1|l1|cp819|ibm819|csisolatin1)$/;
const ENTITY = /&(?:#(?:[0-9]+|[xX][0-9a-fA-F]+)|[a-zA-Z][a-zA-Z0-9]*);/g;
const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

function charsetParameter(contentType: string) {
	const match = CHARSET_PARAMETER.exec(contentType);
	return (match?.[1] ?? match?.[2] ?? match?.[3])?.trim() || undefined;
}

function decodeTitle(raw: string, charset: string, alreadyDecoded: boolean) {
	let title = raw;
	const label = charset.toLowerCase();
	// WHATWG TextDecoder treats ISO-8859-1 as Windows-1252; Shlink does not.
	if (!alreadyDecoded && !LATIN1.test(label)) {
		let decoder: TextDecoder;
		try {
			// The runtime validates the label; Bun's types only list known labels.
			decoder = new TextDecoder(label as ConstructorParameters<typeof TextDecoder>[0], {
				fatal: true,
				ignoreBOM: true,
			});
		} catch {
			// A declared but unsupported encoding can still contain valid UTF-8.
			decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
		}
		title = decoder.decode(Uint8Array.from(raw, (byte) => byte.charCodeAt(0)));
	}
	// Preserve Shlink's single-line matching and trim without removing NBSP.
	if (title.includes("\n")) return null;
	const trim = " \t\n\r\v\0";
	let first = 0;
	let last = title.length;
	while (first < last && trim.includes(title[first])) first++;
	while (last > first && trim.includes(title[last - 1])) last--;
	title = title.slice(first, last).replace(ENTITY, (entity) => {
		if (entity[1] !== "#") {
			return entity === "&apos;" ? entity : decode(entity, { level: "html4", scope: "strict" });
		}
		const hex = entity[2] === "x" || entity[2] === "X";
		const point = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
		// In HTML 4 PHP preserves invalid numeric references (including C0/C1
		// controls), rather than applying the HTML 5 Windows-1252 substitutions.
		return point === 9 ||
			point === 10 ||
			point === 13 ||
			(point >= 32 &&
				point <= 0x10ffff &&
				!(point >= 127 && point <= 159) &&
				!(point >= 0xd800 && point <= 0xdfff))
			? String.fromCodePoint(point)
			: entity;
	});
	// PostgreSQL text columns cannot store a literal NUL.
	if (title.includes("\0")) return null;
	return title.length <= 512 ? title : (title.match(/^.{0,512}/su)?.[0] ?? "");
}

async function readTitle(body: ReadableStream<Uint8Array>, charset?: string) {
	const reader = body.getReader();
	const encoder = new TextEncoder();
	const prefix = new Uint8Array(3);
	let prefixLength = 0;
	let sniffed = false;
	let wide: TextDecoder | undefined;
	let remaining = MAX_HTML_BYTES;
	let capture: string | undefined;
	let title: string | undefined;
	const found = Promise.withResolvers<string>();
	const finish = () => {
		if (title !== undefined && charset) found.resolve(title);
	};
	const bounded = new ReadableStream<Uint8Array>({
		async pull(controller) {
			while (remaining > 0) {
				const { value, done } = await reader.read();
				if (done) break;
				if (!value.length) continue;
				let bytes = value.subarray(0, remaining);
				remaining -= bytes.length;
				if (!sniffed) {
					const added = Math.min(prefix.length - prefixLength, bytes.length);
					prefix.set(bytes.subarray(0, added), prefixLength);
					prefixLength += added;
					if (prefixLength < prefix.length) continue;
					sniffed = true;
					const le = prefix[0] === 255 && prefix[1] === 254;
					const be = prefix[0] === 254 && prefix[1] === 255;
					const utf8 = prefix[0] === 239 && prefix[1] === 187 && prefix[2] === 191;
					let bomLength = 0;
					if (utf8) {
						charset = "utf-8";
						bomLength = 3;
					} else if (le || be || /^utf-16(?:le|be)?$/i.test(charset ?? "")) {
						const encoding =
							be || (!le && charset?.toLowerCase() === "utf-16be") ? "utf-16be" : "utf-16le";
						charset = encoding;
						wide = new TextDecoder(encoding, { fatal: true });
						bomLength = le || be ? 2 : 0;
					}
					if (bomLength < prefix.length) {
						const start = prefix.subarray(bomLength);
						const head = wide?.decode(start, { stream: true }) ?? String.fromCharCode(...start);
						controller.enqueue(encoder.encode(head));
					}
					bytes = bytes.subarray(added);
				}
				if (wide) {
					controller.enqueue(encoder.encode(wide.decode(bytes, { stream: true })));
				} else {
					// Transcode one byte to one character so the HTML tokenizer sees
					// ASCII markup and we can decode just the captured title bytes.
					for (let i = 0; i < bytes.length; i += 4096) {
						const block = bytes.subarray(i, i + 4096);
						controller.enqueue(encoder.encode(String.fromCharCode(...block)));
					}
				}
				return;
			}
			if (wide) controller.enqueue(encoder.encode(wide.decode()));
			controller.close();
		},
	});
	try {
		const result = new HTMLRewriter()
			.on("svg title, math title, template title, svg meta, math meta, template meta", {
				element(element) {
					element.remove();
				},
			})
			.on("title", {
				element(element) {
					if (element.removed || title !== undefined) return;
					capture = "";
					element.onEndTag(() => {
						title = capture;
						capture = undefined;
						finish();
					});
				},
				text(text) {
					if (capture !== undefined) capture += text.text;
				},
			})
			.on("meta", {
				element(element) {
					if (charset || element.removed) return;
					charset = element.getAttribute("charset")?.trim() || undefined;
					if (!charset && element.getAttribute("http-equiv")?.trim().toLowerCase() === "content-type") {
						charset = charsetParameter(element.getAttribute("content") ?? "");
					}
					finish();
				},
			})
			.transform(new Response(bounded, { headers: { "Content-Type": "text/html; charset=UTF-8" } }));
		if (!result.body) return null;
		const raw = await Promise.race([
			found.promise,
			result.body.pipeTo(new WritableStream()).then(() => null),
		]);
		return raw !== null && charset ? decodeTitle(raw, charset, Boolean(wide)) : null;
	} finally {
		void reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}

export type TitleTransport = (
	url: URL,
	options: {
		redirect: "manual";
		credentials: "omit";
		headers: Record<string, string>;
		signal: AbortSignal;
	},
) => Promise<Response | null>;

export async function resolveTitle(
	destination: string,
	allowedOrigins: string,
	// Deployed Workers' global fetch blocks non-public DNS targets and IP literals.
	transport: TitleTransport = fetch,
): Promise<string | null> {
	// A burst of link writes must not turn title resolution into an unbounded
	// queue of outbound work. Saturated writes save without enrichment.
	if (activeLookups >= MAX_ACTIVE_LOOKUPS) return null;
	const allowed = new Set<string>();
	for (const item of allowedOrigins.split(",")) {
		const origin = item.trim();
		if (!/^https?:\/\/[^/?#\\]+\/?$/i.test(origin)) continue;
		const url = URL.parse(origin);
		if (url && !url.username && !url.password) allowed.add(url.origin);
	}

	let url = URL.parse(destination);
	const options = {
		redirect: "manual",
		credentials: "omit",
		headers: { "User-Agent": USER_AGENT },
		signal: AbortSignal.timeout(3_000),
	} as const;
	activeLookups++;
	try {
		for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
			if (
				!url ||
				(url.protocol !== "http:" && url.protocol !== "https:") ||
				url.username ||
				url.password ||
				!allowed.has(url.origin)
			) {
				return null;
			}
			const response = await transport(url, options);
			if (!response) return null;
			const contentType = response.headers.get("Content-Type") ?? "";
			if (response.ok && response.body && /^text\/html\s*(?:;|$)/i.test(contentType)) {
				return await readTitle(response.body, charsetParameter(contentType));
			}
			void response.body?.cancel().catch(() => {});
			const location = response.headers.get("Location");
			if (!location || !REDIRECT_STATUS_CODES.has(response.status)) return null;
			url = URL.parse(location, url.href);
		}
	} catch {
		// The link write succeeds even if the request, body, or charset fails.
	} finally {
		activeLookups--;
	}
	return null;
}
