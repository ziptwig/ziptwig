import { existsSync } from "node:fs";
import { networkDatabase } from "../../infrastructure/bun/database/network";
import { schemaExists } from "../../infrastructure/bun/database/schema";
import { localBinding, openDatabase } from "../../infrastructure/bun/database/sqlite";
import { withMaintenanceLock } from "../../infrastructure/bun/maintenance-lock";
import { complete } from "./completion";
import { commandFor, InputError, parse, verbosity } from "./console/arguments";
import { type Command, CommandError } from "./console/context";
import { discovery } from "./console/help";
import { block, decorated, exception, terminal } from "./console/terminal";
import { readVariable } from "./environment";
import { keyCommands } from "./identity/keys";
import { importLinks } from "./import/command";
import { linkCommands } from "./links/commands";
import { management } from "./management";
import { taxonomyCommands } from "./taxonomy/commands";
import { visitCommands } from "./visits/commands";

const registry = new Map<string, Command>(
	Object.entries({
		...keyCommands,
		...linkCommands,
		...visitCommands,
		...taxonomyCommands,
		"short-url:import": { run: importLinks },
	}),
);

export async function runConsole(argv: string[], url?: string) {
	let usage: string | undefined;
	try {
		const input = parse(argv);
		usage = input.namespace ?? (input.flag("help") ? commandFor("help") : input.command).usage[0];
		const io = terminal(input);
		const name = input.command.name;
		if (!input.flag("help") && (name === "completion" || name === "_complete"))
			return await complete(input, io);
		const output = discovery(input, io);
		if (output !== undefined) {
			if (input.namespace && !input.flag("help")) {
				if (!input.quiet) io.error(output);
				return 1;
			}
			if (!input.quiet) {
				const format = input.value("format");
				if (!input.flag("version") && (format === "json" || format === "md" || format === "rst"))
					process.stdout.write(output);
				else io.print(output);
			}
			return 0;
		}
		if (name === "env-var:read") return await readVariable(input.args[0], io, input.interactive);
		const schema = name === "db:create" || name === "db:migrate";
		const action = registry.get(name);
		if (!action && !schema) throw new Error(`Unsupported command: ${name}`);
		const path = Bun.env.SQLITE_PATH || ".local/ziptwig.sqlite";
		if (!url && !Bun.env.SQLITE_PATH && !existsSync(".local"))
			await Bun.write(".local/.gitignore", "*\n");
		const remote = url ? await networkDatabase(url) : undefined;
		try {
			if (schema) {
				const message = await withMaintenanceLock(Bun.env, "db:schema", async (lease) => {
					const existed = !remote && existsSync(path) && Bun.file(path).size > 0;
					const existing =
						name === "db:create" &&
						(remote
							? (await remote.store.first<{ present: boolean }>(schemaExists(remote.store.dialect)))
									?.present
							: existed);
					if (!remote) openDatabase(path).close();
					if (existing)
						return 'Database already exists. Run "db:migrate" command to make sure it is up to date.';
					io.print(name === "db:create" ? "Creating database tables..." : "Migrating database...");
					if (lease) await lease.verify();
					await remote?.migrate();
					return name === "db:create" ? "Database properly created!" : "Database properly migrated!";
				});
				io.print(block("OK", message));
				return 0;
			}
			using sqlite = remote ? undefined : openDatabase(path);
			const db = remote?.store ?? (sqlite && localBinding(sqlite));
			if (!db || !action) throw new Error("No database connection.");
			await action.run({ ...input, ...io, ...management(db), db, env: Bun.env });
			return 0;
		} finally {
			io.finish();
			await remote?.close();
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : "Command failed.";
		const level = verbosity(argv);
		if (message && level !== -2) {
			const trace =
				level > 0 && error instanceof Error
					? error.stack
							?.split("\n")
							.filter((line) => /^\s+at /.test(line))
							.join("\n")
					: undefined;
			process.stderr.write(
				exception(message, error instanceof InputError ? error.usage : usage, decorated(argv), trace),
			);
		}
		return error instanceof CommandError && (error.status === 2 || error.status === 255)
			? error.status
			: 1;
	}
}
