import type { Credential, Principal } from "../../domain/identity/access";

export async function authenticateKey(
	primary: string,
	primaryName: string,
	credentials: Credential[] | undefined,
	matches: (secret: string) => Promise<boolean>,
	now: number,
	managed?: () => Promise<Principal | null>,
): Promise<Principal | null> {
	if (credentials) {
		for (const { key, name, expires, scope } of credentials) {
			if (expires > now && (await matches(key))) return { keyName: name, scope };
		}
	}
	if (primary && (await matches(primary))) return { keyName: primaryName || null, scope: {} };
	const principal = await managed?.();
	if (
		!principal ||
		(primaryName && principal.keyName === primaryName) ||
		credentials?.some(({ name }) => name === principal.keyName)
	)
		return null;
	return principal;
}
