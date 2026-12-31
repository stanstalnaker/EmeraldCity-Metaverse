import { expect, it } from "vitest";
import { pitchOf, spoken } from "./speak";

it("reads out the words of a reply, not its links and symbols, and stops at a sentence", () => {
  expect(spoken("**Hello** Stan 👋 see [the board](https://hubculture.city/agents) or https://x.y/z")).toBe("Hello Stan see the board or");
  expect(spoken("One two three. Four five six. Seven eight nine ten", 32)).toBe("One two three. Four five six.");
  expect(spoken("🙂")).toBe("");
});

it("gives a name one voice, within a natural range", () => {
  expect(pitchOf("Aera Noven")).toBe(pitchOf("Aera Noven"));
  for (const n of ["Zeke", "Aera Noven", "Nova", ""]) expect(pitchOf(n)).toBeGreaterThan(0.8), expect(pitchOf(n)).toBeLessThan(1.3);
});
