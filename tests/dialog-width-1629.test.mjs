import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("attempt dialogs stay a bounded width (#1629)", () => {
  for (const f of ["skill-challenge-dialog", "puzzle-stage-dialog"]) {
    it(`${f} sets a fixed position.width`, () => {
      expect(read(`../scripts/ui/${f}.mjs`)).toMatch(/position:\s*\{\s*width:\s*\d+\s*\}/);
    });
  }
  it("the room description text wraps", () => {
    const css = read("../styles/dungeon.css");
    expect(css).toMatch(/\.pf2edc-room-description__text\s*\{[^}]*white-space:\s*normal/);
    expect(css).toMatch(/\.pf2edc-room-description__text\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});
