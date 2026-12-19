import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2691 wiring: the REAL Bone Gladiator and Lesser Skeletal Cyclops items (pf2e 8.7.2, tests/fixtures/npc-terrifying-charge-8.7.2.json)
// through the real move executor (applyAgentDecision npcMove); only Foundry and the system's Demoralize action are faked.
const FIX = JSON.parse(readFileSync(new URL("./fixtures/npc-terrifying-charge-8.7.2.json", import.meta.url), "utf8"));
const realItem = (hash) => {
  const f = FIX.find((x) => x.hash === hash);
  return { id: "ab1", slug: null, uuid: "Actor.npc.Item.ab1", ...structuredClone(f.item), system: { ...structuredClone(f.item.system), frequency: null }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
};
const GLADIATOR = "07dfa77590be09", LESSER = "1264c1411a12d6";

function strikeWithOutcome(slug, outcome) {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  }
  return strike;
}
function world(item, strikeOutcome, foeOver = {}) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: [strikeWithOutcome("claw", strikeOutcome)], speed: 30 });
  const foe = makeCombatant({ id: "gob", gx: 3, gy: 1, disposition: 1 });
  Object.assign(foe.actor, foeOver);
  const combat = makeCombat(mover, [foe], { picks: [{ type: "npcMove", slug: "terrifying-charge", targetId: "gob" }], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, foe];
  return { combat, foe };
}
const run = async (combat) => {
  await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");
  return combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result;
};
let demoralize, bonus;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  demoralize = vi.fn((o) => o.callback({ outcome: "success" }));
  globalThis.game.pf2e = { Modifier: class { constructor(d) { Object.assign(this, d); } }, actions: { demoralize } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
  bonus = [];
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; bonus.push(f); } async evaluate() { this.total = 4; return this; } async alter() { this.total = 8; return this; } toMessage = vi.fn(async () => {}); }];
});

describe("Terrifying Charge through the real move executor", () => {
  it.each([[GLADIATOR, "(4)[untyped]"], [LESSER, "(2)[untyped]"]])("%s: a hit applies the circumstance damage and one free Demoralize check; the card says so", async (hash, formula) => {
    const { combat } = world(realItem(hash), "success");
    const r = await run(combat);
    expect(bonus).toContain(formula);
    expect(demoralize).toHaveBeenCalledTimes(1);
    expect(demoralize.mock.calls[0][0].actors).toHaveLength(1);
    expect(r.text).toMatch(/Demoralize: success/);
  });
  it("a critical hit also attempts it; a miss attempts nothing and says so", async () => {
    let w = world(realItem(GLADIATOR), "criticalSuccess");
    expect(await run(w.combat)).toMatchObject({ text: expect.stringMatching(/Demoralize: success/) });
    expect(demoralize).toHaveBeenCalledTimes(1);
    demoralize.mockClear();
    w = world(realItem(GLADIATOR), "failure");
    const r = await run(w.combat);
    expect(demoralize).not.toHaveBeenCalled();
    expect(r.text).toMatch(/no Demoralize: the Strike missed/);
  });
  it("a target immune by trait (live Immunity Array) or inside the 10-minute window is skipped: 'already immune', nothing rolled", async () => {
    let w = world(realItem(GLADIATOR), "success", { attributes: { immunities: [{ type: "mental" }, { type: "fear-effects" }] } });
    let r = await run(w.combat);
    expect(demoralize).not.toHaveBeenCalled();
    expect(r.text).toMatch(/already immune/);
    w = world(realItem(GLADIATOR), "success");
    const flags = { demoralizeImmunity: { npc: { gob: 10 ** 9 } } };
    const get = w.combat.getFlag;
    w.combat.getFlag = (m, k) => (k === "demoralizeImmunity" ? flags.demoralizeImmunity : get(m, k));
    r = await run(w.combat);
    expect(demoralize).not.toHaveBeenCalled();
    expect(r.text).toMatch(/already immune/);
  });
  it("a Demoralize check with no result never loses the Strike", async () => {
    demoralize.mockImplementation((o) => o.callback({ outcome: null }));
    const w = world(realItem(GLADIATOR), "success");
    const r = await run(w.combat);
    expect(r.text).toMatch(/Demoralize could not be rolled/);
    expect(bonus).toContain("(4)[untyped]");
  });
});
