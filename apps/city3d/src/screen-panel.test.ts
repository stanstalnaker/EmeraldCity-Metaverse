import { describe, expect, it } from "vitest";
import { Vector3 } from "./babylon";
import { inFront } from "./screen-panel";

const eye = new Vector3(0, 2, 0), ahead = new Vector3(0, 0, 1);

describe("the screen you stand in front of", () => {
  it("is in view, and near enough for its size", () => {
    expect(inFront(eye, ahead, new Vector3(0, 2, 5), 2)).toBeGreaterThan(0);
    expect(inFront(eye, ahead, new Vector3(0, 2, 12), 1.8)).toBe(0); // a small one, too far to read
    expect(inFront(eye, ahead, new Vector3(0, 2, 30), 14)).toBeGreaterThan(0);
    expect(inFront(eye, ahead, new Vector3(0, 2, -5), 2)).toBe(0); // behind
    expect(inFront(eye, ahead, new Vector3(2, 2, 5), 2, 0.97)).toBe(0); // beside a phone's narrow view
  });

  it("prefers the one looked at", () => {
    expect(inFront(eye, ahead, new Vector3(0, 2, 6), 3)).toBeGreaterThan(inFront(eye, ahead, new Vector3(3, 2, 6), 3));
  });
});
