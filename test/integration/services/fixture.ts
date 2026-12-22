import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { interrupted, localDocker } from "../../support/harness/reference";

const hubImage =
	"dunglas/mercure:v1.1.9@sha256:c897b2a65b8069a0fdd1c2c6b28da3fc027bf161fa32caafb07ce77514d9d30b";
const hostname = "fixture.test";
const httpPort = 8081;
const httpsPort = 8443;
export const hubPath = "/.well-known/mercure";

const certConfig = `[req]
distinguished_name = dn
[dn]
[ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
[server]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:${hostname},DNS:localhost,IP:127.0.0.1
`;

const caddyfile = (version: "stable" | "legacy", privateHub: boolean) => `{
	admin off
	auto_https off
}

http://:${httpPort} {
	header Content-Type "text/html; charset=UTF-8"
	respond /http-title "<title>  HTTP &amp; HTML  </title>"
	respond /late-title "${" ".repeat(65_536)}<title>Late</title>"
	respond 404
}

https://:${httpsPort} {
	tls /fixture/server.pem /fixture/server.key
	route {${
		privateHub
			? `
		@direct {
			host localhost
			path ${hubPath}
			method POST
		}
		respond @direct 405`
			: ""
	}
		mercure {${version === "legacy" ? "\n\t\t\tprotocol_version_compatibility 8" : ""}
			issuer Shlink {
				publisher {
					jwt {env.FIXTURE_SECRET} HS256
				}
				subscriber {
					jwt {env.FIXTURE_SECRET} HS256
				}
			}
			transport local
		}
		respond /ready 204
		redir /start /page 302
		header Content-Type "text/html; charset=UTF-8"
		respond /page "<title>  TLS &amp; &#x1f680;  </title>"
		respond /replacement "<title>Replacement</title>"
		respond 404
	}
}
`;

async function openssl(dir: string, ...args: string[]) {
	const child = Bun.spawn(["openssl", ...args], { cwd: dir, stdout: "ignore", stderr: "ignore" });
	if ((await child.exited) !== 0)
		throw new Error(`Failed to generate fixture TLS material (${args[0]})`);
}

export async function withServiceFixture(
	secret: string,
	run: (fixture: ServiceFixture) => Promise<void>,
	version: "stable" | "legacy" = "stable",
	privateHub = false,
) {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-services-"));
	try {
		await Promise.all([
			Bun.write(join(dir, "openssl.cnf"), certConfig),
			Bun.write(join(dir, "Caddyfile"), caddyfile(version, privateHub)),
			Bun.write(join(dir, "ca.ini"), "curl.cainfo=/fixture-ca.pem\nopenssl.cafile=/fixture-ca.pem\n"),
		]);
		const request = ["-newkey", "rsa:2048", "-nodes", "-config", "openssl.cnf"];
		await openssl(
			dir,
			"req",
			"-x509",
			...request,
			"-days",
			"1",
			"-extensions",
			"ca",
			"-subj",
			"/CN=ZipTwig fixture CA",
			"-keyout",
			"ca.key",
			"-out",
			"ca.pem",
		);
		await openssl(
			dir,
			"req",
			"-new",
			...request,
			"-subj",
			`/CN=${hostname}`,
			"-keyout",
			"server.key",
			"-out",
			"server.csr",
		);
		await openssl(
			dir,
			"x509",
			"-req",
			"-in",
			"server.csr",
			"-CA",
			"ca.pem",
			"-CAkey",
			"ca.key",
			"-CAcreateserial",
			"-days",
			"1",
			"-sha256",
			"-extfile",
			"openssl.cnf",
			"-extensions",
			"server",
			"-out",
			"server.pem",
		);

		const mount = (name: string, destination: string) =>
			`type=bind,src=${join(dir, name)},dst=${destination},readonly`;
		// Private bridge and loopback ingress; do not masquerade container traffic onto external networks.
		const network = await localDocker(
			"network",
			"create",
			"--opt",
			"com.docker.network.bridge.enable_ip_masquerade=false",
			`ziptwig-services-${crypto.randomUUID()}`,
		);
		try {
			const container = await localDocker(
				"run",
				"--pull=never",
				"--rm",
				"-d",
				"--network",
				network,
				"--network-alias",
				hostname,
				"-p",
				`127.0.0.1::${httpPort}`,
				"-p",
				`127.0.0.1::${httpsPort}`,
				"-e",
				`FIXTURE_SECRET=${secret}`,
				"--mount",
				mount("Caddyfile", "/etc/caddy/Caddyfile"),
				"--mount",
				mount("server.pem", "/fixture/server.pem"),
				"--mount",
				mount("server.key", "/fixture/server.key"),
				hubImage,
			);
			try {
				async function localOrigin(scheme: string, port: number) {
					const address = await localDocker("port", container, `${port}/tcp`);
					if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Fixture port is not loopback-bound");
					return `${scheme}://${address}`;
				}
				const caPath = join(dir, "ca.pem");
				const fixture = {
					dir,
					caPath,
					ca: await Bun.file(caPath).text(),
					http: await localOrigin("http", httpPort),
					https: await localOrigin("https", httpsPort),
					referenceHttp: `http://${hostname}:${httpPort}`,
					referenceHttps: `https://${hostname}:${httpsPort}`,
					referenceArgs: [
						"--network",
						network,
						"--mount",
						mount("ca.pem", "/fixture-ca.pem"),
						"--mount",
						mount("ca.ini", "/usr/local/etc/php/conf.d/zz-fixture-ca.ini"),
					],
				};
				await waitForHub(fixture);
				await run(fixture);
			} finally {
				await localDocker("rm", "-f", container);
			}
		} finally {
			await localDocker("network", "rm", network);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

type ServiceFixture = {
	dir: string;
	caPath: string;
	ca: string;
	http: string;
	https: string;
	referenceHttp: string;
	referenceHttps: string;
	referenceArgs: string[];
};

async function waitForHub({ https, ca }: ServiceFixture) {
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		interrupted.signal.throwIfAborted();
		try {
			const response = await fetch(`${https}/ready`, {
				tls: { ca, rejectUnauthorized: true },
				proxy: false,
				redirect: "error",
				signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(500)]),
			});
			await response.body?.cancel();
			if (response.status === 204) return;
		} catch {
			// Docker can publish the socket before Caddy has loaded its certificate.
		}
		await Bun.sleep(100);
	}
	throw new Error("Mercure fixture did not become ready over verified TLS");
}
