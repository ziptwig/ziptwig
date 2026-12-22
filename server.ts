import { runtimeArgs } from "./src/adapters/cli/runtime-flags";
import app from "./src/adapters/http/router";
import { credentials } from "./src/domain/identity/access";
import { validateCredentials } from "./src/domain/shared/configuration";
import { basePath } from "./src/domain/shared/deployment";
import { trackingExclusions } from "./src/domain/visits/address";
import { hasManagedApiKeys, managedKeyLookup } from "./src/infrastructure/bun/database/api-keys";
import { networkDatabase, networkDialect } from "./src/infrastructure/bun/database/network";
import { localBinding, openDatabase } from "./src/infrastructure/bun/database/sqlite";
import { withMaintenanceLock } from "./src/infrastructure/bun/maintenance-lock";
import { redisQueryCache } from "./src/infrastructure/bun/query-cache";
import { rabbitPublisher } from "./src/infrastructure/bun/rabbit";
import { redisPublisher } from "./src/infrastructure/bun/redis";
import { createBunTitleTransport } from "./src/infrastructure/bun/services/title-transport";
import { liveMatomo } from "./src/infrastructure/bun/visits/live";
import { serverGeoIp } from "./src/infrastructure/bun/visits/server-geo";
import { deployment } from "./src/runtime/settings";

const args = runtimeArgs(Bun.argv);
const command = args[0];
const setup = command === "installer";
if (Bun.env.ZIPTWIG_CONFIG && (!setup || args[1] === "init")) {
	const { readConfig } = await import("./src/infrastructure/bun/installer-config");
	try {
		const settings = await readConfig(Bun.env.ZIPTWIG_CONFIG);
		for (const [name, value] of Object.entries(settings)) Bun.env[name] ??= value;
	} catch {
		console.error("Cannot load ZIPTWIG_CONFIG. Check the file, permissions and settings.");
		process.exit(1);
	}
}

const {
	API_KEY = "",
	SQLITE_PATH,
	DEFAULT_ORIGIN,
	MERCURE_JWT_SECRET,
	POSTGRES_PASSWORD_FILE,
} = Bun.env;
const port = Number(Bun.env.PORT || 8787);

if (command === "health") {
	const mount = basePath(Bun.env.BASE_PATH ?? "");
	const response = await fetch(`http://127.0.0.1:${port}${mount}/rest/health`, {
		redirect: "error",
		proxy: false,
	});
	process.exit(response.ok ? 0 : 1);
}
let { DATABASE_URL } = Bun.env;
if (POSTGRES_PASSWORD_FILE) {
	if (!DATABASE_URL) throw new Error("POSTGRES_PASSWORD_FILE requires DATABASE_URL.");
	const url = new URL(DATABASE_URL);
	if (!/^postgres(?:ql)?:$/.test(url.protocol))
		throw new Error("POSTGRES_PASSWORD_FILE requires PostgreSQL.");
	const password = (await Bun.file(POSTGRES_PASSWORD_FILE).text()).replace(/\n+$/, "");
	if (!password) throw new Error("Empty PostgreSQL password file.");
	url.password = encodeURIComponent(password);
	DATABASE_URL = url.href;
}
if (setup) {
	const { installer } = await import("./src/adapters/cli/installer");
	try {
		process.exit(await installer(args.slice(1), DATABASE_URL));
	} catch {
		console.error(
			"Installer stopped. Check database access, configuration permissions and download settings.",
		);
		process.exit(1);
	}
}
const dialect = DATABASE_URL ? networkDialect(DATABASE_URL) : undefined;
const migration =
	command === "migrate:pg"
		? { dialect: "pg", engine: "PostgreSQL" }
		: command === "migrate:mssql"
			? { dialect: "mssql", engine: "SQL Server" }
			: command === "migrate:mysql"
				? { dialect: "mysql", engine: "MySQL or MariaDB" }
				: undefined;
if (migration) {
	if (!DATABASE_URL || dialect !== migration.dialect)
		throw new Error(`${command} requires a ${migration.engine} DATABASE_URL.`);
	const db = await networkDatabase(DATABASE_URL);
	try {
		await withMaintenanceLock(Bun.env, "db:schema", () => db.migrate());
		console.info(`${dialect === "mysql" ? "MySQL" : migration.engine} migrations applied.`);
	} finally {
		await db.close();
	}
	process.exit(0);
}
if (command !== undefined) {
	const { runConsole } = await import("./src/adapters/cli/main");
	process.exit(await runConsole(args, DATABASE_URL));
}
if (API_KEY || Bun.env.API_KEYS) validateCredentials(API_KEY);
const hosted = Boolean(Bun.env.VERCEL || Bun.env.AWS_LAMBDA_FUNCTION_NAME || Bun.env.K_SERVICE);
if (hosted && dialect !== "pg")
	throw new Error("Serverless instances require a durable PostgreSQL DATABASE_URL.");
const origin = new URL(DEFAULT_ORIGIN || `http://127.0.0.1:${port}`);
if (
	(hosted && !DEFAULT_ORIGIN) ||
	!["https:", "http:"].includes(origin.protocol) ||
	origin.href !== `${origin.origin}/`
)
	throw new Error("Set DEFAULT_ORIGIN to the public HTTP(S) origin without a path.");
const settings = deployment(Bun.env);
const API_KEYS = Bun.env.API_KEYS
	? credentials(Bun.env.API_KEYS, API_KEY, settings.API_KEY_NAME, origin.origin)
	: undefined;
const trustConnectingIp = Bun.env.TRUST_CF_CONNECTING_IP === "true";
const DISABLE_TRACKING_FROM = Bun.env.DISABLE_TRACKING_FROM
	? trackingExclusions(Bun.env.DISABLE_TRACKING_FROM)
	: undefined;
const geoIp = await serverGeoIp(Bun.env);
if (!DATABASE_URL && !SQLITE_PATH) await Bun.write(".local/.gitignore", "*\n");
const poolSizes = {
	pg: Bun.env.PG_POOL_SIZE,
	mssql: Bun.env.MSSQL_POOL_SIZE,
	mysql: Bun.env.MYSQL_POOL_SIZE,
};
const DB = DATABASE_URL
	? (await networkDatabase(DATABASE_URL, Number((dialect && poolSizes[dialect]) || (hosted ? 2 : 8))))
			.store
	: localBinding(openDatabase(SQLITE_PATH || ".local/ziptwig.sqlite"));
if (!API_KEY && !(await hasManagedApiKeys(DB))) validateCredentials(API_KEY);
const env = {
	brokers: [redisPublisher(Bun.env), rabbitPublisher(Bun.env)].filter((send) => send !== undefined),
	queryCache:
		!hosted && (DB.dialect === "sqlite" || DB.dialect === "pg") ? redisQueryCache(Bun.env) : undefined,
	trackPage: liveMatomo(Bun.env),
	...settings,
	API_KEY,
	API_KEYS,
	findManagedApiKey: managedKeyLookup(DB),
	DEFAULT_ORIGIN: origin.origin,
	DISABLE_TRACKING_FROM,
	MERCURE_JWT_SECRET,
	fetchTitle: createBunTitleTransport(!hosted && Bun.env.TITLE_ALLOW_LOOPBACK === "true"),
	DB,
};
const server = Bun.serve({
	port,
	hostname: Bun.env.HOST || "127.0.0.1",
	fetch(request, server) {
		// Rules and local GeoIP must see the same trusted address. Never fall
		// back to an inbound header when there is no peer (e.g. a Unix socket).
		if (!trustConnectingIp) {
			const peer = server.requestIP(request);
			if (peer) request.headers.set("CF-Connecting-IP", peer.address);
			else request.headers.delete("CF-Connecting-IP");
		}
		if (geoIp && !new URL(request.url).pathname.startsWith(`${settings.BASE_PATH}/rest/`)) {
			const cf = geoIp(request);
			if (cf) Object.defineProperty(request, "cf", { value: cf });
		}
		return app.fetch(request, env);
	},
});
console.info("ZipTwig listening at", server.url.href);
