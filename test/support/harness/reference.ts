export const image = "shlinkio/shlink:5.2.1";
export const digest =
	"shlinkio/shlink@sha256:541d6ac3d3465e82588b716a48b3aa0d43ae5fec7c8b01ec78e8b185bef651f1";
export const interrupted = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => interrupted.abort(new Error(signal)));
}

async function docker(...args: string[]) {
	const child = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "inherit" });
	const [status, stdout] = await Promise.all([child.exited, child.stdout.text()]);
	if (status !== 0) throw new Error(`docker ${args[0]} exited with status ${status}`);
	return stdout.trim();
}

async function waitForHealth(base: URL, mount: string) {
	const deadline = Date.now() + 30_000;
	let lastError: unknown;
	while (Date.now() < deadline) {
		interrupted.signal.throwIfAborted();
		try {
			const response = await fetch(new URL(`${mount}/rest/health`, base), {
				redirect: "manual",
				proxy: false,
				signal: AbortSignal.timeout(1000),
			});
			const body = await response.text();
			if (response.ok) return;
			lastError = `${response.status} ${body}`;
		} catch (error) {
			// Docker publishes the port before Shlink has initialized SQLite and started HTTP.
			lastError = error;
		}
		await Bun.sleep(200);
	}
	throw new Error(`Shlink did not become ready: ${lastError}`);
}
const host = await docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
if (!host.startsWith("unix://")) throw new Error("Comparison requires a local Docker socket");
export const localDocker = (...args: string[]) => docker("--host", host, ...args);

export async function issue(container: string, name: string, ...flags: string[]) {
	const response = await localDocker(
		"exec",
		container,
		"shlink",
		"api-key:generate",
		"--no-ansi",
		"--name",
		name,
		...flags,
	);
	const key = response.match(/\b[a-f0-9-]{36}\b/i)?.[0];
	if (!key) throw new Error(`Missing reference credential: ${name}`);
	return key;
}

export async function withReference<T>(
	apiKey: string,
	options: string[],
	fn: (base: URL, container: string) => Promise<T>,
) {
	const container = await localDocker(
		"run",
		"--pull=never",
		"--rm",
		"-d",
		"-p",
		"127.0.0.1::8080",
		"-e",
		"DEFAULT_DOMAIN=go.test",
		"-e",
		"IS_HTTPS_ENABLED=true",
		"-e",
		`INITIAL_API_KEY=${apiKey}`,
		"-e",
		"WEB_WORKER_NUM=1",
		"-e",
		"TASK_WORKER_NUM=1",
		...options,
		digest,
	);
	try {
		const address = await localDocker("port", container, "8080/tcp");
		if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error(`Unexpected Docker binding: ${address}`);
		const reference = new URL(`http://${address}`);
		const mount = options.find((arg) => arg.startsWith("BASE_PATH="))?.slice("BASE_PATH=".length) ?? "";
		await waitForHealth(reference, mount);
		return await fn(reference, container);
	} finally {
		await localDocker("rm", "-f", container);
	}
}
