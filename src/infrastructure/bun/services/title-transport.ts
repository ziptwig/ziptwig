import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import type { TitleTransport } from "../../services/title";

const MAX_PENDING_DNS = 8;
let pendingDns = 0;

function isPublic(address: ipaddr.IPv4 | ipaddr.IPv6) {
	return (
		address.range() === "unicast" &&
		(address instanceof ipaddr.IPv4 || (address.parts[0] & 0xe000) === 0x2000)
	);
}

export function createBunTitleTransport(allowLoopback = false): TitleTransport {
	return (url, options) => fetchTitleOnBun(url, options, allowLoopback);
}

async function fetchTitleOnBun(
	url: URL,
	options: Parameters<TitleTransport>[1],
	allowLoopback: boolean,
) {
	const { signal } = options;
	signal.throwIfAborted();
	const hostname = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
	const direct = {
		...options,
		proxy: false,
		keepalive: false,
		tls: { rejectUnauthorized: true },
	} as const;
	if (ipaddr.isValid(hostname)) {
		// Never permit local network access through a DNS name or a non-loopback
		// literal. The opt-in is only for exact, separately allowlisted fixtures.
		const loopbackFixture = allowLoopback && (hostname === "127.0.0.1" || hostname === "::1");
		if (loopbackFixture || isPublic(ipaddr.process(hostname))) {
			return fetch(url, direct);
		}
		return null;
	}

	// The OS lookup can keep running after the request deadline. Hold its
	// budget until it actually finishes rather than piling up timed-out work.
	if (pendingDns >= MAX_PENDING_DNS) return null;
	pendingDns++;
	const answers = lookup(hostname, { all: true }).finally(() => {
		pendingDns--;
	});
	const cancelled = Promise.withResolvers<never>();
	const onAbort = () => cancelled.reject(signal.reason);
	signal.addEventListener("abort", onAbort, { once: true });
	const addresses = await Promise.race([answers, cancelled.promise]).finally(() =>
		signal.removeEventListener("abort", onAbort),
	);
	const pinned = new URL(url);
	const request = {
		...direct,
		headers: { ...options.headers, Host: url.host },
		tls: { ...direct.tls, serverName: hostname },
	};
	for (const answer of addresses) {
		signal.throwIfAborted();
		const address = ipaddr.process(answer.address);
		if (!isPublic(address)) continue;
		// Connect to the checked address without a second DNS lookup. Keep
		// the original Host and TLS name for routing and certificate checks.
		pinned.hostname = address instanceof ipaddr.IPv6 ? `[${address.toString()}]` : address.toString();
		try {
			return await fetch(pinned, request);
		} catch {
			// Another vetted address for the same origin may be reachable.
		}
	}
	return null;
}
