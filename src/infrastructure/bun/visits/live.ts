import type { MatomoTracker } from "../../services/matomo";
import { matomoTracker } from "./matomo";

export function liveMatomo(env: Record<string, string | undefined>): MatomoTracker | undefined {
	if (env.MATOMO_ENABLED !== "true" || env.MATOMO_LIVE_ENABLED !== "true") return;

	let tracker: Promise<MatomoTracker> | undefined;
	return async (visit) => {
		tracker ??= matomoTracker(async (name) => {
			const direct = env[name];
			if (direct !== undefined) return direct;
			const file = env[`${name}_FILE`];
			return file ? (await Bun.file(file).text()).trim() : undefined;
		});
		await (await tracker)(visit);
	};
}
