import { CommandError, type Context } from "../console/context";
import { block } from "../console/terminal";

export function message(ctx: Context, level: "OK" | "WARNING" | "ERROR", text: string) {
	ctx.print(block(level, text));
}

interface AnswerOptions {
	fallback?: string;
	choices?: readonly string[];
	first?: number;
}

export function choose<T extends string>(
	ctx: Context,
	question: string,
	choices: readonly T[],
	{
		fallback,
		first = 0,
		labels = choices,
	}: { fallback?: T; first?: number; labels?: readonly string[] } = {},
): Promise<T> {
	return validatedAnswer(
		ctx,
		question,
		(answer) => {
			const index = Number(answer);
			return (
				choices.find((name) => name === answer) ??
				(String(index) === answer ? choices[index - first] : undefined)
			);
		},
		(answer) => `Value "${answer}" is invalid`,
		{ fallback, choices: labels, first },
	);
}

export async function validatedAnswer<T>(
	ctx: Context,
	question: string,
	validate: (input: string) => T | undefined,
	error: string | ((input: string) => string),
	{ fallback, ...options }: AnswerOptions = {},
) {
	let previousError: string | undefined;
	while (true) {
		let input: string;
		try {
			input = await ctx.ask(question, fallback, { ...options, retry: previousError !== undefined });
		} catch (cause) {
			if (previousError !== undefined && cause instanceof Error && cause.message === "Aborted.")
				throw new CommandError(previousError);
			throw cause;
		}
		const result = validate(input);
		if (result !== undefined) return result;
		previousError = typeof error === "string" ? error : error(input);
		ctx.print(`\n${block("ERROR", previousError)}`);
	}
}
