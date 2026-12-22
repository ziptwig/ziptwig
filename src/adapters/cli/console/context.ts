import type { Database } from "../../../infrastructure/database/connection";

export interface TableOptions {
	title?: string;
	footer?: string;
	separators?: boolean;
	style?: "default";
}

export interface QuestionOptions {
	choices?: readonly string[];
	keys?: readonly string[];
	first?: number;
	retry?: boolean;
}

export interface Context {
	args: string[];
	flag(name: string): boolean;
	value(name: string): string | undefined;
	values(name: string): string[];
	interactive: boolean;
	quiet: boolean;
	ansi: boolean;
	ask(question: string, fallback?: string, options?: QuestionOptions): Promise<string>;
	confirm(question: string, fallback?: boolean): Promise<boolean>;
	print(message: string): void;
	error(message: string): void;
	table(headers: string[], rows: unknown[][], options?: TableOptions): void;
	request<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
	origin: string;
	db: Database;
	env: NodeJS.ProcessEnv;
}
export interface Command {
	run(ctx: Context): Promise<void> | void;
}
export class CommandError extends Error {
	constructor(
		message: string,
		readonly status = 1,
	) {
		super(message);
	}
}
export class RequestError extends CommandError {
	constructor(
		message: string,
		readonly responseStatus: number,
		readonly data: unknown,
	) {
		super(message, responseStatus);
	}
}
