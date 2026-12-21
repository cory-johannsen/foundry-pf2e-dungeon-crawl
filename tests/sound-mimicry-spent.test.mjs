import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setup, mimic, record, useTable, dropTable, MODULE_ID } from "./helpers/sound-mimicry-fixture.mjs";
import { spendSoundMimicry, onCasterAction, onCasterTurnEnd, onCasterGone, registerSoundMimicryHooks } from "../scripts/sound-mimicry.mjs";
import { setOngoingTable } from "../scripts/npc-ongoing-effects.mjs";

// #3295: the soundMimicry combat flag is DELETED (unsetFlag, never null) the moment it is spent. Live shapes: the flag reads back through getFlag as
// { casterId, round, deceivedIds } and is undefined once unset (the v14 diff shows a ForcedDeletion object, so readers never use the diff); the
// listeners are UNLINKED synthetic actors (Will DC at actor.saves.will.dc.value live, system.saves.will.dc as a number on the source); combatants
// are a Collection live beside a plain Array.
beforeEach(() => { useTable(); setOngoingTable([]); });
afterEach(() => { dropTable(); setOngoingTable(null); vi.restoreAllMocks(); });

describe.each([[false], [true]])("the Sound Mimicry record is spent (live shape %s)", (live) => {
  it("(a) Luring Cry resolving leaves NO flag: undefined, not null, through one unsetFlag", async () => {
    const s = setup({ live });
    await mimic(s);
    expect(record(s)).toMatchObject({ casterId: "src", deceivedIds: ["t1", "t2"] });
    const [c] = await s.offerLc();
    await s.lc(c);
    expect(record(s)).toBeUndefined();
    expect(s.unsetFlag).toHaveBeenCalledTimes(1);
    expect(s.unsetFlag).toHaveBeenCalledWith(MODULE_ID, "soundMimicry");
    expect(s.b.combat.setFlag.mock.calls.some(([, key, value]) => key === "soundMimicry" && value === null)).toBe(false);
  });

  it("(b) the caster's next action being a Strike spends the record; Luring Cry does not (its own resolution does)", async () => {
    const s = setup({ live });
    await mimic(s);
    await s.log({ type: "npcSelf", name: "Luring Cry", affectedIds: ["t1"] }, { ok: true }); // a Luring Cry event: the record stays
    expect(record(s)).toBeDefined();
    expect(s.unsetFlag).not.toHaveBeenCalled();
    await s.log({ type: "strike" }, { ok: true }); // a Strike with no strike record leaves no event: still unspent
    expect(record(s)).toBeDefined();
    await onCasterAction(s.b.combat, "src", { kind: "strike", name: "Jaws" });
    expect(record(s)).toBeUndefined();
    expect(s.unsetFlag).toHaveBeenCalledTimes(1);
  });

  it("(b2) the funnel's own write for a Stride (a different action) spends the record; the Sound Mimicry action itself does not", async () => {
    const s = setup({ live });
    await mimic(s); // mimic() ran the funnel for the Sound Mimicry action itself
    expect(record(s)).toBeDefined();
    await s.log({ type: "stride" }, { move: { mode: "land", feet: 10 } });
    expect(record(s)).toBeUndefined();
  });

  it("(b3) another creature's action does not spend it", async () => {
    const s = setup({ live });
    await mimic(s);
    await onCasterAction(s.b.combat, "t1", { kind: "strike", name: "Fist" });
    expect(record(s)).toBeDefined();
    expect(s.unsetFlag).not.toHaveBeenCalled();
  });

  it("(c) the caster's turn ending spends it; another creature's turn ending does not", async () => {
    const s = setup({ live });
    await mimic(s);
    await onCasterTurnEnd(s.b.combat, "t1");
    expect(record(s)).toBeDefined();
    await onCasterTurnEnd(s.b.combat, "src");
    expect(record(s)).toBeUndefined();
  });

  it("(d) the caster defeated, and the caster's combatant deleted, each spend it; another creature's do not", async () => {
    for (const how of ["defeated", "deleted"]) {
      const s = setup({ live });
      await mimic(s);
      await onCasterGone(s.b.combat, "t2");
      expect(record(s)).toBeDefined();
      await onCasterGone(s.b.combat, "src");
      expect(record(s), how).toBeUndefined();
    }
  });

  it("(e) a new Sound Mimicry that overwrites an existing record replaces it: one record, the new caster and round", async () => {
    const s = setup({ live });
    await mimic(s);
    await s.b.combat.setFlag(MODULE_ID, "soundMimicry", { casterId: "someone-else", round: 0, deceivedIds: ["t3"] });
    s.b.combat.round = 2;
    await mimic(s);
    expect(record(s)).toEqual({ casterId: "src", round: 2, deceivedIds: ["t1", "t2"] });
  });

  it("(f) Sound Mimicry that deceives nobody writes NO record (and spends the one it replaces); one that deceives someone writes deceivedIds non-empty", async () => {
    const none = setup({ live, roll: { total: 3, natural: 2 } });
    await mimic(none);
    expect(none.setFlag.mock.calls.filter(([, key]) => key === "soundMimicry")).toEqual([]);
    expect(record(none)).toBeUndefined();
    const old = setup({ live, roll: { total: 3, natural: 2 } });
    await old.b.combat.setFlag(MODULE_ID, "soundMimicry", { casterId: "src", round: 1, deceivedIds: ["t1"] });
    await mimic(old);
    expect(record(old)).toBeUndefined(); // the stale record is replaced by nothing
    const some = setup({ live });
    await mimic(some);
    expect(record(some).deceivedIds.length).toBeGreaterThan(0);
  });

  it("(g) spendSoundMimicry on a combat with no record returns false and calls nothing; with one it returns true", async () => {
    const s = setup({ live });
    expect(await spendSoundMimicry(s.b.combat, "test")).toBe(false);
    expect(s.unsetFlag).not.toHaveBeenCalled();
    await mimic(s);
    expect(await spendSoundMimicry(s.b.combat, "test")).toBe(true);
    expect(await spendSoundMimicry(s.b.combat, "test")).toBe(false);
    expect(s.unsetFlag).toHaveBeenCalledTimes(1);
  });

  it("never throws: a failing unsetFlag is logged and reads as not spent", async () => {
    const s = setup({ live });
    await mimic(s);
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.b.combat.unsetFlag = vi.fn(async () => { throw new Error("write refused"); });
    expect(await spendSoundMimicry(s.b.combat, "test")).toBe(false);
    expect(await spendSoundMimicry(null, "test")).toBe(false);
  });
});

describe("the hooks that spend the record", () => {
  function hooksOf(s, isGm = () => true) {
    const handlers = {};
    registerSoundMimicryHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isGm });
    const combatant = (id) => ({ id, parent: s.b.combat, combat: s.b.combat });
    return { handlers, combatant };
  }
  it("pf2e.endTurn, updateCombatant (defeated) and deleteCombatant spend the caster's record; only the active GM acts", async () => {
    const s = setup();
    const { handlers, combatant } = hooksOf(s);
    expect(Object.keys(handlers).sort()).toEqual(["deleteCombatant", "pf2e.endTurn", "updateCombatant"]);
    await mimic(s);
    await handlers["pf2e.endTurn"][0](combatant("t1"), s.b.combat);
    expect(record(s)).toBeDefined();
    await handlers["pf2e.endTurn"][0](combatant("src"), s.b.combat);
    expect(record(s)).toBeUndefined();
    await mimic(s);
    await handlers.updateCombatant[0](combatant("src"), { hidden: true });
    expect(record(s)).toBeDefined(); // not a defeat
    await handlers.updateCombatant[0](combatant("src"), { defeated: true });
    expect(record(s)).toBeUndefined();
    await mimic(s);
    await handlers.deleteCombatant[0](combatant("src"));
    expect(record(s)).toBeUndefined();
    await mimic(s);
    const off = hooksOf(s, () => false);
    await off.handlers["pf2e.endTurn"][0](off.combatant("src"), s.b.combat);
    await off.handlers.deleteCombatant[0](off.combatant("src"));
    expect(record(s)).toBeDefined(); // a non-GM client touches nothing
  });
});

describe("module.mjs wiring", () => {
  it("registers the spend hooks through safeRegister with the active-GM check", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('safeRegister("registerSoundMimicryHooks", () => registerSoundMimicryHooks(Hooks, { isGm: isActiveGmClient }))');
  });
});
