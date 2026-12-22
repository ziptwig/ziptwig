import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { timingSafeEqual } from "hono/utils/buffer";
import { getPath } from "hono/utils/url";
import { authenticateKey } from "../../application/identity/authenticate";
import { credentials } from "../../domain/identity/access";
import { corsOrigin } from "../../domain/shared/deployment";
import { hasDefaultDomain } from "../../infrastructure/database/connection";
import { healthIdentity, problemType } from "../../runtime/identity";
import type { Env } from "../../runtime/settings";
import { mercureInfo } from "./events/mercure";
import { links } from "./links/handlers";
import { redirect } from "./redirects/handler";
import { rules } from "./redirects/rules";
import { reports } from "./reports/dispatcher";
import { type Context, problem } from "./shared/context";
import { ApiProblem } from "./shared/problem";

type Runtime = Env & { execution?: Pick<ExecutionContext, "waitUntil"> };
const app = new Hono<{ Bindings: Runtime }>({
	getPath: (request, options) => getPath(request).slice(options?.env?.BASE_PATH.length ?? 0) || "/",
});
type Handler = (context: Context) => Promise<Response>;

async function health({ db }: Context) {
	let pass = false;
	try {
		pass = await hasDefaultDomain(db);
	} catch {
		// Discovery must still return a health document if the binding or schema is unavailable.
	}
	return Response.json(
		{
			status: pass ? "pass" : "fail",
			...healthIdentity,
		},
		{ status: pass ? 200 : 503, headers: { "content-type": "application/health+json" } },
	);
}

// PHP strips leading spaces, truncates at NUL and treats brackets as arrays.
// Recognize those spellings for denial and redaction, never for authorization.
const credentialName = /^ *apiKey(?:$|\[|\0)/;

async function authenticate(c: Context) {
	const single = c.path === "/short-urls/shorten" && c.method === "GET";
	// Never let an intermediary and the application choose different credentials.
	let key: string | null;
	if (single) {
		key = null;
		for (const [name, value] of c.url.searchParams) {
			if (credentialName.test(name) && (name !== "apiKey" || key !== null))
				problem(
					401,
					"invalid-api-key",
					"Invalid API key",
					"Provided API key does not exist or is invalid.",
				);
			if (name === "apiKey") key = value;
		}
	} else key = c.request.headers.get("X-Api-Key");
	if (!key) {
		problem(
			401,
			"missing-authentication",
			"Invalid authorization",
			single
				? 'Expected authentication to be provided in "apiKey" query param'
				: 'Expected one of the following authentication headers, ["X-Api-Key"], but none were provided',
			single ? { param: "apiKey" } : { expectedHeaders: ["X-Api-Key"] },
		);
	}
	const extra = c.env.API_KEYS;
	const keys =
		typeof extra === "string" ? credentials(extra, c.env.API_KEY, c.env.API_KEY_NAME, c.origin) : extra;
	const findManagedApiKey = c.env.findManagedApiKey;
	const principal = await authenticateKey(
		c.env.API_KEY,
		c.env.API_KEY_NAME,
		keys,
		(secret) => timingSafeEqual(key, secret),
		Date.now(),
		findManagedApiKey && (() => findManagedApiKey(key)),
	);
	if (!principal) {
		problem(401, "invalid-api-key", "Invalid API key", "Provided API key does not exist or is invalid.");
	}
	c.keyName = principal.keyName;
	c.managedKeyId = principal.managedKeyId;
	c.scope = principal.scope;
}

// PHP keeps the final scalar value. Limit this to report filters: credentials,
// resource identities, array parameters and public redirect queries stay untouched.
const reportFilters = new Set([
	"page",
	"itemsPerPage",
	"searchTerm",
	"orderBy",
	"startDate",
	"endDate",
	"type",
	"tagsMode",
	"excludeTagsMode",
	"excludeMaxVisitsReached",
	"excludePastValidUntil",
	"excludeBots",
	"apiKeyName",
]);

function normalizeFilters(query: URLSearchParams) {
	const last = new Map<string, string>();
	for (const [raw, value] of query) {
		const name = raw.startsWith(" ") ? raw.replace(/^ +/, "") : raw;
		if (reportFilters.has(name)) last.set(name, value);
	}
	for (const [name, value] of last) {
		if (query.get(name) !== value) query.set(name, value);
	}
}

function context(request: Request, env: Runtime, rest: boolean): Context {
	const url = new URL(request.url);
	const origin = env.DEFAULT_ORIGIN ? new URL(env.DEFAULT_ORIGIN) : url;
	let path: string;
	try {
		path = decodeURIComponent(url.pathname.slice(env.BASE_PATH.length)) || "/";
	} catch {
		problem(400, "invalid-data", "Invalid data", "Provided data is not valid", {
			invalidElements: ["path"],
		});
	}
	if (rest && request.method === "GET" && /&|^\?(?:\+|%20)/.test(url.search))
		normalizeFilters(url.searchParams);
	return {
		request,
		url,
		env,
		execution: env.execution,
		db: env.DB,
		method: request.method === "HEAD" ? "GET" : request.method,
		path: rest ? path.replace(/^\/rest(?:\/v[123])?\//, "/") : path,
		origin: origin.origin,
		domain: origin.host,
		scope: {},
		keyName: null,
	};
}

function register(path: string, allow: string, handler: Handler) {
	const route = `/rest/:version{v[123]}${path}`;
	const paths = handler === health ? [route, "/rest/health"] : [route];
	app.on(allow.split(","), paths, async (h) => {
		const c = context(h.req.raw, h.env, true);
		if (handler !== health) await authenticate(c);
		return handler(c);
	});
	app.on("OPTIONS", paths, (h) => {
		const headers = new Headers({ Allow: allow });
		if (h.req.header("Origin")) {
			headers.set("Access-Control-Allow-Methods", allow);
			headers.set("Access-Control-Allow-Headers", h.req.header("Access-Control-Request-Headers") ?? "");
			headers.set("Access-Control-Max-Age", h.env.CORS_MAX_AGE);
		}
		return new Response(null, { status: 204, headers });
	});
}

register("/health", "GET", health);
register("/short-urls", "GET,POST", links);
register("/short-urls/:code{.+}/redirect-rules", "GET,POST,PATCH", rules);
register("/short-urls/:code{.+}/visits", "GET,DELETE", reports);
register("/short-urls/:code{.+}", "GET,DELETE,PATCH", links);
register("/tags", "GET,DELETE,PUT", reports);
register("/tags/stats", "GET", reports);
register("/tags/:tag/visits", "GET", reports);
register("/domains", "GET", reports);
register("/domains/redirects", "PATCH", reports);
register("/domains/:domain/visits", "GET", reports);
register("/visits", "GET", reports);
register("/visits/orphan", "GET,DELETE", reports);
register("/visits/non-orphan", "GET", reports);
register("/mercure-info", "GET", mercureInfo);
app.all("/rest/*", (h) => {
	const url = new URL(h.req.url);
	url.pathname = url.pathname.slice(h.env.BASE_PATH.length + "/rest".length);
	for (const name of url.searchParams.keys()) {
		if (credentialName.test(name)) {
			url.search = "";
			break;
		}
	}
	return problem(404, "not-found", "Not Found", `Cannot ${h.req.method} ${url.href}!`);
});
app.all("*", (h) => redirect(context(h.req.raw, h.env, false)));
app.onError((error, h) => {
	if (error instanceof ApiProblem) return error.response(h.req.header("Accept"));
	if (error instanceof HTTPException) return error.getResponse();
	// Never log a request URL, key, destination or SQL bindings.
	console.error("Request failed", error.name);
	return Response.json(
		{
			title: "Internal Server Error",
			type: problemType("internal-server-error"),
			status: 500,
			detail: "An unknown error occurred.",
		},
		{ status: 500, headers: { "content-type": "application/problem+json" } },
	);
});

export default {
	async fetch(request: Request, env: Env, execution?: Runtime["execution"]): Promise<Response> {
		// Check the original path before Hono decodes it. Never route or track
		// a request to a sibling mount, even through a public fallback.
		if (env.BASE_PATH) {
			const path = new URL(request.url).pathname;
			if (path !== env.BASE_PATH && !path.startsWith(`${env.BASE_PATH}/`))
				return new Response(null, { status: 404 });
		}
		const response = await app.fetch(
			request,
			execution && (env.MERCURE_PUBLIC_HUB_URL || env.brokers?.length || env.trackPage)
				? { ...env, execution }
				: env,
		);
		response.headers.set("X-Request-Id", request.headers.get("X-Request-Id") || crypto.randomUUID());
		if (env.CORS_ALLOW_ORIGIN !== "*") response.headers.append("Vary", "Origin");
		const origin = request.headers.get("Origin");
		// The reference's generic text error handler runs outside API CORS.
		if (origin && (response.ok || !response.headers.get("Content-Type")?.startsWith("text/plain"))) {
			const credentials = env.CORS_ALLOW_CREDENTIALS === "true";
			const allowed = corsOrigin(env.CORS_ALLOW_ORIGIN, origin, credentials);
			if (allowed) response.headers.set("Access-Control-Allow-Origin", allowed);
			if (credentials && env.CORS_ALLOW_ORIGIN !== "*" && env.CORS_ALLOW_ORIGIN !== "<origin>")
				response.headers.set("Access-Control-Allow-Credentials", "true");
		}
		return response;
	},
} satisfies ExportedHandler<Env>;
