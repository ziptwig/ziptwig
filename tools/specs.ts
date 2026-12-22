import { readdirSync } from "node:fs";

const features = readdirSync("specs", { withFileTypes: true }).filter((entry) => entry.isDirectory());
if (!features.length) throw new Error("No Spec Kit feature directories found in specs/.");

for (const { name } of features) {
	const check = Bun.spawnSync(
		["bash", ".specify/scripts/bash/check-prerequisites.sh", "--require-spec", "--require-tasks"],
		{
			env: { ...Bun.env, SPECIFY_FEATURE_DIRECTORY: `specs/${name}`, SPECIFY_FEATURE_NO_PERSIST: "1" },
			stdout: "inherit",
			stderr: "inherit",
		},
	);
	if (!check.success) process.exit(1);
}
