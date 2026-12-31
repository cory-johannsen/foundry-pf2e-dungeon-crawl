import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeBlindheimLight, validateBlindheimTable, setBlindheimTable } from "../scripts/blindheim-light.mjs";
import { pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4431 item 8 (#4393 audit): the Blindheim's Spotlight makes each creature in its bright light roll once; a troop's segments are separate tokens, each of which saves on its own
// (NPC Core p. 231, Troop Defenses). LIVE shape (#4448): the segments' synthetic actors share the base actor's id. The item is the REAL pack document.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const real = load("tests/fixtures/spotlight-real-items.json");
const item = real.spotlight.find((s) => s.actor === "Blindheim").item;
beforeEach(() => { stubGlobals(); setBlindheimTable(validateBlindheimTable(load("data/npc-blindheim-light.json")).entries); globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } }; });
afterEach(() => { setBlindheimTable(null); vi.restoreAllMocks(); });

function world(cells) {
  const blind = plainCombatant("blind", 0, 0, { disposition: -1 });
  const flags = {};
  blind.token.light = { bright: 0, dim: 0 };
  blind.token.update = vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) flags[k] = v; });
  blind.token.getFlag = () => undefined;
  blind.token.parent = null;
  const t = troopCombatant("tr", cells, { size: 1, disposition: 1 });
  t.actors.forEach((a) => { a.id = "a-base"; a.type = "npc"; }); // the shared base actor id
  const combat = makeCombat([blind, t.combatant], [blind.token, ...t.tokens]);
  combat.combatants = [blind, t.combatant];
  combat.scene.tokens = [blind.token, ...t.tokens];
  blind.token.parent = combat.scene;
  const core = {
    pf2eDistanceFeet: (a, b, size, ft) => pf2eDistanceFeet(a, b, size, ft),
    rollSaveDetailed: vi.fn(async () => ({ outcome: "failure" })),
    applyDegree: vi.fn(async () => "dazzled"),
    applyConditionWithReactions: vi.fn(async () => true),
    postUsage: vi.fn(async () => {}), whisperGm: vi.fn(async () => {}), actionItemSlug: () => "spotlight", featGatingTraits: () => [],
  };
  return { blind, t, combat, core, flags };
}
const savedSegs = (w) => w.core.rollSaveDetailed.mock.calls.map((c) => c[1].segmentTokenId ?? null);

describe("the Blindheim's Spotlight against a troop (#4431)", () => {
  it("each segment inside the bright light saves once on its own token; a segment outside does not", async () => {
    const w = world([[2, 0], [3, 0], [20, 0]]);
    await executeBlindheimLight(w.combat, w.blind, item, { effect: "switchOn" }, w.core);
    expect(savedSegs(w).sort()).toEqual([w.t.tokens[0].id, w.t.tokens[1].id].sort());
  });
  it("a 2x2 segment half inside the bright light (near edge in, far edge out) does not save (far-edge rule, NPC Core p. 231; added late)", async () => {
    const w = world([[5, 0], [6, 0]]);
    w.t.tokens.forEach((k) => { k.width = 2; k.height = 2; });
    await executeBlindheimLight(w.combat, w.blind, item, { effect: "switchOn" }, w.core);
    expect(savedSegs(w)).toEqual([w.t.tokens[0].id]);
  });
  it("the effect is applied to each failing segment's own actor, and each segment's immunity window is keyed by its own token", async () => {
    const w = world([[2, 0], [3, 0]]);
    await executeBlindheimLight(w.combat, w.blind, item, { effect: "switchOn" }, w.core);
    const applied = w.core.applyDegree.mock.calls.map((c) => c[3].actor);
    expect(applied).toEqual([w.t.actors[0], w.t.actors[1]]);
    const keys = Object.keys(w.flags).filter((k) => /immune\./.test(k));
    expect(keys.map((k) => k.split("immune.")[1]).sort()).toEqual([w.t.tokens[0].id, w.t.tokens[1].id].sort());
  });
});
