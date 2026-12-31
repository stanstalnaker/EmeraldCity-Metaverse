import { expect, it } from "vitest";
import { hubLogo } from "./brand";

it("draws Hub Culture's logo with one blue ring and eight segments", () => {
  const fills: string[] = [];
  let lines = 0;
  const g = { beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, stroke() { lines++; }, fill() { fills.push(this.fillStyle); }, fillStyle: "", strokeStyle: "", lineWidth: 0 };
  hubLogo(g as unknown as CanvasRenderingContext2D, 0, 0, 100);
  expect(lines).toBe(8);
  expect(fills).toEqual(["#009ee2", "#ffffff", "#dddddc", "#ffffff"]);
});
