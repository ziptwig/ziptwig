export interface ApiKeyRoles {
	authorOnly: boolean;
	domain: string | null;
	noOrphanVisits: boolean;
}

export interface ApiKeyDetails extends ApiKeyRoles {
	name: string;
	enabled: boolean;
	expiresAt: number | null;
}

export interface ApiKeyStore {
	hasName(name: string): Promise<boolean>;
	create(key: string, details: Omit<ApiKeyDetails, "enabled">): Promise<boolean>;
	initialize(key: string, name: string): Promise<boolean>;
	list(enabledOnly: boolean): Promise<ApiKeyDetails[]>;
	disable(name: string): Promise<boolean>;
	delete(name: string): Promise<boolean>;
	rename(
		previous: string,
		name: string,
		reserved?: boolean,
	): Promise<"missing" | "conflict" | "renamed">;
}

export async function generateApiKey(
	store: Pick<ApiKeyStore, "create">,
	generate: () => string,
	available: (name: string) => boolean,
	details: ApiKeyRoles & { name: string | undefined; expiresAt: number | null },
) {
	const requested = details.name !== "0" ? details.name : undefined;
	if (requested && !available(requested)) return null;
	while (true) {
		const key = generate();
		const name = requested || `${key.slice(0, 8)}-****-****-****-************`;
		if (available(name) && (await store.create(key, { ...details, name }))) return key;
		if (requested) return null;
	}
}
