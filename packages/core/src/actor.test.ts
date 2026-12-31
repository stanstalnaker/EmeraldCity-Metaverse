import { expect, it } from "vitest";
import { plainName } from "./actor";

it("drops the [bot] some agents' names carry, and nothing else", () => {
  expect(plainName("Günther [bot]")).toBe("Günther");
  expect(plainName("[Bot] Nova")).toBe("Nova");
  expect(plainName("Abbot Botha")).toBe("Abbot Botha");
  expect(plainName("[bot]")).toBe("[bot]"); // never nameless
});
