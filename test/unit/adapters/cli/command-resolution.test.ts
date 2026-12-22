import { expect, test } from "bun:test";
import { parse } from "../../../../src/adapters/cli/console/arguments";

test.each([
	["tag list", "tag:list"],
	["short-url create https://example.org", "short-url:create"],
	["integration matomo send-visits", "integration:matomo:send-visits"],
	["db migrate", "db:migrate"],
	["-n api-key disable writer", "api-key:disable"],
	["short-url:delete-e", "short-url:delete-expired"],
	["sh:c", "short-url:create"],
])("resolves %s", (line, name) => expect(parse(line.split(" ")).command.name).toBe(name));

test.each([
	"tag drop",
	"short-url del",
	"short-url:de",
	"api-key:d",
	"tag delete unexpected",
	"short-url delete --bad",
	"db reset",
])("does not dispatch an invalid or ambiguous mutation: %s", (line) => {
	expect(() => parse(line.split(" "))).toThrow();
});

test.each(["--version", "-V"])("%s takes precedence over an invalid command", (flag) => {
	expect(parse([flag, "unknown"]).flag("version")).toBe(true);
});

test("separated command words leave protected operands untouched", () => {
	expect(parse(["short-url", "resolve", "--", "--version"]).args).toEqual(["--version"]);
});

test("an abbreviated namespace never selects a mutation implicitly", () => {
	const result = parse(["s"]);
	expect(result.command.name).toBe("list");
	expect(result.args).toEqual(["short-url"]);
});
