import { $ } from "bun";

const cliff = ["git-cliff", "--offline", "--no-exec"];

const launch = Date.UTC(2027, 0, 1);
const day = 86_400_000;

export function releaseWindow(event: string, now: Date) {
	if (now.getTime() < launch) return false;
	if (event === "workflow_dispatch") return true;
	if (event !== "schedule") return false;
	// Count from a fixed Monday: ISO week 53 can put two odd weeks in a row.
	const days = Math.floor((now.getTime() - Date.UTC(2027, 0, 4)) / day);
	return days >= 0 && days % 14 === 0;
}

export async function prepareRelease() {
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
