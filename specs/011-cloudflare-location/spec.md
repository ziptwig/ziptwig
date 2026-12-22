# Trusted Cloudflare location headers

A Bun installation behind Cloudflare can use visitor location headers for redirect rules and reports. Follow the [Shlink resolver](https://github.com/shlinkio/shlink-ip-geolocation/blob/v6.0.0/src/Resolver/CloudflareLocationResolver.php) and preserve Worker metadata behavior.

- FR-001: With the cloudflare strategy and a trusted proxy, accept the country, city, region, coordinates and timezone. XX and T1 omit country, while a malformed or absent code rejects the entire set.
- FR-002: Never use these headers without explicit strategy selection, proxy trust and tracking permission.
