import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, localDocker, withReference } from "../../support/harness/reference";
import { type Brand, problemType } from "../../support/identity";
import type { ClientName } from "./packages";
import { fetchPackages, releases } from "./packages";
import type { Reply } from "./protocol";
import { checks, frames, originalUrl, record, updatedUrl } from "./protocol";

const runtime =
	"docker.io/oven/bun@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d";

type Observation = { method: string; path: string; status: number };

// The SDK has no network interface except its own loopback. Its HTTP listener
// relays through stdio to exactly one disposable service, not to arbitrary URLs.
async function relayRequest(
	frame: Record<string, unknown>,
	base: URL,
	version: string,
	slug: string,
	key: string,
	rejectedKey: string,
	signal: AbortSignal,
) {
	const { method, path, body, accept, contentType, key: credential } = frame;
	ok(method === "GET" || method === "POST" || method === "PATCH" || method === "DELETE");
	ok(typeof path === "string" && path.startsWith("/rest/"));
	const collection = `/rest/${version}/short-urls`;
	const url = new URL(path, base);
	const list = url.pathname === collection;
	equal(url.origin, base.origin, "SDK requested a non-fixture origin");
	ok(
		list
			? method === "GET" || method === "POST"
			: url.pathname === `${collection}/${slug}` && method !== "POST",
	);
	for (const [name, value] of url.searchParams) {
		ok(
			(method === "GET" &&
				list &&
				((name === "searchTerm" && (value === slug || value === `not-${slug}`)) ||
					(name === "page" && value === "1") ||
					(name === "itemsPerPage" && value === "10"))) ||
				(method === "DELETE" && name === "domain" && value === "null"),
			"Unexpected SDK fixture query",
		);
	}
	ok(credential === key || credential === rejectedKey, "Unexpected fixture credential");
	ok(typeof body === "string" && (accept === null || typeof accept === "string"));
	ok(contentType === null || typeof contentType === "string");
	if (method === "POST" || method === "PATCH") {
		// Do not let the isolated code use Shlink as an outbound URL fetcher.
		const data: unknown = JSON.parse(body);
		ok(record(data));
		equal(data.longUrl, method === "POST" ? originalUrl : updatedUrl);
		equal(data.validateUrl, false);
		for (const field of Object.keys(data)) {
			ok(
				["longUrl", "validateUrl", "customSlug", "tags", "forwardQuery", "deviceLongUrls"].includes(
					field,
				),
			);
		}
		if (method === "POST") equal(data.customSlug, slug);
		if ("deviceLongUrls" in data) deepStrictEqual(data.deviceLongUrls, {});
	} else equal(body, "");

	const headers = new Headers({ "X-Api-Key": credential });
	if (accept !== null) headers.set("Accept", accept);
	if (contentType !== null) headers.set("Content-Type", contentType);
	const response = await fetch(url, {
		method,
		headers,
		body: body || undefined,
		proxy: false,
		redirect: "error",
		signal,
	});
	const reply: Reply = {
		status: response.status,
		statusText: response.statusText,
		contentType: response.headers.get("content-type"),
		body: await response.text(),
	};
	return { reply, observation: { method, path, status: response.status } };
}

async function runClient(
	input: string,
	setup: string,
	socket: string,
	name: ClientName,
	base: URL,
	brand: Brand,
	key: string,
	rejectedKey: string,
) {
	equal(base.hostname, "127.0.0.1", "SDK targets must be disposable loopback fixtures");
	const version = name === "shlink-client" ? "v2" : "v3";
	const slug = `sdk-journey-${version}`;
	const container = await localDocker(
		"create",
		"--pull=never",
		"-i",
		"--network=none",
		"--ipc=none",
		"--read-only",
		"--cap-drop=ALL",
		"--security-opt=no-new-privileges",
		"--user=1000:1000",
		"--memory=256m",
		"--pids-limit=64",
		"--cpus=1",
		"--log-driver=none",
		"--tmpfs",
		"/tmp:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000,mode=0700",
		"--mount",
		`type=bind,source=${input},target=/input,readonly`,
		"--workdir=/tmp",
		"--entrypoint=/bin/sh",
		runtime,
		"-ec",
		`${setup}\ncp /input/*.ts .\nexec /usr/local/bin/bun --no-env-file journey.ts "$@"`,
		"sdk-journey",
		name,
		slug,
		key,
		rejectedKey,
		problemType(brand, ""),
	);
	try {
		const signal = AbortSignal.any([interrupted.signal, AbortSignal.timeout(25_000)]);
		const child = Bun.spawn(["docker", "--host", socket, "start", "-a", "-i", container], {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "inherit",
			signal,
		});
		const observations: Observation[] = [];
		let passed = false;
		for await (const frame of frames(child.stdout)) {
			ok(!passed && record(frame), "Invalid SDK runner frame");
			if (frame.kind === "passed") {
				passed = true;
				child.stdin.end();
				continue;
			}
			ok(frame.kind === "request" && observations.length < 20, "Unexpected SDK runner request");
			const { reply, observation } = await relayRequest(
				frame,
				base,
				version,
				slug,
				key,
				rejectedKey,
				signal,
			);
			observations.push(observation);
			child.stdin.write(`${JSON.stringify(reply)}\n`);
			await child.stdin.flush();
		}
		equal(await child.exited, 0, `${name} exited unsuccessfully`);
		ok(passed && observations.length >= checks.length, `${name} did not complete its lifecycle`);
		return observations;
	} finally {
		await localDocker("rm", "-f", container);
	}
}

export async function compareSdkClients() {
	const socket = await localDocker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
	ok(socket.startsWith("unix://"), "SDK comparison requires a local Docker socket");
	await localDocker("image", "inspect", "--format", "{{.Id}}", runtime).catch((cause: unknown) => {
		throw new Error(`Load the SDK sandbox image first: docker pull ${runtime}`, { cause });
	});
	const cwd = await mkdtemp(join(tmpdir(), "ziptwig-sdk-"));
	try {
		const input = join(cwd, "input");
		const sqlite = join(cwd, "sqlite");
		await mkdir(input);
		await mkdir(sqlite);
		for (const file of ["journey.ts", "protocol.ts"]) {
			await Bun.write(join(input, file), Bun.file(join(import.meta.dir, file)));
		}
		const setup = await fetchPackages(input);
		const key = crypto.randomUUID();
		const rejectedKey = crypto.randomUUID();
		return await withReference(key, ["-e", "AUTO_RESOLVE_TITLES=false"], (reference) =>
			withServer(
				sqlite,
				{
					API_KEY: key,
					AUTO_RESOLVE_TITLES: "false",
					DEFAULT_ORIGIN: "https://go.test",
					SQLITE_PATH: "sdk.sqlite",
					PORT: "0",
					PATH: "",
				},
				async (native) => {
					const results = [];
					for (const name of Object.keys(releases) as ClientName[]) {
						const upstream = await runClient(
							input,
							setup,
							socket,
							name,
							reference,
							"Shlink",
							key,
							rejectedKey,
						);
						const local = await runClient(
							input,
							setup,
							socket,
							name,
							native,
							"ZipTwig",
							key,
							rejectedKey,
						);
						deepStrictEqual(local, upstream, `${name} HTTP lifecycle differs from Shlink`);
						results.push({
							name,
							version: releases[name],
							checks,
							requests: local,
							...(name === "shlink.ts"
								? {
										limitations: [
											"setLongUrl forces URL validation; the offline journey uses the SDK api method for PATCH",
											"delete adds domain=null and gets a 404 for default-domain links; the SDK api method deletes successfully",
										],
									}
								: {}),
						});
					}
					return results;
				},
			),
		);
	} finally {
		await rm(cwd, { force: true, recursive: true });
	}
}

if (import.meta.main) console.log(JSON.stringify(await compareSdkClients(), null, 2));
