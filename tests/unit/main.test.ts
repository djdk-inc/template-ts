import { expect, test } from "bun:test";
import { projectName } from "../../src/ts/main";

test("projectName returns the package name placeholder", () => {
  expect(projectName()).toBe("template");
});
