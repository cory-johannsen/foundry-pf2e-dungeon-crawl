// tests/creature-events.test.mjs
import { describe, it, expect } from "vitest";
import {
  buildEvent, appendEvent, rollTurn, snapshotHeld, emptyLog,
  lastActionWas, usedAbilityRecently, heldCreatureTookDamage,
  getCreatureLog, setCreatureLog, clearCreatureEvents, sizeAtMost, predicateProblems, struckAndHitThisTurn,
  strikeDamageFormula,
} from "../scripts/creature-events.mjs";
import { lastActionSatisfies } from "../scripts/npc-strike-shapes.mjs";
import { initAgentTurnState, recordLastAction, lastActionTypeOf } from "../scripts/agent-candidates.mjs";

// #1688: the per-creature event log and the three history predicates over it.

function fakeCombat() {
  const flags = {};
  return {
    flags,
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    unsetFlag: async (_m, key) => { delete flags[key]; },
  };
}
const meta = (extra = {}) => ({ round: 1, index: 0, worldTime: 1000, ...extra });
const strike = (slug, outcome, targetId = "pc", extra = {}) => ({ slug, targetId, outcome, ...extra });
const strikeEvent = (records, extra = {}) =>
  buildEvent({ type: "strike", actionSlug: records.at(-1).slug, targetId: records.at(-1).targetId }, records.at(-1).outcome, meta({ strikeRecords: records, ...extra }));
const logOf = (...events) => events.reduce(appendEvent, emptyLog());
const noCtx = { conditionsOf: () => [], traitsOf: () => [] };

describe("buildEvent (#1688)", () => {
  it("a Strike: outcome, target, limb and damaged from the strike records", () => {
    const event = strikeEvent([strike("feeding-tendril", "success")]);
    expect(event).toEqual({
      round: 1, index: 0, worldTime: 1000, kind: "strike", name: "feeding-tendril", outcome: "success",
      targetIds: ["pc"], damagedIds: ["pc"], limb: "feeding-tendril",
    });
  });
  it("a missed Strike damaged nobody", () => {
    const event = strikeEvent([strike("jaws", "failure")]);
    expect(event).toMatchObject({ outcome: "failure", damagedIds: [] });
  });
  it("a hit the record marks as dealing no damage is a success, not damaged", () => {
    const event = strikeEvent([strike("jaws", "success", "pc", { damaged: false })]);
    expect(event).toMatchObject({ outcome: "success", damagedIds: [] });
  });
  it("a multi-Strike records its final Strike (as lastAction does): outcome, limb, target", () => {
    const event = buildEvent(
      { type: "multiStrike", targetId: "a" }, null,
      meta({ strikeRecords: [strike("claw", "criticalSuccess", "a"), strike("jaws", "failure", "b")] }),
    );
    expect(event).toMatchObject({ kind: "strike", outcome: "failure", limb: "jaws", targetIds: ["b"], damagedIds: [] });
  });
  it("a Strike-plus npcMove is a strike entry", () => {
    const event = buildEvent({ type: "npcMove", kind: "strike", name: "Pounce" }, { performed: true }, meta({ strikeRecords: [strike("claw", "success")] }));
    expect(event.kind).toBe("strike");
  });
  it("a Fly records its mode and feet", () => {
    const event = buildEvent({ type: "npcMove", kind: "move", name: "Fly" }, { performed: true, move: { mode: "fly", feet: 45 } }, meta());
    expect(event).toMatchObject({ kind: "move", name: "Fly", move: { mode: "fly", feet: 45 } });
  });
  it("a stride takes its move from the funnel's measurement", () => {
    const event = buildEvent({ type: "stride", posture: "approach" }, "moved", meta({ move: { mode: "land", feet: 25 } }));
    expect(event).toMatchObject({ kind: "move", move: { mode: "land", feet: 25 } });
  });
  it("a stride that did not move records nothing", () => {
    expect(buildEvent({ type: "stride", posture: "approach" }, "no-speed", meta())).toBeNull();
  });
  it("an ability is named from the funnel's resolved item name", () => {
    const event = buildEvent({ type: "npcSelf", itemId: "i1" }, { performed: true }, meta({ name: "Arcane Strike" }));
    expect(event).toMatchObject({ kind: "ability", name: "Arcane Strike", targetIds: [], damagedIds: [] });
  });
  it("an ability is named from candidate.name when the funnel gave none", () => {
    expect(buildEvent({ type: "npcAbility", name: "Frightful Presence", affectedIds: ["a"] }, { performed: true }, meta())).toMatchObject({
      kind: "ability", name: "Frightful Presence", targetIds: ["a"],
    });
  });
  it("a breath weapon damaged every target that did not critically succeed", () => {
    const event = buildEvent(
      { type: "breathWeapon", itemId: "i1", affectedIds: ["a", "b", "c"] },
      [{ targetId: "a", outcome: "failure" }, { targetId: "b", outcome: "criticalSuccess" }, { targetId: "c", outcome: "success" }],
      meta({ name: "Soulfire Breath" }),
    );
    expect(event).toMatchObject({ kind: "ability", name: "Soulfire Breath", targetIds: ["a", "b", "c"], damagedIds: ["a", "c"] });
  });
  it("an executor-reported damagedIds is used as is", () => {
    const event = buildEvent({ type: "npcAbility", name: "Burst", affectedIds: ["a", "b"] }, { performed: true, damagedIds: ["b"] }, meta());
    expect(event.damagedIds).toEqual(["b"]);
  });
  it("a cast records kind cast and its target", () => {
    const event = buildEvent({ type: "cast", spellId: "s", targetId: "t" }, { outcome: "failure" }, meta({ name: "Fireball" }));
    expect(event).toMatchObject({ kind: "cast", name: "Fireball", targetIds: ["t"] });
  });
  it("a skipped or empty result records nothing", () => {
    expect(buildEvent({ type: "strike", actionSlug: "claw", targetId: "pc" }, { skipped: "target out of reach" }, meta())).toBeNull();
    expect(buildEvent({ type: "cast", spellId: "s", targetId: "t" }, undefined, meta())).toBeNull();
  });
});

describe("log lifetime (#1688)", () => {
  const e = (name, extra = {}) => ({ round: 1, index: 0, worldTime: 0, kind: "ability", name, targetIds: [], damagedIds: [], ...extra });
  it("appendEvent adds to the current turn without mutating", () => {
    const log = emptyLog();
    const next = appendEvent(log, e("A"));
    expect(log.current).toEqual([]);
    expect(next.current).toHaveLength(1);
  });
  it("rollTurn: current becomes previous; the turn after that it is gone", () => {
    const one = rollTurn(logOf(e("A")));
    expect(one.previous.map((x) => x.name)).toEqual(["A"]);
    expect(one.current).toEqual([]);
    const two = rollTurn(one);
    expect(two.previous).toEqual([]);
  });
  it("rollTurn keeps the held-HP snapshot", () => {
    const rolled = rollTurn(snapshotHeld(emptyLog(), { g: 12 }));
    expect(rolled.heldHpAtTurnEnd).toEqual({ g: 12 });
  });
  it("snapshotHeld replaces the whole snapshot", () => {
    const log = snapshotHeld(snapshotHeld(emptyLog(), { g: 12 }), { h: 3 });
    expect(log.heldHpAtTurnEnd).toEqual({ h: 3 });
  });
  it("the flag helpers round-trip per combatant and clear at combat end", async () => {
    const combat = fakeCombat();
    expect(getCreatureLog(combat, "c1")).toEqual(emptyLog());
    await setCreatureLog(combat, "c1", logOf(e("A")));
    await setCreatureLog(combat, "c2", logOf(e("B")));
    expect(getCreatureLog(combat, "c1").current[0].name).toBe("A");
    expect(getCreatureLog(combat, "c2").current[0].name).toBe("B");
    await clearCreatureEvents(combat);
    expect(getCreatureLog(combat, "c1")).toEqual(emptyLog());
    expect(combat.flags.creatureEvents).toBeUndefined();
  });
  it("tolerates a missing combat", async () => {
    expect(getCreatureLog(null, "c1")).toEqual(emptyLog());
    await clearCreatureEvents(null);
  });
});

describe("lastActionWas (#1688)", () => {
  const fly = (feet, mode = "fly") => buildEvent({ type: "npcMove", kind: "move", name: "Fly" }, { performed: true, move: { mode, feet } }, meta());
  const rime = { kind: "move", mode: "fly", minFeet: 40 };
  it("a Fly of 40 ft satisfies Rime Shield; 35 ft does not", () => {
    expect(lastActionWas(logOf(fly(40)), rime, noCtx)).toBe(true);
    expect(lastActionWas(logOf(fly(45)), rime, noCtx)).toBe(true);
    expect(lastActionWas(logOf(fly(35)), rime, noCtx)).toBe(false);
  });
  it("a 40 ft move in land mode is not a Fly", () => {
    expect(lastActionWas(logOf(fly(40, "land")), rime, noCtx)).toBe(false);
  });
  it("an empty log, or a move with no recorded distance, is false", () => {
    expect(lastActionWas(emptyLog(), rime, noCtx)).toBe(false);
    const bare = buildEvent({ type: "npcMove", kind: "move", name: "Fly" }, { performed: true }, meta());
    expect(lastActionWas(logOf(bare), rime, noCtx)).toBe(false);
  });
  it("an action two back is not the last action", () => {
    const log = logOf(fly(40), strikeEvent([strike("claw", "success")]));
    expect(lastActionWas(log, rime, noCtx)).toBe(false);
    expect(lastActionWas(log, { kind: "strike" }, noCtx)).toBe(true);
  });
  it("the previous turn's last entry is not the last action", () => {
    expect(lastActionWas(rollTurn(logOf(fly(40))), rime, noCtx)).toBe(false);
  });
  it("name matches slug-normalized (Arcane Strike, Soulfire Breath)", () => {
    const arcane = buildEvent({ type: "npcSelf" }, { performed: true }, meta({ name: "Arcane Strike" }));
    expect(lastActionWas(logOf(arcane), { name: "Arcane Strike" }, noCtx)).toBe(true);
    expect(lastActionWas(logOf(arcane), { name: "arcane-strike" }, noCtx)).toBe(true);
    expect(lastActionWas(logOf(arcane), { name: "Soulfire Breath" }, noCtx)).toBe(false);
  });
  it("a missed Strike fails success; a hit passes; the wrong limb fails", () => {
    const feed = { kind: "strike", limb: "feeding tendril", success: true };
    expect(lastActionWas(logOf(strikeEvent([strike("feeding-tendril", "success")])), feed, noCtx)).toBe(true);
    expect(lastActionWas(logOf(strikeEvent([strike("feeding-tendril", "criticalSuccess")])), feed, noCtx)).toBe(true);
    expect(lastActionWas(logOf(strikeEvent([strike("feeding-tendril", "failure")])), feed, noCtx)).toBe(false);
    expect(lastActionWas(logOf(strikeEvent([strike("claw", "success")])), feed, noCtx)).toBe(false);
  });
  it("success versus damaged: a fully resisted hit is a success, not damaged", () => {
    const resisted = logOf(strikeEvent([strike("jaws", "success", "pc", { damaged: false })]));
    expect(lastActionWas(resisted, { kind: "strike", limb: "jaws", success: true }, noCtx)).toBe(true);
    expect(lastActionWas(resisted, { kind: "strike", limb: "jaws", success: true, damaged: true }, noCtx)).toBe(false);
    const hit = logOf(strikeEvent([strike("jaws", "success")]));
    expect(lastActionWas(hit, { kind: "strike", limb: "jaws", success: true, damaged: true }, noCtx)).toBe(true);
  });
  it("the target filter reads the first target's condition (Feast on Illness)", () => {
    const feast = { kind: "strike", limb: "pseudopod", success: true, target: { condition: "sickened" } };
    const log = logOf(strikeEvent([strike("pseudopod", "success", "pc")]));
    expect(lastActionWas(log, feast, { conditionsOf: (id) => (id === "pc" ? ["sickened"] : []), traitsOf: () => [] })).toBe(true);
    expect(lastActionWas(log, feast, { conditionsOf: () => ["frightened"], traitsOf: () => [] })).toBe(false);
    expect(lastActionWas(log, feast, noCtx)).toBe(false);
  });
  it("the target filter reads a trait", () => {
    const log = logOf(strikeEvent([strike("claw", "success", "pc")]));
    expect(lastActionWas(log, { target: { trait: "undead" } }, { conditionsOf: () => [], traitsOf: () => ["undead"] })).toBe(true);
    expect(lastActionWas(log, { target: { trait: "undead" } }, noCtx)).toBe(false);
  });
  it("a bare predicate is true for any last action; an unknown field never passes silently", () => {
    expect(lastActionWas(logOf(fly(10)), {}, noCtx)).toBe(true);
    expect(lastActionWas(logOf(fly(10)), { kind: "cast" }, noCtx)).toBe(false);
  });

  describe("agrees with lastActionSatisfies for the same Strike cases", () => {
    const cases = [
      { label: "hit", records: [strike("claw", "success")] },
      { label: "critical hit", records: [strike("claw", "criticalSuccess")] },
      { label: "miss", records: [strike("claw", "failure")] },
      { label: "critical miss", records: [strike("claw", "criticalFailure")] },
      { label: "other limb", records: [strike("jaws", "success")] },
      { label: "multi-Strike ending on a miss", records: [strike("claw", "success"), strike("claw", "failure")] },
      { label: "multi-Strike ending on a hit", records: [strike("claw", "failure"), strike("claw", "success")] },
    ];
    const pairs = [
      [{ kind: "strike" }, [{ type: "lastActionWasStrike" }]],
      [{ kind: "strike", success: true }, [{ type: "lastStrikeHit" }]],
      [{ kind: "strike", limb: "claw" }, [{ type: "lastStrikeLimb", value: "claw" }]],
      [{ kind: "strike", limb: "claws", success: true }, [{ type: "lastStrikeLimb", value: "claw" }, { type: "lastStrikeHit" }]],
      [{ kind: "strike", damaged: true }, [{ type: "lastActionDealtDamage" }]],
    ];
    for (const c of cases) {
      for (const [mine, theirs] of pairs) {
        it(`${c.label}: ${JSON.stringify(mine)}`, () => {
          const turn = recordLastAction(initAgentTurnState(), { type: "strike", strikeRecords: c.records });
          const expected = lastActionSatisfies(turn.lastAction, theirs);
          expect(lastActionWas(logOf(strikeEvent(c.records)), mine, noCtx)).toBe(expected);
        });
      }
    }
    it("a non-Strike last action satisfies neither", () => {
      const turn = recordLastAction(initAgentTurnState(), { type: lastActionTypeOf({ type: "npcSelf" }) });
      expect(lastActionSatisfies(turn.lastAction, [{ type: "lastActionWasStrike" }])).toBe(false);
      const arcane = buildEvent({ type: "npcSelf" }, { performed: true }, meta({ name: "Arcane Strike" }));
      expect(lastActionWas(logOf(arcane), { kind: "strike" }, noCtx)).toBe(false);
    });
  });
});

describe("usedAbilityRecently (#1688)", () => {
  const ability = (name, worldTime) => buildEvent({ type: "npcSelf" }, { performed: true }, meta({ name, worldTime }));
  const at = (worldTime) => ({ round: 3, worldTime });
  it("turn: this turn's entries only", () => {
    const log = logOf(ability("Rend", 0));
    expect(usedAbilityRecently(log, { name: "Rend", window: "turn" }, at(10))).toBe(true);
    expect(usedAbilityRecently(rollTurn(log), { name: "Rend", window: "turn" }, at(10))).toBe(false);
  });
  it("lastTurn: the previous turn's entries only", () => {
    const log = logOf(ability("Rend", 0));
    expect(usedAbilityRecently(log, { name: "Rend", window: "lastTurn" }, at(10))).toBe(false);
    expect(usedAbilityRecently(rollTurn(log), { name: "Rend", window: "lastTurn" }, at(10))).toBe(true);
    expect(usedAbilityRecently(rollTurn(rollTurn(log)), { name: "Rend", window: "lastTurn" }, at(10))).toBe(false);
  });
  it("minute: just inside 60 s counts, just outside does not", () => {
    const log = logOf(ability("Rend", 1000));
    expect(usedAbilityRecently(log, { name: "Rend", window: "minute" }, at(1059))).toBe(true);
    expect(usedAbilityRecently(log, { name: "Rend", window: "minute" }, at(1060))).toBe(true);
    expect(usedAbilityRecently(log, { name: "Rend", window: "minute" }, at(1061))).toBe(false);
  });
  it("minute covers the previous turn too; an entry with no worldTime never matches", () => {
    const log = rollTurn(logOf(ability("Rend", 1000)));
    expect(usedAbilityRecently(log, { name: "Rend", window: "minute" }, at(1030))).toBe(true);
    const bare = { round: 1, index: 0, kind: "ability", name: "Rend", targetIds: [], damagedIds: [] };
    expect(usedAbilityRecently(logOf(bare), { name: "Rend", window: "minute" }, at(1))).toBe(false);
  });
  // #1864: Punishing Momentum's requirement names Powerful Dive, which logs as a Strike or move, not an ability.
  it("an optional kind names another event kind, or any (default stays ability)", () => {
    const dive = (type) => buildEvent({ type, kind: type === "npcMove" ? "strike" : undefined, itemId: "x" }, { performed: true }, meta({ name: "Powerful Dive", strikeRecords: [strike("claw", "success")] }));
    const struck = logOf(dive("npcMove"));
    expect(struck.current[0].kind).toBe("strike");
    const p = { name: "Powerful Dive", window: "turn" };
    expect(usedAbilityRecently(struck, p, at(1))).toBe(false);
    expect(usedAbilityRecently(struck, { ...p, kind: "strike" }, at(1))).toBe(true);
    expect(usedAbilityRecently(struck, { ...p, kind: "move" }, at(1))).toBe(false);
    expect(usedAbilityRecently(struck, { ...p, kind: "any" }, at(1))).toBe(true);
    expect(usedAbilityRecently(rollTurn(struck), { ...p, kind: "any" }, at(1))).toBe(false);
    expect(usedAbilityRecently(logOf(ability("Rend", 0)), { name: "Rend", window: "turn", kind: "any" }, at(1))).toBe(true);
    expect(usedAbilityRecently(logOf(ability("Rend", 0)), { name: "Rend", window: "turn" }, at(1))).toBe(true);
  });
  it("predicateProblems accepts kind any or an event kind and rejects others", () => {
    const base = { type: "usedAbilityRecently", name: "Powerful Dive", window: "turn" };
    for (const kind of ["any", "strike", "move", "ability"]) expect(predicateProblems({ ...base, kind })).toEqual([]);
    expect(predicateProblems({ ...base, kind: "bogus" })).not.toEqual([]);
    expect(predicateProblems(base)).toEqual([]);
  });
  it("only ability entries of that name count", () => {
    const log = logOf(strikeEvent([strike("rend", "success")]), ability("Other", 0));
    expect(usedAbilityRecently(log, { name: "Rend", window: "turn" }, at(1))).toBe(false);
  });
  it("an unknown window is false", () => {
    expect(usedAbilityRecently(logOf(ability("Rend", 0)), { name: "Rend", window: "week" }, at(1))).toBe(false);
  });
});

describe("heldCreatureTookDamage (#1688)", () => {
  const predicate = { source: "swallowed", noOtherAction: true };
  const hp = (map) => (id) => map[id];
  const action = { round: 1, index: 0, worldTime: 0, kind: "ability", name: "Bite", targetIds: [], damagedIds: [] };
  it("damage after the turn-end snapshot counts", () => {
    const log = snapshotHeld(emptyLog(), { g: 20 });
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["g"], hpOf: hp({ g: 14 }) })).toBe(true);
  });
  it("no change, or healing, since the snapshot does not count (damage before it is already in it)", () => {
    const log = snapshotHeld(emptyLog(), { g: 14 });
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["g"], hpOf: hp({ g: 14 }) })).toBe(false);
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["g"], hpOf: hp({ g: 18 }) })).toBe(false);
  });
  it("a second action this turn blocks it", () => {
    const log = appendEvent(snapshotHeld(emptyLog(), { g: 20 }), action);
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["g"], hpOf: hp({ g: 5 }) })).toBe(false);
  });
  it("a creature held after the snapshot has none and gives no damage", () => {
    const log = snapshotHeld(emptyLog(), { g: 20 });
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["late"], hpOf: hp({ late: 1 }) })).toBe(false);
  });
  it("a creature no longer held (left) does not count", () => {
    const log = snapshotHeld(emptyLog(), { g: 20 });
    expect(heldCreatureTookDamage(log, predicate, { heldIds: [], hpOf: hp({ g: 1 }) })).toBe(false);
  });
  it("any one of several held creatures suffices; an unreadable HP is false", () => {
    const log = snapshotHeld(emptyLog(), { a: 10, b: 10 });
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["a", "b"], hpOf: hp({ a: 10, b: 9 }) })).toBe(true);
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["a"], hpOf: hp({}) })).toBe(false);
  });
  it("survives the turn rollover (the snapshot is taken at the end of the previous turn)", () => {
    const log = rollTurn(snapshotHeld(emptyLog(), { g: 20 }));
    expect(heldCreatureTookDamage(log, predicate, { heldIds: ["g"], hpOf: hp({ g: 19 }) })).toBe(true);
  });
});

describe("killed and target size (#1702)", () => {
  const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
  it("sizeAtMost orders tiny < sm < med < lg < huge < grg", () => {
    for (let i = 0; i < SIZES.length; i++) for (let j = 0; j < SIZES.length; j++) expect(sizeAtMost(SIZES[i], SIZES[j])).toBe(i <= j);
  });
  it("an unknown size or limit is false", () => {
    expect(sizeAtMost("colossal", "med")).toBe(false);
    expect(sizeAtMost("med", "colossal")).toBe(false);
    expect(sizeAtMost(null, "med")).toBe(false);
    expect(sizeAtMost(undefined, "med")).toBe(false);
  });
  it("a Strike event carries killed and targetSize from the record", () => {
    expect(strikeEvent([strike("jaws", "success", "pc", { killed: true, targetSize: "med" })])).toMatchObject({ killed: true, targetSize: "med" });
    expect(strikeEvent([strike("jaws", "success", "pc", { killed: false, targetSize: "lg" })])).toMatchObject({ killed: false, targetSize: "lg" });
  });
  it("an unread kill state and size are left off the event", () => {
    const event = strikeEvent([strike("jaws", "success")]);
    expect(event).not.toHaveProperty("killed");
    expect(event).not.toHaveProperty("targetSize");
  });
  const kill = (size, killed = true) => logOf(strikeEvent([strike("jaws", "success", "pc", { killed, targetSize: size })]));
  it("lastActionWas killed + targetSizeAtMost: a Medium kill passes, a Large kill and a non-kill fail", () => {
    const p = { kind: "strike", killed: true, targetSizeAtMost: "med" };
    expect(lastActionWas(kill("med"), p, noCtx)).toBe(true);
    expect(lastActionWas(kill("tiny"), p, noCtx)).toBe(true);
    expect(lastActionWas(kill("lg"), p, noCtx)).toBe(false);
    expect(lastActionWas(kill("med", false), p, noCtx)).toBe(false);
    expect(lastActionWas(kill(null), p, noCtx)).toBe(false);
  });
  it("the validator accepts killed:true and a known targetSizeAtMost and rejects others", () => {
    expect(predicateProblems({ type: "lastActionWas", kind: "strike", killed: true, targetSizeAtMost: "med" })).toEqual([]);
    expect(predicateProblems({ type: "lastActionWas", kind: "strike", killed: false })).not.toEqual([]);
    expect(predicateProblems({ type: "lastActionWas", kind: "strike", targetSizeAtMost: "colossal" })).not.toEqual([]);
    expect(predicateProblems({ type: "lastActionWas", kind: "move", killed: true })).not.toEqual([]);
  });
});

describe("struckAndHitThisTurn (#1874)", () => {
  // Live shape: the log is the combat flag value for the combatant, { current, previous, heldHpAtTurnEnd }; a strike event's
  // targetIds are COMBATANT ids (dungeon-combat.mjs recordCreatureEvent -> buildEvent from the strike records' targetId).
  const hit = (target, outcome = "success", round = 1) => strikeEvent([strike("longsword", outcome, target)], { round });
  it("true after a Strike that hit that creature this turn (success and critical success)", () => {
    expect(struckAndHitThisTurn(logOf(hit("orc")), "orc")).toBe(true);
    expect(struckAndHitThisTurn(logOf(hit("orc", "criticalSuccess")), "orc")).toBe(true);
  });
  it("false after a miss, a critical miss, a hit on another creature", () => {
    expect(struckAndHitThisTurn(logOf(hit("orc", "failure")), "orc")).toBe(false);
    expect(struckAndHitThisTurn(logOf(hit("orc", "criticalFailure")), "orc")).toBe(false);
    expect(struckAndHitThisTurn(logOf(hit("goblin")), "orc")).toBe(false);
  });
  it("false for a hit only in the previous turn", () => {
    expect(struckAndHitThisTurn(rollTurn(logOf(hit("orc"))), "orc")).toBe(false);
  });
  it("true when an earlier Strike hit and a later one missed the same creature", () => {
    expect(struckAndHitThisTurn(logOf(hit("orc"), hit("orc", "failure")), "orc")).toBe(true);
  });
  it("a non-strike event that names the creature does not count", () => {
    const cast = buildEvent({ type: "castAttack", targetId: "orc" }, { outcome: "success" }, meta());
    expect(struckAndHitThisTurn(logOf(cast), "orc")).toBe(false);
  });
  it("false for an empty, missing or malformed log, or a missing id", () => {
    expect(struckAndHitThisTurn(emptyLog(), "orc")).toBe(false);
    for (const bad of [null, undefined, {}, "x", { current: "x" }, { current: [null, 3, { kind: "strike" }] }]) expect(struckAndHitThisTurn(bad, "orc")).toBe(false);
    expect(struckAndHitThisTurn(logOf(hit("orc")), undefined)).toBe(false);
  });
  it("reads the stored combat-flag log (getCreatureLog) the way the funnel wrote it", async () => {
    const combat = fakeCombat();
    await setCreatureLog(combat, "mag", logOf(hit("orc")));
    expect(struckAndHitThisTurn(getCreatureLog(combat, "mag"), "orc")).toBe(true);
    expect(struckAndHitThisTurn(getCreatureLog(combat, "other"), "orc")).toBe(false);
  });
});

describe("a Spellstrike's Strike is a strike event (#1874)", () => {
  // executeSpellstrike returns strikeRecords and applyAgentDecision's funnel passes strikeRecordsOf(candidate, result); before #1874
  // the candidate type "feat" made the event an "ability" with no outcome, so a Spellstrike hit never counted as "hit with a Strike".
  const candidate = { type: "feat", kind: "spellstrike", name: "Spellstrike", targetId: "orc" };
  it("a spellstrike feat candidate with a strike record is a strike event carrying the outcome and target", () => {
    const event = buildEvent(candidate, { performed: true }, meta({ strikeRecords: [strike("longsword", "success", "orc")] }));
    expect(event).toMatchObject({ kind: "strike", outcome: "success", targetIds: ["orc"], damagedIds: ["orc"] });
    expect(struckAndHitThisTurn(logOf(event), "orc")).toBe(true);
  });
  it("a missed Spellstrike is a strike event that does not count as a hit", () => {
    const event = buildEvent(candidate, { performed: true }, meta({ strikeRecords: [strike("longsword", "failure", "orc")] }));
    expect(event.kind).toBe("strike");
    expect(struckAndHitThisTurn(logOf(event), "orc")).toBe(false);
  });
  it("other feats (and the recharge kinds) stay ability events", () => {
    expect(buildEvent({ type: "feat", kind: "spellstrikeRecharge", name: "Recharge Spellstrike" }, { performed: true }, meta()).kind).toBe("ability");
    expect(buildEvent({ type: "feat", kind: "targetedAction", name: "X", targetId: "orc" }, { performed: true }, meta()).kind).toBe("ability");
  });
});

describe("strikeDamageFormula (#1587)", () => {
  const melee = (name, slug, rolls) => ({ type: "melee", name, slug, system: { damageRolls: rolls } });
  const fangs = melee("Fangs", "fangs", { a: { damage: "3d4+7", damageType: "piercing" } });
  it("reads the named melee item's damage rolls as one typed DamageRoll formula", () => {
    expect(strikeDamageFormula([melee("Dagger", "dagger", { x: { damage: "1d4", damageType: "slashing" } }), fangs], "fangs")).toBe("(3d4+7)[piercing]");
    expect(strikeDamageFormula([melee("Claw", "claw", { a: { damage: "1d6+2", damageType: "slashing" }, b: { damage: "1d6", damageType: "fire" } })], "claw")).toBe("(1d6+2)[slashing] + (1d6)[fire]");
  });
  it("reads the live shape: a null slug, spaced formulas, null categories and two rolls (a live Jaws item)", () => {
    const live = { type: "melee", name: "Jaws", slug: null, system: { damageRolls: { JGwhH2NpE2DVcmjj: { damage: "2d12 + 7", damageType: "piercing", category: null }, jzrOMpQFoNM0Ws7a: { damage: "1d6", damageType: "spirit", category: null } } } };
    expect(strikeDamageFormula([live], "jaws")).toBe("(2d12 + 7)[piercing] + (1d6)[spirit]");
    const cat = { ...live, system: { damageRolls: { a: { damage: "1d6", damageType: "fire", category: "persistent" }, b: { damage: "1d4", damageType: "fire", category: "precision" } } } };
    expect(strikeDamageFormula([cat], "jaws")).toBe("(1d6)[persistent,fire] + (1d4)[precision,fire]");
  });
  it("matches the limb by slug or by name, normalised like the log's limb, in an Array, a Set or a Collection-like", () => {
    expect(strikeDamageFormula(new Set([fangs]), "Fang")).toBe("(3d4+7)[piercing]");
    expect(strikeDamageFormula({ [Symbol.iterator]: function* () { yield fangs; } }, "fangs")).toBe("(3d4+7)[piercing]");
    expect(strikeDamageFormula([melee("Bite", "fangs", fangs.system.damageRolls)], "fangs")).toBe("(3d4+7)[piercing]"); // slug differs from the name
    expect(strikeDamageFormula([melee("Fangs", undefined, fangs.system.damageRolls)], "fangs")).toBe("(3d4+7)[piercing]"); // name only
    expect(strikeDamageFormula([melee("Fangs", null, fangs.system.damageRolls)], "fangs")).toBe("(3d4+7)[piercing]");
  });
  it("is null for another limb, a non-melee item, no rolls, a roll missing its damage or type, or no limb", () => {
    expect(strikeDamageFormula([fangs], "claw")).toBeNull();
    expect(strikeDamageFormula([{ ...fangs, type: "weapon" }], "fangs")).toBeNull();
    expect(strikeDamageFormula([melee("Fangs", "fangs", {})], "fangs")).toBeNull();
    expect(strikeDamageFormula([melee("Fangs", "fangs", undefined)], "fangs")).toBeNull();
    expect(strikeDamageFormula([melee("Fangs", "fangs", { a: { damage: "3d4+7" } })], "fangs")).toBeNull();
    expect(strikeDamageFormula([melee("Fangs", "fangs", { a: { damage: "  ", damageType: "piercing" } })], "fangs")).toBeNull();
    expect(strikeDamageFormula([melee("Fangs", "fangs", { a: { damage: "3d4+7", damageType: "piercing" }, b: { damage: "1d6" } })], "fangs")).toBeNull();
    expect(strikeDamageFormula([fangs], undefined)).toBeNull();
    expect(strikeDamageFormula([fangs], "")).toBeNull();
    expect(strikeDamageFormula([melee("", "", fangs.system.damageRolls)], "")).toBeNull();
    expect(strikeDamageFormula(null, "fangs")).toBeNull();
    expect(strikeDamageFormula([null, undefined], "fangs")).toBeNull();
  });
});
