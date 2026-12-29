import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("takes the engine only from ./babylon, so phones download the parts in use and not all of it", () => {
  const dir = new URL(".", import.meta.url);
  const whole = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && /(from|import) "@babylonjs\/core"/.test(readFileSync(new URL(f, dir), "utf8")));
  expect(whole.filter((f) => f !== "babylon.test.ts")).toEqual([]);
});
