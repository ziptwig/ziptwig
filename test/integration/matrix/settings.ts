export type Keys = { owner: string; team: string; expired: string };

export const apiKey = crypto.randomUUID();
export const origin = "https://go.test";

export type Dialect = "sqlite" | "postgres";

export const referenceOptions = [
	"-e",
	"AUTO_RESOLVE_TITLES=false",
	"-e",
	"DELETE_SHORT_URL_THRESHOLD=15",
	"-e",
	"SKIP_INITIAL_GEOLITE_DOWNLOAD=true",
];
