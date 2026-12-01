import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const setpieces = JSON.parse(readFileSync(new URL("../data/dungeon-setpieces.json", import.meta.url), "utf8"));
const KINDS = ["puzzle", "skill_challenge", "narrative"];
const SKILL_WORDS = ["acrobatics","arcana","athletics","crafting","deception","diplomacy","intimidation","medicine","nature","occultism","performance","religion","society","stealth","survival","thievery"];

describe("#1267 playerDescription on shipped templates", () => {
  const rows = setpieces.filter((s) => KINDS.includes(s.kind));
  it("covers 7 puzzles, 5 skill challenges and 8 narratives", () => {
    expect(rows.filter((s) => s.kind === "puzzle")).toHaveLength(7);
    expect(rows.filter((s) => s.kind === "skill_challenge")).toHaveLength(5);
    expect(rows.filter((s) => s.kind === "narrative")).toHaveLength(8);
  });
  it.each(rows.map((s) => [s.id, s]))("%s has a clean player-safe playerDescription", (_id, s) => {
    const d = s.playerDescription;
    expect(typeof d).toBe("string");
    expect(d.trim().length).toBeGreaterThan(40);
    expect(d.length).toBeLessThanOrEqual(600);
    expect(d).not.toMatch(/\bDC\b|\bDC\s*\d|\d+\s*DC\b/i);
    for (const w of SKILL_WORDS) expect(d.toLowerCase(), `${s.id} leaks "${w}"`).not.toMatch(new RegExp(`\\b${w}\\b`));
    expect(d).not.toBe(s.summary);
    if (s.revealText) expect(d).not.toContain(s.revealText.slice(0, 40));
  });
});
