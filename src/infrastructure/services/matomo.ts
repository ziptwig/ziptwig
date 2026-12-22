interface PageView {
	url: string;
	title: string;
	date: string;
	referrer: string;
	userAgent: string;
	remoteAddr: string | null;
	visitType: string;
	isOrphan: boolean;
	domain: string;
	location: unknown;
}

export type MatomoTracker = (visit: PageView) => Promise<void>;

export function trackerDate(isoDate: string) {
	return `${isoDate.slice(0, 10)} ${isoDate.slice(11, 19)}`;
}
