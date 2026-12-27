// #3495 Task 3: token-to-combatant lookups reach a troop's ONE combatant from ANY segment token.
// Live shapes: token flags.pf2e.troop OBJECT {id, linked?}; combatant flags.pf2e.troop id STRING; Collection-like + plain Array.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { combatantForToken, combatantForTokenId } from "../scripts/troop-combatants.mjs";

const collection = (arr) => ({ find: (f) => arr.find(f), filter: (f) => arr.filter(f), get: (id) => arr.find((x) => x.id === id), [Symbol.iterator]: () => arr[Symbol.iterator]() });
const scene = { id: "sc" };
const seg = (id) => ({ id, flags: { pf2e: { troop: { id: "oprak-1" } } }, parent: scene });
const plain = (id) => ({ id, flags: {}, parent: scene });
const segs = ["s1", "s2", "s3", "s4"].map(seg);
const goblin = plain("g");
scene.tokens = collection([...segs, goblin]);
const troopC = { id: "c1", tokenId: "s1", sceneId: "sc", flags: { pf2e: { troop: "oprak-1" } } };
const gobC = { id: "c2", tokenId: "g", sceneId: "sc", flags: {} };
const mk = (asArray) => ({ scene, combatants: asArray ? [troopC, gobC] : collection([troopC, gobC]) });

describe("combatantForTokenId / combatantForToken", () => {
  for (const asArray of [false, true]) {
    const label = asArray ? "Array" : "Collection";
    it(`every one of the four segment ids resolves to the one troop combatant (${label})`, () => {
      const combat = mk(asArray);
      for (const s of segs) {
        expect(combatantForTokenId(combat, s.id)).toBe(troopC);
        expect(combatantForToken(combat, s)).toBe(troopC);
      }
    });
    it(`non-troop token resolves exactly as before (${label})`, () => {
      const combat = mk(asArray);
      expect(combatantForTokenId(combat, "g")).toBe(gobC);
      expect(combatantForToken(combat, goblin)).toBe(gobC);
    });
    it(`unknown or empty id gives null (${label})`, () => {
      const combat = mk(asArray);
      expect(combatantForTokenId(combat, "nope")).toBeNull();
      expect(combatantForTokenId(combat, undefined)).toBeNull();
      expect(combatantForTokenId(null, "s2")).toBeNull();
    });
  }
  it("matches a combatant that only carries token.id (no tokenId)", () => {
    const c = { id: "c9", token: { id: "x1" }, flags: {} };
    expect(combatantForToken({ combatants: [c] }, { id: "x1" })).toBe(c);
  });
  it("a combatant with no scene tokens available still resolves by tokenId", () => {
    expect(combatantForTokenId({ combatants: [gobC] }, "g")).toBe(gobC);
  });
  it("a troop of another id is not matched", () => {
    const other = { id: "c3", tokenId: "z", flags: { pf2e: { troop: "oprak-2" } } };
    expect(combatantForToken({ combatants: [other] }, segs[1])).toBeNull();
  });
});

// Source pins: each swapped site goes through the helper (one-combatant troops would otherwise be missed from a non-anchor segment).
const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
const SWAPPED = {
  "combat-leaves.mjs": [/combatantForToken\(combat, tokenDocument\)/],
  "combat-leaves-2.mjs": [/combatantForTokenId\(combat, targetTokenId\)/],
  "combat-leaves-3.mjs": [/combatantForTokenId\(found\.combat, targetTokenId\)/],
  "combat-leaves-4.mjs": [/combatantForTokenId\(combat, targetTokenId\)/, /combatantForTokenId\(found\.combat, victimTokenId\)/, /combatantForTokenId\(combat, targetTokenId\)/],
  "reaction-intercept.mjs": [/combatantForTokenId\(combat, targetTokenId\)/, /combatantForTokenId\(combat, id\)/, /combatantForTokenId\(c, tokenId\)/],
  "check-roll-intercept.mjs": [/combatantForTokenId\(combat, targetTokenId\)/, /combatantForTokenId\(combat, attackerTokenId\)/, /combatantForTokenId\(combat, tokenId\)/],
  "combat-self-and-casts.mjs": [/combatantForTokenId\(combat, targetTokenId\)/], // #2728 PR 10: moved here from dungeon-combat.mjs (its last lookup left with it)
  "combat-death-and-movement.mjs": [/combatantForTokenId\(combat, tokenDoc\.id\)/], // #2728 PR 7: handleTokenMoveForReactions moved here from dungeon-combat.mjs
  "combat-spell-executors.mjs": [/combatantForTokenId\(combat, bleed\.targetTokenId\)/], // #2728 PR 5: handlePersistentBleedForBloodletting moved here
  "vicious-swing.mjs": [/combatantForToken\(combat, targetDoc\)/],
  "defensive-advance.mjs": [/combatantForToken\(combat, targetDoc\)/],
  "flurry-of-blows-logic.mjs": [/combatantForTokenId\(combat, tokenId\)/],
  "remorseless-lash.mjs": [/combatantForTokenId\(combat, targetTokenId\)/],
  "attach-rider.mjs": [/combatantForToken\(combat, tokenDoc\)/],
  "npc-aura-enter.mjs": [/combatantForToken\(\{ combatants: all \}, movedToken\)/],
  "wall-of-fire-execute.mjs": [/combatantForToken\(combat, tokenDoc\)/],
  "blindheim-light.mjs": [/combatantForToken\(combat, tokenDoc\)/],
  "save-speaker-combatant.mjs": [/combatantForTokenId\(combat, tokenId\)/],
  "regurgitate-hud.mjs": [/combatantForToken\(combat, token\)/],
  "combat-primitives.mjs": [/combatantForTokenId\(combat, tokenId\)/],
  "light-of-avarice-cast.mjs": [/combatantForToken\(\{ combatants \}, token\)/],
};
// Hunks per file (a pattern shared by several hunks is counted, so dropping one is caught).
const MIN_USES = { "check-roll-intercept.mjs": 6, "combat-leaves-4.mjs": 3, "reaction-intercept.mjs": 3, "combat-self-and-casts.mjs": 1, "combat-death-and-movement.mjs": 2 }; // #2728 PR 5: dungeon-combat.mjs 4 -> 3 (one use moved); #2728 PR 7: dungeon-combat.mjs 3 -> 1 and the two moved uses are pinned in combat-death-and-movement.mjs (total unchanged)
describe("lookup sites use the troop-aware helper (source pin)", () => {
  for (const [file, pats] of Object.entries(SWAPPED)) {
    it(`${file} imports and uses it`, () => {
      const src = read(file);
      expect(src).toMatch(/import \{[^}]*combatantForToken(Id)?[^}]*\} from "\.\/troop-combatants\.mjs"/);
      for (const p of pats) expect(src).toMatch(p);
      const need = MIN_USES[file];
      if (need) expect((src.match(/combatantForToken(Id)?\(/g) ?? []).length).toBeGreaterThanOrEqual(need);
    });
  }
});

describe("lookups deliberately left alone (own token, deletion semantics, or never a troop)", () => {
  it("hazard-turn, swallow-delete and corpse lookups still key on tokenId", () => {
    expect(read("hazard-turn.mjs")).toMatch(/c\.tokenId === hazardToken\.id/);
    expect(read("combat-leaves-4.mjs")).toMatch(/find\(\(c\) => c\.tokenId === tokenDoc\?\.id\)/);
  });
});
