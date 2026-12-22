import ipaddr from "ipaddr.js";

// Shlink 5.2.1 masks dotted IPv4 addresses and discards native IPv6 when anonymizing.
export function visitAddress(ip: string | null, anonymize: boolean) {
	if (!ip || ip.includes("%") || !ipaddr.isValid(ip)) return null;
	if (!anonymize || ip === "127.0.0.1") return ip;
	return ip.includes(".") ? `${ip.slice(0, ip.lastIndexOf("."))}.0` : null;
}

const zeroOctets = [0, 0, 0, 0];

// Shlink permits wildcards in any IPv4 octet, including inside a CIDR.
// Fill each wildcard from the peer before comparing the common prefix.
function addressRange(pattern: string, wildcardParts: readonly number[] = zeroOctets) {
	const parts = /^([^/%]+)(?:\/(\d+))?$/.exec(pattern);
	if (!parts) return null;
	const [, host, prefix] = parts;
	const octets = host.split(".");
	if (octets.length === 4 && octets.every((octet) => /^(?:\*|\d{1,3})$/.test(octet))) {
		const bytes = octets.map((octet, index) => (octet === "*" ? wildcardParts[index] : Number(octet)));
		const bits = prefix === undefined ? 32 : Number(prefix);
		return bits <= 32 && bytes.every((byte) => byte <= 255)
			? { address: new ipaddr.IPv4(bytes), bits }
			: null;
	}
	const bits = prefix === undefined ? 128 : Number(prefix);
	return bits <= 128 && host.includes(":") && ipaddr.IPv6.isValid(host)
		? { address: ipaddr.IPv6.parse(host), bits }
		: null;
}

export function isAddressPattern(pattern: string) {
	return addressRange(pattern) !== null;
}

export function trackingExclusions(value: string) {
	const patterns = value.split(",").map((pattern) => pattern.trim());
	if (!patterns.every(isAddressPattern)) throw new Error("Invalid address in DISABLE_TRACKING_FROM");
	return patterns;
}

export function matchesAddress(address: string | null, patterns: string | readonly string[]): boolean {
	if (!address || address.includes("*") || address.includes("/")) return false;
	const peer = addressRange(address)?.address;
	if (!peer) return false;
	// Compare mapped peers against IPv4 ranges without hiding their IPv6 identity.
	const ipv4 = peer instanceof ipaddr.IPv6 && peer.isIPv4MappedAddress() ? peer.toIPv4Address() : peer;
	function contains(pattern: string) {
		const ip = pattern.includes(":") ? peer : ipv4;
		if (!ip || (pattern.includes("*") && !(ip instanceof ipaddr.IPv4))) return false;
		const range = addressRange(pattern, ip instanceof ipaddr.IPv4 ? ip.octets : undefined);
		return !!range && ip.kind() === range.address.kind() && ip.match(range.address, range.bits);
	}
	return typeof patterns === "string" ? contains(patterns) : patterns.some(contains);
}
