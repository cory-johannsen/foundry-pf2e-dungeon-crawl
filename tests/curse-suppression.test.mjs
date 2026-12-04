import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  suppressCurse,
  restoreCurse,
  shouldSuppressCurse,
  humanSuppressCurse,
  bestDamageTypeOf,
  cursedDamageType,
  buildCurseRecord,
  postCurseCard,
  bindCurseCard,
} from "../scripts/curse.mjs";
import { suppressCurseCandidates, executeSuppressCurse, onCombatantTurnStart } from "../scripts/save-outcome-hooks.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const RULES = [{ key: "DamageAlteration", selectors: ["damage"], mode: "override", property: "damage-type", value: "fire" }];

/** A stateful effect fake: update() applies dotted keys to its data. */
function makeEffect({ suppressible = true, rules = RULES, fail = false } = {}) {
  const e = {
    id: "curse1",
    name: "All Becomes Flame",
    flags: { [MODULE]: { curse: { ...buildCurseRecord({ sourceAbility: "All Becomes Flame", actor: { level: 11 }, dc: 39, suppressible }) } } },
    system: { rules: JSON.parse(JSON.stringify(rules)) },
    update: vi.fn(async (data) => {
      if (fail) throw new Error("denied");
      for (const [key, value] of Object.entries(data)) {
        const parts = key.split(".");
        let o = e;
        for (const part of parts.slice(0, -1)) {
          o[part] ??= {};
          o = o[part];
        }
        o[parts.at(-1)] = value;
      }
    }),
  };
  return e;
}
const actorWith = (effects, extra = {}) => ({ name: "Hero", itemTypes: { effect: effects, melee: [], weapon: [] }, system: { attributes: { weaknesses: [] } }, ...extra });
const meleeOf = (type, damage = "2d8+4") => ({ system: { damageRolls: { a: { damage, damageType: type } } } });

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("shouldSuppressCurse (#1096)", () => {
  const effect = makeEffect();
  const curse = effect.flags[MODULE].curse;
  it("suppresses when the creature is weak to the cursed damage type", () => {
    const actor = actorWith([effect], { system: { attributes: { weaknesses: [{ type: "fire", value: 5 }] } } });
    expect(shouldSuppressCurse({ actor, curse, effect, bestDamageType: "fire" })).toBe(true);
  });
  it("suppresses when the curse overrides a different best damage type", () => {
    expect(shouldSuppressCurse({ actor: actorWith([effect]), curse, effect, bestDamageType: "slashing" })).toBe(true);
  });
  it("leaves a neutral curse on (the best damage type already is the cursed one)", () => {
    expect(shouldSuppressCurse({ actor: actorWith([effect]), curse, effect, bestDamageType: "fire" })).toBe(false);
  });
  it("never suppresses a non-suppressible or already suppressed curse", () => {
    const no = makeEffect({ suppressible: false });
    expect(shouldSuppressCurse({ actor: actorWith([no]), curse: no.flags[MODULE].curse, effect: no, bestDamageType: "slashing" })).toBe(false);
    expect(shouldSuppressCurse({ actor: actorWith([effect]), curse: { ...curse, suppressedUntil: {} }, effect, bestDamageType: "slashing" })).toBe(false);
  });
  it("reads the cursed type from the rules and the best type from the strongest Strike", () => {
    expect(cursedDamageType(effect)).toBe("fire");
    const actor = actorWith([], { itemTypes: { effect: [], weapon: [], melee: [meleeOf("piercing", "1d6"), meleeOf("slashing", "3d10+8")] } });
    expect(bestDamageTypeOf(actor)).toBe("slashing");
    expect(bestDamageTypeOf(actorWith([]))).toBeNull();
  });
});

describe("suppress / restore (#1096)", () => {
  it("suppression stashes and empties the rules and marks the curse; restore puts them back, a second restore is a no-op", async () => {
    const effect = makeEffect();
    const result = await suppressCurse(effect, { combat: { id: "c1", round: 2 }, combatant: { id: "k1" } });
    expect(result).toEqual({ ok: true });
    expect(effect.system.rules).toEqual([]);
    expect(effect.flags[MODULE].curse.stashedRules).toEqual(RULES);
    expect(effect.flags[MODULE].curse.suppressedUntil).toEqual({ kind: "nextTurnStart", combatId: "c1", combatantId: "k1", round: 2 });
    expect(effect.update).toHaveBeenCalledTimes(1);

    expect(await restoreCurse(effect)).toBe(true);
    expect(effect.system.rules).toEqual(RULES);
    expect(effect.flags[MODULE].curse.suppressedUntil).toBeNull();
    expect(await restoreCurse(effect)).toBe(false);
    expect(effect.update).toHaveBeenCalledTimes(2);
  });

  it("a throwing update leaves the curse untouched and reports ok: false", async () => {
    const effect = makeEffect({ fail: true });
    const result = await suppressCurse(effect, {});
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/denied/);
    expect(effect.system.rules).toEqual(RULES);
    expect(effect.flags[MODULE].curse.suppressedUntil).toBeNull();
  });

  it("refuses a non-suppressible curse and an already suppressed one", async () => {
    expect((await suppressCurse(makeEffect({ suppressible: false }), {})).ok).toBe(false);
    const effect = makeEffect();
    await suppressCurse(effect, {});
    expect((await suppressCurse(effect, {})).reason).toBe("already suppressed");
  });
});

describe("AI candidate and execution (#1096)", () => {
  it("offers a cost-1 candidate only for a worthwhile suppressible curse", () => {
    const effect = makeEffect();
    const actor = actorWith([effect]);
    const [c] = suppressCurseCandidates(actor, { actionsRemaining: 3, bestDamageType: "slashing" });
    expect(c).toMatchObject({ type: "suppressCurse", cost: 1, effectId: "curse1", name: "Suppress curse" });
    expect(suppressCurseCandidates(actor, { actionsRemaining: 3, bestDamageType: "fire" })).toEqual([]);
    expect(suppressCurseCandidates(actor, { actionsRemaining: 0, bestDamageType: "slashing" })).toEqual([]);
    expect(suppressCurseCandidates(actorWith([]), { bestDamageType: "slashing" })).toEqual([]);
  });

  it("execution suppresses the curse; a failed disable spends nothing and tells the GM", async () => {
    const ok = makeEffect();
    const combatant = { id: "k1", name: "Dragon", actor: actorWith([ok]) };
    const res = await executeSuppressCurse(combatant, { effectId: "curse1" }, { combat: { id: "c", round: 1 } });
    expect(res.performed).toBe(true);
    expect(ok.system.rules).toEqual([]);

    const bad = makeEffect({ fail: true });
    const whisper = vi.fn();
    const fail = await executeSuppressCurse({ id: "k2", name: "Dragon", actor: actorWith([bad]) }, { effectId: "curse1" }, { whisper });
    expect(fail.performed).toBe(false);
    expect(whisper).toHaveBeenCalledWith(expect.stringContaining("no action was spent"));
    expect((await executeSuppressCurse({ actor: actorWith([]) }, { effectId: "gone" }, {})).performed).toBe(false);
  });

  it("the curse returns at its bearer's next turn start with its original rules", async () => {
    const effect = makeEffect();
    await suppressCurse(effect, { combatant: { id: "k1" } });
    const announce = vi.fn();
    const combatant = { id: "k1", name: "Dragon", actor: actorWith([effect]) };
    await onCombatantTurnStart({}, combatant, { isAgentControlled: () => true, announce });
    expect(effect.system.rules).toEqual(RULES);
    expect(effect.flags[MODULE].curse.suppressedUntil).toBeNull();
    expect(announce).toHaveBeenCalledWith(expect.stringContaining("no longer suppressed"));
    announce.mockClear();
    await onCombatantTurnStart({}, combatant, { isAgentControlled: () => true, announce });
    expect(announce).not.toHaveBeenCalled();
  });
});

describe("human action (#1096)", () => {
  it("suppresses and logs a 1-cost 'Suppress curse' entry when the tracker adapter is wired", async () => {
    const effect = makeEffect();
    const appendWastedActions = vi.fn(async () => ({ written: true }));
    const announce = vi.fn();
    const res = await humanSuppressCurse(effect, { combatant: { id: "k", name: "Pc" } }, { trackerActive: () => true, appendWastedActions, announce });
    expect(res.ok).toBe(true);
    expect(res.logged).toBe(true);
    expect(appendWastedActions).toHaveBeenCalledWith(expect.anything(), { n: 1, label: "Suppress curse" });
    expect(effect.system.rules).toEqual([]);
  });

  it("only announces (spend the action by hand) without the tracker", async () => {
    const effect = makeEffect();
    const announce = vi.fn();
    const res = await humanSuppressCurse(effect, { combatant: { id: "k", name: "Pc" } }, { announce });
    expect(res).toMatchObject({ ok: true, logged: false });
    expect(announce).toHaveBeenCalledWith(expect.stringContaining("spend 1 action"));
  });

  it("a failed disable reports it and does not log anything", async () => {
    const effect = makeEffect({ fail: true });
    const appendWastedActions = vi.fn();
    const res = await humanSuppressCurse(effect, { combatant: { id: "k", name: "Pc" } }, { trackerActive: () => true, appendWastedActions });
    expect(res.ok).toBe(false);
    expect(appendWastedActions).not.toHaveBeenCalled();
  });
});

describe("curse card (#1096)", () => {
  it("is posted only for a suppressible curse on a creature with player owners, whispered to them and the GM", async () => {
    const effect = { ...makeEffect(), uuid: "Actor.pc.Item.curse1" };
    const createMessage = vi.fn(async () => {});
    const deps = { createMessage, playerOwnersOf: () => ["u1"], gmIds: () => ["gm"] };
    expect(await postCurseCard(effect, { name: "Pc", actor: { uuid: "Actor.pc" } }, deps)).toBe(true);
    const [data] = createMessage.mock.calls[0];
    expect(data.whisper.sort()).toEqual(["gm", "u1"]);
    expect(data.content).toContain('data-curse-suppress="Actor.pc.Item.curse1"');
    expect(data.flags[MODULE].curseCard.effectUuid).toBe("Actor.pc.Item.curse1");
    // No player owners / non-suppressible: still a (GM) card, but without the suppress button.
    createMessage.mockClear();
    expect(await postCurseCard(effect, { actor: {} }, { ...deps, playerOwnersOf: () => [] })).toBe(true);
    expect(createMessage.mock.calls[0][0].content).not.toContain("data-curse-suppress");
    createMessage.mockClear();
    await postCurseCard({ ...makeEffect({ suppressible: false }), uuid: "x" }, { actor: {} }, deps);
    expect(createMessage.mock.calls[0][0].content).not.toContain("data-curse-suppress");
    expect(await postCurseCard({ id: "nocurse", flags: {} }, { actor: {} }, deps)).toBe(false);
    expect(await postCurseCard(effect, {}, { ...deps, createMessage: async () => { throw new Error("x"); } })).toBe(false);
  });

  it("the button suppresses for the owner and is refused for someone else", async () => {
    const effect = makeEffect();
    effect.parent = { id: "a1", name: "Pc" };
    let handler;
    const button = { addEventListener: (_e, fn) => (handler = fn), disabled: false };
    const html = { querySelector: (sel) => (sel === "[data-curse-suppress]" ? button : null) };
    const message = { flags: { [MODULE]: { curseCard: { effectUuid: "u" } } } };
    const notify = vi.fn();
    const base = {
      fromUuid: async () => effect,
      combatantFor: () => ({ combat: { id: "c", round: 1 }, combatant: { id: "k", name: "Pc" } }),
      humanDeps: () => ({ announce: vi.fn() }),
      notify,
    };
    bindCurseCard(message, html, { ...base, canAct: () => false });
    await handler({ preventDefault() {} });
    expect(effect.system.rules).toEqual(RULES);
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/owner or the GM/));
    bindCurseCard(message, html, { ...base, canAct: () => true });
    await handler({ preventDefault() {} });
    expect(effect.system.rules).toEqual([]);
    expect(button.disabled).toBe(true);
  });
});

describe("All Becomes Flame through the existing parser (#1096)", () => {
  const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
  it("keeps suppressible on the success, failure and critical failure curses", () => {
    const e = entries.find((x) => x.name === "All Becomes Flame");
    const d = parseSaveAbility({ ...e.item, name: e.name });
    for (const k of ["success", "failure", "criticalFailure"]) {
      expect(d.degrees[k].effects[0]).toMatchObject({ kind: "damageTypeCurse", to: "fire", suppressible: true });
    }
  });
});
