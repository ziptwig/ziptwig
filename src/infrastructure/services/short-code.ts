import { customAlphabet } from "nanoid";

const strict = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
const loose = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz");

export function codeGenerator(mode: string) {
	return mode === "loose" ? loose : strict;
}
