import { expect, it } from "bun:test";
import { resolveTitle } from "../../../src/infrastructure/services/title";

const origin = "https://pages.test";

it("decodes a legacy charset and finishes at a title split across chunks of an open stream", async () => {
	const encoder = new TextEncoder();
	const body = new ReadableStream({
		start(controller) {
			controller.enqueue(Uint8Array.of(...encoder.encode("<title>Caf"), 0xe9));
			controller.enqueue(encoder.encode("</ti"));
			controller.enqueue(encoder.encode("tle>"));
		},
	});
	const title = await resolveTitle(
		origin,
		origin,
		async () => new Response(body, { headers: { "Content-Type": "text/html; charset=iso-8859-1" } }),
	);
	expect(title).toBe("Café");
}, 2500);

function document(path: string) {
	const bytes = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
	switch (path) {
		case "/markup":
			return new Response(
				`<!--<title>Comment</title>--><script>const text = '<title>Script</title>';</script>` +
					`<svg><title>SVG</title></svg><template><title>Template</title></template>` +
					`<titlecase>Not a title</title><TITLE data-x="1>0">  Real &amp; &copy;  </TITLE >`,
				{ headers: { "Content-Type": "text/html; charset=UTF-8" } },
			);
		case "/latin1":
			return new Response(bytes(`<meta charset=windows-1252><title>Caf\xe9 \x80</title>`), {
				headers: { "Content-Type": 'text/html; charset="ISO-8859-1"' },
			});
		case "/late-meta":
			return new Response(
				bytes(
					`<title>Caf\xe9 \x80</title><meta content="text/html; charset=windows-1252" http-equiv=Content-Type>`,
				),
				{ headers: { "Content-Type": "text/html" } },
			);
		case "/bom":
			return new Response("\ufeff<title>Unicode 🚀</title>", {
				headers: { "Content-Type": "text/html" },
			});
		case "/wide": {
			const source = "\ufeff<TITLE>Unicode 🚀</TITLE>";
			const bytes = new Uint8Array(source.length * 2);
			const view = new DataView(bytes.buffer);
			for (let i = 0; i < source.length; i++) view.setUint16(i * 2, source.charCodeAt(i));
			return new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(bytes.subarray(0, 1));
						controller.enqueue(bytes.subarray(1, 25));
						controller.enqueue(bytes.subarray(25));
						controller.close();
					},
				}),
				{ headers: { "Content-Type": "text/html" } },
			);
		}
		case "/malformed":
			return new Response("<title>Never closed", {
				headers: { "Content-Type": "text/html; charset=UTF-8" },
			});
		default:
			return new Response("<title> &nbsp;&apos; &#x80; &#0; &amp;amp; &#x1F680; &copy </title>", {
				headers: { "Content-Type": "text/html; charset=UTF-8" },
			});
	}
}

it.each([
	["/markup", "Real & ©"],
	["/latin1", "Café \u0080"],
	["/late-meta", "Café €"],
	["/bom", "Unicode 🚀"],
	["/wide", "Unicode 🚀"],
	["/malformed", null],
	["/entities", "\u00a0&apos; &#x80; &#0; &amp; 🚀 &copy"],
] as const)(
	"reads the title for %s with the applicable markup and charset rules",
	async (path, title) => {
		expect(await resolveTitle(`${origin}${path}`, origin, async (url) => document(url.pathname))).toBe(
			title,
		);
	},
);
