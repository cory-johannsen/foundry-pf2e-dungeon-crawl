import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rememberBeforeMove, checkAuraEntry } from "../scripts/npc-aura-enter-hooks.mjs";
import { setAuraEnterTable, INSIDE_FLAG, insideKey } from "../scripts/npc-aura-enter.mjs";
import { pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { MODULE, row, makeWarden, makeCreature, makeCombat, G } from "./helpers/aura-enter-fixture.mjs";

// #3859 (Refs #3815): the Maelstrom entry check judges the mover where it WILL be. v14 fires updateToken once when a move starts and the token
// DOCUMENT keeps the old square until the animation lands (token-destination.mjs, #2586, #3178), so the destination is only in the payload.
// Live payload shape (#2586 capture): `{ x, _movementHistory: [{x, y, action, movementId}], _id }`, unchanged axes absent, document x/y plain pixels.
// The distance is the REAL pf2eDistanceFeet; the radius is the shipped 30 feet (6 squares).
beforeEach(() => clearArrivals());
afterEach(() => { clearArrivals(); setAuraEnterTable(null); delete globalThis.game; vi.restoreAllMocks(); });

const core = () => ({
  isActiveGmClient: () => true, isModuleCombat: () => true, auraCenterOf: (c) => c.token, pf2eDistanceFeet,
  rollNpcAbilitySave: vi.fn(async () => "success"), applyConditionWithReactions: vi.fn(async () => true),
  scheduleConditionRemoval: vi.fn(async () => {}), recordNpcAbilityExpiry: vi.fn(), whisperGmContent: vi.fn(),
});
const payload = (id, x, y = 0) => ({ x, _movementHistory: [{ x: 0, y, action: "walk" }, { x, y, action: "walk", movementId: "m1" }], _id: id });
const world = (heroGx, wardenGx = 0) => {
  const warden = makeWarden({ gx: wardenGx });
  const hero = makeCreature({ gx: heroGx });
  const combat = makeCombat([warden, hero]);
  hero.token.parent = combat.scene;
  warden.token.parent = combat.scene;
  globalThis.game = { combats: { contents: [combat] }, time: { worldTime: 1 } };
  setAuraEnterTable([row()]);
  return { warden, hero, combat };
};

describe("the Maelstrom entry check reads the mover's destination (#3859)", () => {
  it("a creature whose payload destination is inside the aura rolls although its document still holds the square outside", async () => {
    const w = world(12);
    const c = core();
    const changes = payload(w.hero.token.id, 3 * G);
    rememberBeforeMove(w.hero.token, changes);
    await checkAuraEntry(w.hero.token, changes, c);
    expect(w.hero.token.x).toBe(12 * G); // the document did not move
    expect(c.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
  it("a creature moving from inside to outside is not counted as inside afterwards (the document still holds the square inside)", async () => {
    const w = world(3);
    const c = core();
    const changes = payload(w.hero.token.id, 12 * G);
    rememberBeforeMove(w.hero.token, changes);
    await checkAuraEntry(w.hero.token, changes, c);
    expect(c.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(w.combat.getFlag(MODULE, INSIDE_FLAG) ?? []).not.toContain(insideKey("w", "hero"));
  });
  it("the warden itself moves: the creature its destination now covers rolls although the warden's document still holds the old square", async () => {
    const w = world(12, 0);
    const c = core();
    const changes = payload(w.warden.token.id, 10 * G);
    rememberBeforeMove(w.warden.token, changes);
    await checkAuraEntry(w.warden.token, changes, c);
    expect(w.warden.token.x).toBe(0);
    expect(c.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
});
