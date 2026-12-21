import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable, strikeSaveEntryFor } from "../scripts/npc-strike-save.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { controlledOf, onTurnStart, onActionSpent, onTurnEnd } from "../scripts/controlled-creature.mjs";
import { sameSideAs } from "../scripts/combat-primitives.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";
import { realCensoriousLash } from "./helpers/controlled-pack-items.mjs";

// #3290 Task 3: Censorious Lash (Exscinder) through the real Strike seam (rollAndApplyStrike -> finishOwnDamage -> emitOwnEvent ->
// the strikeSaveRider executor) with the REAL pf2e 8.7.2 item text and the shipped table. Only the Strike and the save are scripted.
const M = "pf2e-dungeon-crawl";
const TABLE = validateStrikeSaveTable(JSON.parse(readFileSync(new URL("../data/npc-strike-save-abilities.json", import.meta.url), "utf8"))).entries;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const itemOf = () => ({ ...realCensoriousLash(), id: "item-lash", uuid: "Item.lash", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) });
function creature({ id, gx, gy, disposition, items = [], saveOutcome = "failure" }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.uuid = `Actor.${id}`;
  a.items = items;
  a.system.attributes.hp = { value: 60, max: 100, temp: 0 };
  a.applyDamage = vi.fn(async ({ damage }) => { a.system.attributes.hp.value -= typeof damage === "number" ? damage : (damage.total ?? 0); });
  a.conditions = [];
  a.getCondition = (slug) => a.conditions.find((x) => x.slug === slug) ?? null;
  a.increaseCondition = vi.fn(async (slug) => { a.conditions.push({ slug }); });
  a.decreaseCondition = vi.fn(async (slug) => { a.conditions = a.conditions.filter((x) => x.slug !== slug); });
  const roll = vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) }));
  a.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  c.saveRoll = roll;
  c.toggleDefeated = vi.fn(async () => { c.isDefeated = !c.isDefeated; });
  const flags = {}; // the live shape: a flag store; unsetFlag removes the key
  c.getFlag = (m, k) => (m === M ? structuredClone(flags[k]) : undefined);
  c.setFlag = vi.fn(async (m, k, v) => { if (m === M) flags[k] = structuredClone(v); });
  c.unsetFlag = vi.fn(async (m, k) => { if (m === M) delete flags[k]; });
  if (id === "npc") flags.agentControlled = true;
  return c;
}
const dmg = (total) => ({ total, instances: [{ type: "bludgeoning" }], alter: async (m) => dmg(total * m) });
function strike(slug, outcome, damage) {
  const s = makeStrike(makeWeapon({ id: `w-${slug}`, slug }));
  for (const v of s.variants) v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  s.damage = vi.fn(async () => damage);
  s.critical = vi.fn(async () => damage);
  return s;
}
function board({ slug = "binding-chains", outcome = "success", damage = dmg(7), save = "failure" } = {}) {
  const item = itemOf();
  const npc = creature({ id: "npc", gx: 1, gy: 1, disposition: -1, items: [item] });
  npc.name = "Exscinder";
  const foe = creature({ id: "foe", gx: 2, gy: 1, disposition: 1, saveOutcome: save });
  foe.name = "Foe";
  const ally = creature({ id: "ally", gx: 3, gy: 3, disposition: 1 });
  const combat = makeCombat(npc, [foe, ally], { picks: {} });
  for (const c of [npc, foe, ally]) c.parent = c.combat = combat;
  npc.actor.system.actions = [strike(slug, outcome, damage)];
  return { item, npc, foe, ally, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  globalThis.game.time = { worldTime: 1000 };
  globalThis.CONFIG.PF2E = { ...(globalThis.CONFIG.PF2E ?? {}), actionTraits: { incapacitation: "Incapacitation", mental: "Mental", divine: "Divine" } };
  setStrikeSaveTable(TABLE);
});
afterEach(() => setStrikeSaveTable(null));

describe("the Censorious Lash row", () => {
  it("is offered only while its hash pin and its save numbers match the real item", () => {
    const item = itemOf();
    const entry = strikeSaveEntryFor(item, TABLE);
    expect(entry).toMatchObject({ name: "Censorious Lash", family: "trigger", trigger: "ownStrikeHit", limb: "binding-chains" });
    expect(entry.descriptionHash).toBe(descriptionHash(item.system.description.value));
    expect(entry.save).toMatchObject({ type: "will", dc: 30 });
    expect(entry.save.traits).toEqual(expect.arrayContaining(["divine", "incapacitation", "mental"]));
    expect(entry.degrees.failure.control).toEqual({ kind: "firstActionNextTurn" });
    expect(entry.degrees.criticalFailure.control).toEqual({ kind: "untilEndOfNextTurn" });
    expect(entry.degrees.success.control).toBeUndefined();
    expect(entry.reviewer).toContain("controlled by the exscinder for its frst action on its next turn");
    const changed = realCensoriousLash();
    changed.system.description.value = changed.system.description.value.replace("dc:30", "dc:31");
    expect(strikeSaveEntryFor(changed, TABLE)).toBeNull();
    const reworded = realCensoriousLash();
    reworded.system.description.value = reworded.system.description.value.replace("entire next turn", "entire next round");
    expect(strikeSaveEntryFor(reworded, TABLE)).toBeNull();
  });
});

describe("Censorious Lash on a binding chains hit", () => {
  it("failure: the foe is controlled for its first action (firstActionNextTurn), sides swapped, Will DC 30 rolled with the incapacitation trait", async () => {
    const b = board({ save: "failure" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.saveRoll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
    const opts = b.foe.saveRoll.mock.calls[0][0].extraRollOptions;
    expect(opts).toEqual(expect.arrayContaining(["incapacitation", "item:trait:incapacitation"]));
    expect(controlledOf(b.foe)).toMatchObject({ controllerId: "npc", kind: "firstActionNextTurn", resave: null, armed: false });
    expect(b.foe.actor.increaseCondition).toHaveBeenCalledWith("controlled");
    expect(sameSideAs(b.combat, b.foe, b.npc)).toBe(true);
    expect(sameSideAs(b.combat, b.foe, b.ally)).toBe(false);
  });
  it("critical failure: controlled for its entire next turn (untilEndOfNextTurn)", async () => {
    const b = board({ save: "criticalFailure" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(controlledOf(b.foe)).toMatchObject({ controllerId: "npc", kind: "untilEndOfNextTurn" });
  });
  it.each(["success", "criticalSuccess"])("%s: nothing", async (save) => {
    const b = board({ save });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.saveRoll).toHaveBeenCalledTimes(1);
    expect(controlledOf(b.foe)).toBeNull();
  });
  it("an incapacitation-shifted degree (a higher-level foe: the system hands back a success where it would fail) controls nothing", async () => {
    const b = board({ save: "success" });
    b.foe.actor.level = 20;
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(controlledOf(b.foe)).toBeNull();
  });
  it("a Strike with another limb does not offer it; a miss does not; a foe that is not damaged does not", async () => {
    for (const over of [{ slug: "blazing-sigil" }, { outcome: "failure" }, { damage: dmg(0) }]) {
      const b = board(over);
      await rollAndApplyStrike(b.combat, b.npc, b.foe);
      expect(b.foe.saveRoll, JSON.stringify(Object.keys(over))).not.toHaveBeenCalled();
      expect(controlledOf(b.foe)).toBeNull();
    }
  });
  it("a failure ends after the FIRST action of its next turn: armed at the turn start, one action releases it, Stupefied 2 follows", async () => {
    const b = board({ save: "failure" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    const d = { applyStupefied: vi.fn(async () => {}), post: vi.fn(async () => {}), rollSave: vi.fn(async () => null) };
    await onTurnEnd(b.combat, b.foe, d); // its turn ended before the record: not released
    expect(controlledOf(b.foe)).not.toBeNull();
    await onTurnStart(b.combat, b.foe);
    expect(controlledOf(b.foe).armed).toBe(true);
    await onActionSpent(b.combat, b.foe, d);
    expect(controlledOf(b.foe)).toBeNull();
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    expect(sameSideAs(b.combat, b.foe, b.ally)).toBe(true);
  });
  it("a critical failure holds through its first action and ends at the end of the entire turn", async () => {
    const b = board({ save: "criticalFailure" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    const d = { applyStupefied: vi.fn(async () => {}), post: vi.fn(async () => {}), rollSave: vi.fn(async () => null) };
    await onTurnStart(b.combat, b.foe);
    await onActionSpent(b.combat, b.foe, d);
    expect(controlledOf(b.foe)).not.toBeNull();
    await onTurnEnd(b.combat, b.foe, d);
    expect(controlledOf(b.foe)).toBeNull();
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
  });
});
