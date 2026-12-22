// Only select this adapter at a trusted, non-bypassable Cloudflare origin.
export function cloudflareLocation({ headers }: Request): Request["cf"] {
	const country = headers.get("CF-IPCountry");
	if (!country || (country !== "T1" && !/^[A-Z]{2}$/.test(country))) return;
	return {
		country,
		region: headers.get("CF-Region") ?? undefined,
		city: headers.get("CF-IPCity") ?? undefined,
		latitude: headers.get("CF-IPLatitude") ?? undefined,
		longitude: headers.get("CF-IPLongitude") ?? undefined,
		timezone: headers.get("CF-Timezone") ?? undefined,
	};
}
