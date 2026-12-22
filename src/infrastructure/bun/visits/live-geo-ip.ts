import { stat } from "node:fs/promises";
import { loadGeoIp } from "./geo-ip";

export class LiveGeoIp {
	private version?: string;
	private reader?: Awaited<ReturnType<typeof loadGeoIp>>;

	constructor(private readonly path: string) {}

	locate(request: Request) {
		return this.reader?.(request);
	}

	async reload() {
		const { dev, ino, mtimeMs, ctimeMs, size } = await stat(this.path);
		const version = [dev, ino, mtimeMs, ctimeMs, size].join(":");
		if (this.version === version) return;
		// Do not reparse a corrupt file every second. A replacement gets a new identity.
		this.version = version;
		this.reader = await loadGeoIp(this.path);
	}

	watch() {
		// Schedule the next check only after the previous load has finished. No I/O on redirects.
		let failed = false;
		const check = async () => {
			try {
				await this.reload();
				failed = false;
			} catch {
				if (!failed) console.warn("Cannot reload GeoLite2; keeping the last working reader.");
				failed = true;
			}
			setTimeout(check, 1000).unref();
		};
		setTimeout(check, 1000).unref();
	}
}
