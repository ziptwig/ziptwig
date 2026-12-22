import { $ } from "bun";

const cliff = ["git-cliff", "--offline", "--no-exec"];

// ISO week 53 would put two odd weeks in a row at the year boundary.
export function releaseWindow(event: string, now: Date) {
	if (event === "workflow_dispatch") return true;
	const weeks = Math.floor((now.getTime() - Date.UTC(2027, 0, 4)) / (7 * 86_400_000));
	return event === "schedule" && weeks >= 0 && weeks % 2 === 0;
}

async function prepareRelease() {
	const context = await $`${cliff} --unreleased --context`.arrayBuffer();
	const changes =
		await $`jq 'any(.[].commits[]; .breaking or .group != "Maintenance")' < ${context}`.json();
	if (changes === false) return;
	if (changes !== true) throw new Error("Invalid git-cliff context");

	const tag = (await $`${cliff} --bumped-version`.text()).trim();
	if (!/^v\d+\.\d+\.\d+$/u.test(tag)) throw new Error("Invalid release version");

	const notes = await $`${cliff} --tag ${tag} --unreleased --strip all`.text();
	if (!notes.startsWith(`## ${tag} `))
		throw new Error("Release notes do not match the selected version");
	await Bun.write("notes/NOTES.md", notes);
	await $`${cliff} --tag ${tag} --output notes/CHANGELOG.md`.quiet();
	console.log(`tag=${tag}`);
}

if (import.meta.main && releaseWindow(Bun.env.GITHUB_EVENT_NAME ?? "", new Date())) {
	await prepareRelease();
}
