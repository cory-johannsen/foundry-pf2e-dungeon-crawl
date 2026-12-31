import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { setFireTable } from "../scripts/npc-fire-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, fontItem, selfWorld, saveFoe } from "./helpers/totum-font-fixture.mjs";

// #4431 item 8 (#4393 audit): Briar's Hold ("Each creature within 20 feet") is an emanation: each troop SEGMENT FULLY within it saves on its own (NPC Core p. 231; the module's
// #2530 ruling: far edge in range). LIVE shape (#4448): the segments' synthetic actors share the base actor id. The item is the REAL pack document.
const NOW = 5000;
beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.time = { worldTime: NOW };
  globalThis.CONFIG.PF2E = { actionTraits: { incapacitation: "Incapacitation", wood: "Wood" }, effectTraits: {} };
});
afterEach(() => setFireTable(null));

/** the foe `foe` turned into a two-segment troop: its own token plus a second token (`second`: { gx, w }) with its own actor sharing the base actor id */
function troopOf(foe, second, scene) {
  const lead = foe.token;
  lead.id ??= `${foe.id}-seg1`; lead.width = 1; lead.height = 1;
  lead.flags = { pf2e: { troop: { id: "tr", linked: false } } };
  const roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] }); return { degreeOfSuccess: 1 }; });
  const actor2 = { ...foe.actor, itemTypes: { ...foe.actor.itemTypes, effect: [], condition: [] }, conditions: [] };
  actor2.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  actor2.getCondition = () => null;
  actor2.increaseCondition = vi.fn(async () => ({ slug: "slowed", flags: {}, setFlag: async () => {} }));
  actor2.createEmbeddedDocuments = vi.fn(async () => []);
  const tok2 = { ...lead, id: `${foe.id}-seg2`, x: second.gx * 100, y: lead.y, width: second.w, height: 1, actor: actor2, flags: { pf2e: { troop: { id: "tr", linked: false } } } };
  foe.actor.system.traits = { ...foe.actor.system.traits, value: ["troop"] };
  actor2.system = foe.actor.system;
  foe.flags = { pf2e: { troop: "tr" } };
  foe.actor.otherSegments = [actor2]; actor2.otherSegments = [foe.actor];
  Object.defineProperty(foe, "tokens", { get: () => [lead, lead, tok2] });
  scene.tokens = [...(Array.isArray(scene.tokens) ? scene.tokens : []), lead, tok2];
  return { actor2, tok2, lead };
}
const run = async (second) => {
  const foe = saveFoe("tr", 2, 1, { outcome: "failure" });
  const w = selfWorld({ items: [fontItem("Briar's Hold", "bh1")], foes: [foe], options: ["elemental-attunement:wood"] });
  const t = troopOf(foe, second, w.combat.scene);
  const [entry] = (await computeNpcSelfEntries(w.combat, w.mover, 3)).filter((e) => e.family === "areaSaveCondition");
  await executeNpcSelfCandidate(w.combat, w.mover, { type: "npcSelf", family: "areaSaveCondition", itemId: "bh1", targetId: null, affectedIds: entry?.affectedIds ?? [] });
  return { foe, t, w };
};

describe("Briar's Hold against a troop (#4431)", () => {
  it("each segment fully within 20 feet saves on its own actor", async () => {
    const r = await run({ gx: 3, w: 1 });
    expect(r.foe.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(r.t.actor2.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
  it("a segment half inside (near edge in, far edge out) does not save; the one fully inside does", async () => {
    const r = await run({ gx: 4, w: 2 }); // squares 4 and 5 from a font at square 0: 20 ft and 25 ft
    expect(r.foe.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(r.t.actor2.saves.fortitude.roll).not.toHaveBeenCalled();
  });
  it("a segment fully inside is caught when the lead token is outside", async () => {
    const foe = saveFoe("tr", 8, 1, { outcome: "failure" });
    const w = selfWorld({ items: [fontItem("Briar's Hold", "bh1")], foes: [foe], options: ["elemental-attunement:wood"] });
    const t = troopOf(foe, { gx: 3, w: 1 }, w.combat.scene);
    const [entry] = (await computeNpcSelfEntries(w.combat, w.mover, 3)).filter((e) => e.family === "areaSaveCondition");
    await executeNpcSelfCandidate(w.combat, w.mover, { type: "npcSelf", family: "areaSaveCondition", itemId: "bh1", targetId: null, affectedIds: entry?.affectedIds ?? [] });
    expect(foe.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(t.actor2.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
});
