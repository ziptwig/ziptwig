import { expect, test } from "bun:test";
import { parse } from "../../../../src/adapters/cli/console/arguments";

test("repeated filters keep their values", () => {
	const command = parse([
		"short-url:list",
		"--search-term",
		"red",
		"--exclude-tag",
		"first",
		"--exclude-tag=second",
		"-vvv",
	]);
	expect(command.value("search-term")).toBe("red");
	expect(command.values("exclude-tag")).toEqual(["first", "second"]);
	expect(command.flag("verbose")).toBe(true);
});
test("compound shortcuts bind the first value-taking flag and reject leftover operands", () => {
	expect(() => parse(["short-url:list", "-st", "red"])).toThrow("No arguments expected");
	expect(parse(["short-url:list", "-st"]).value("start-date")).toBe("t");
	expect(() => parse(["short-url:create", "--title", "--crawlable"])).toThrow("requires a value");
	expect(parse(["short-url:create", "--title=--crawlable"]).value("title")).toBe("--crawlable");
});
test("the last explicit negation wins and -- protects dash-prefixed slugs", () => {
	const command = parse(["short-url:edit", "--crawlable", "--no-crawlable", "--", "-st"]);
	expect(command.flag("crawlable")).toBe(false);
	expect(command.flag("no-crawlable")).toBe(true);
	expect(command.args).toEqual(["-st"]);
});
