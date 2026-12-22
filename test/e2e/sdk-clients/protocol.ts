import { equal, ok } from "node:assert/strict";
import { StringDecoder } from "node:string_decoder";

export const originalUrl = "https://destination.invalid/before";
export const updatedUrl = "https://destination.invalid/after";
export const checks = [
	"create",
	"read",
	"filtered-list",
	"duplicate-slug",
	"invalid-key",
	"update",
	"persisted-update",
	"delete",
	"read-after-delete",
	"list-after-delete",
] as const;

export type Reply = { status: number; statusText: string; contentType: string | null; body: string };

export function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function* frames(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
	let buffer = "";
	const decoder = new StringDecoder("utf8");
	for await (const chunk of stream) {
		buffer += decoder.write(chunk);
		for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
			ok(end <= 65_536, "Oversize SDK relay frame");
			const line = buffer.slice(0, end);
			buffer = buffer.slice(end + 1);
			yield JSON.parse(line) as unknown;
		}
		ok(buffer.length <= 65_536, "Oversize SDK relay frame");
	}
	buffer += decoder.end();
	equal(buffer, "", "Truncated SDK relay frame");
}
