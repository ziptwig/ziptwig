import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Scope } from "../../../domain/identity/access";
import type { Link } from "../../../domain/links/link";
import { authority } from "../../../domain/shared/configuration";
import { pagination, type Window } from "../../../domain/shared/pagination";
import { isRecord } from "../../../domain/shared/validation";
import type { Database } from "../../../infrastructure/database/connection";
import { findStoredLink } from "../../../infrastructure/database/links/store";
import { problemType } from "../../../runtime/identity";
import type { Env } from "../../../runtime/settings";
import { parseRequestForm } from "../request/form";
import { parseRequestJson } from "../request/json";
import type { VisitLocation } from "../visits/location";
import { ApiProblem } from "./problem";

export interface Context {
	request: Request;
	url: URL;
	path: string;
	method: string;
	db: Database;
	origin: string;
	domain: string;
	keyName: string | null;
	managedKeyId?: string;
	scope: Scope;
	env: Env;
	location?: Readonly<VisitLocation>;
	execution?: Pick<ExecutionContext, "waitUntil">;
}

export type { Link };

export function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

export function problem(
	status: ContentfulStatusCode,
	slug: string,
	title: string,
	detail: string,
	extra?: Record<string, unknown>,
): never {
	throw new ApiProblem({ ...extra, title, type: problemType(slug), status, detail });
}

export function invalid(...fields: (string | number)[]): never {
	problem(400, "invalid-data", "Invalid data", "Provided data is not valid", {
		invalidElements: fields,
	});
}

export function internalError(): never {
	problem(500, "internal-server-error", "Internal Server Error", "An unknown error occurred.");
}

export async function body(c: Context): Promise<Record<string, unknown>> {
	const reader = c.request.body?.getReader();
	if (!reader) return {};
	const contentType = c.request.headers.get("Content-Type") ?? "";
	const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
	const encoded = mediaType === "application/x-www-form-urlencoded";
	const multipart = mediaType === "multipart/form-data";
	const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
	let text = "";
	let size = 0;
	let value: unknown;
	try {
		while (true) {
			const { done, value: chunk } = await reader.read();
			if (done) break;
			size += chunk.byteLength;
			if (size > 2_000_000) {
				await reader.cancel();
				problem(413, "payload-too-large", "Payload Too Large", "Request exceeds the storage limit.");
			}
			text += decoder.decode(chunk, { stream: true });
		}
		text += decoder.decode();
		if (!text) return {};
		if (encoded || multipart) return await parseRequestForm(text, contentType, encoded);
		if (text === "0") return {};
		value = parseRequestJson(text);
	} catch (error) {
		if (!(error instanceof SyntaxError || error instanceof TypeError || error instanceof URIError))
			throw error;
		problem(
			400,
			"malformed-request-body",
			"Malformed request body",
			encoded || multipart
				? "Provided request does not contain valid form data."
				: "Provided request does not contain a valid JSON body.",
		);
	}
	if (Array.isArray(value)) return {};
	return isRecord(value) ? value : internalError();
}

export function domainKey(c: Context, value: unknown) {
	if (value === c.domain) return "";
	const domain = authority(c.origin, value);
	// A configured origin can also be an IP address or a non-public hostname.
	if (domain === null && typeof value === "string" && /^[\x21-\x7e]+$/.test(value)) {
		const host = value.toLowerCase();
		const origin = new URL(c.origin);
		const port = origin.protocol === "https:" ? 443 : 80;
		if (host === c.domain || (!origin.port && host === `${c.domain}:${port}`)) return "";
	}
	return domain === c.domain ? "" : domain;
}

export function missingLink(code: string, domain?: string): never {
	problem(
		404,
		"short-url-not-found",
		"Short URL not found",
		`No URL found with short code "${code}"${domain === undefined ? "" : ` for domain "${domain}"`}`,
		{ shortCode: code, ...(domain !== undefined && { domain }) },
	);
}

export function linkDomain(c: Context, code: string) {
	const supplied = c.url.searchParams.get("domain");
	if (supplied === null) return "";
	return domainKey(c, supplied) ?? missingLink(code, supplied);
}

export async function getLink(c: Context, code: string): Promise<Link> {
	const domain = linkDomain(c, code);
	const link = await findStoredLink(c.db, domain, code, c.scope);
	return link ?? missingLink(code, domain || undefined);
}

export function normalizeTag(name: string): string {
	return name.trim().toLowerCase().replaceAll(" ", "-");
}

export function summary(total: number, bots: number) {
	return { total, nonBots: total - bots, bots };
}

export function flag(value: unknown): boolean {
	return /^(true|1|on|yes)$/i.test(String(value));
}

export function defaultRedirects({ env }: Context) {
	return {
		baseUrlRedirect: env.DEFAULT_BASE_URL_REDIRECT || null,
		regular404Redirect: env.DEFAULT_REGULAR_404_REDIRECT || null,
		invalidShortUrlRedirect: env.DEFAULT_INVALID_SHORT_URL_REDIRECT || null,
	};
}

function pageInteger(value: string, strict: boolean): number {
	if (/^\d+$/.test(value)) return Number(value);
	if (!strict) return Number.NaN;
	const signed = /^[ \t\n\r\v\f]*([+-]?(?:0|[1-9]\d*))[ \t\n\r\v\f]*$/.exec(value);
	return signed ? Number(signed[1]) : Number.NaN;
}

export function pageWindow(c: Context, defaultSize = -1): Window {
	const query = c.url.searchParams;
	const strict = c.path === "/short-urls";
	const errors = [];
	const page = pageInteger(query.get("page") ?? "1", strict);
	const items = pageInteger(query.get("itemsPerPage") ?? String(defaultSize), strict);
	const validPage = Number.isSafeInteger(page) && page > 0;
	const validSize = Number.isSafeInteger(items) && items > 0;
	if (strict && !validPage) errors.push("page");
	if (strict && !validSize && items !== -1) errors.push("itemsPerPage");
	if (errors.length) invalid(...errors);
	const currentPage = validPage ? page : 1;
	const size = validSize ? items : null;
	const offset = (currentPage - 1) * (size ?? 0);
	if (!Number.isSafeInteger(offset)) invalid("page");
	return { currentPage, size, offset };
}

function metadata(window: Window, total: number, items: number) {
	// Shlink returns an internal server error for out-of-range pages.
	return pagination(window, total, items) ?? internalError();
}

export function page<T>(window: Window, { data, total }: { data: T[]; total: number }) {
	return { data, pagination: metadata(window, total, data.length) };
}

// Fetch the next batch only when the HTTP consumer has drained the previous one.
export function streamPage<T extends { id: number | string }>(
	window: Window,
	{
		data,
		total,
		chunk,
		next,
	}: {
		data: T[];
		total: number;
		chunk: number;
		next: (cursor: T["id"], limit: number) => Promise<T[]>;
	},
	key: string,
	serialize: (row: T) => unknown,
) {
	const size = Math.min(window.size ?? total, Math.max(0, total - window.offset));
	const info = metadata(window, total, size);
	if (data.length === size) return json({ [key]: { data: data.map(serialize), pagination: info } });
	const encoder = new TextEncoder();
	let cursor: T["id"] | null = null;
	let emitted = 0;
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const rows = cursor === null ? data : await next(cursor, Math.min(chunk, size - emitted));
			let body = cursor === null ? `{${JSON.stringify(key)}:{"data":[` : "";
			for (const row of rows) {
				if (emitted++) body += ",";
				body += JSON.stringify(serialize(row));
				cursor = row.id;
			}
			const done = emitted >= size || rows.length < chunk;
			if (done) body += `],"pagination":${JSON.stringify({ ...info, itemsInCurrentPage: emitted })}}}`;
			controller.enqueue(encoder.encode(body));
			if (done) controller.close();
		},
	});
	return new Response(stream, { headers: { "Content-Type": "application/json" } });
}
