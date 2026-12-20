import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf, ongoingCompulsionOf, ongoingEntryFor } from "../scripts/npc-ongoing-effects.mjs";
import { ongoingEntries, executeOngoing, ONGOING_FAMILY, linePlacements } from "../scripts/npc-ongoing-execute.mjs";
import { onAttacked, onAttackedByAnyone, runTurnEnd, handleOngoingAttack } from "../scripts/ongoing-schedule.mjs";
import { combatantAllies } from "../scripts/combat-primitives.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { board, MODULE_ID, ongoingItem } from "./helpers/ongoing-fixture.mjs";

// #2764: the Yellow Musk Creeper's Spray Pollen (pf2e 8.7.2 pathfinder-bestiary-2) as a reviewed ongoing effect: a 30-foot line or a 15-foot
// cone (whichever catches more foes), Will DC 20; any succeeded save grants 24 hours of immunity; a failure or critical failure is Fascinated
// (unlimited) and compelled toward the creeper; a hostile action by anyone against the creature or its allies ends a failure but not a critical
// failure; a new save at the end of each of its turns, a success ending it (and granting the immunity). Real item, shipped table, scripted saves.
const RAW = JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateOngoingTable(RAW);
const DAY = 86400;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const ROW = () => TABLE.find((e) => e.descriptionHash === "13f7f18b004054");
const offer = (b, actions = 3) => ongoingEntries(b.combat, b.src, b.item, ROW(), actions, b.core);
const run = (b, targetId = "t1") => executeOngoing(b.combat, b.src, b.item, { type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId, cost: 2 }, b.core);
const recordOf = (b, id = "t1") => ongoingOf(b.effectsOn(id)[0]);

describe("the shipped row", () => {
  it("loads with no problem line, pinned to the pack text's hash, group C, 2 actions, Will DC 20", () => {
    expect(problems).toEqual([]);
    const item = ongoingItem("creeper-spray");
    expect(descriptionHash(item.system.description.value)).toBe("13f7f18b004054");
    expect(ROW()).toMatchObject({ key: "ongoing|spray-pollen|yellow-musk-creeper-13f7", name: "Spray Pollen", group: "C", cost: 2, save: { stat: "will", dc: 20 }, compulsion: { kind: "moveToward" } });
    expect(ROW().shapes).toEqual([{ type: "line", rangeFeet: 30 }, { type: "cone", rangeFeet: 15 }]);
    expect(ROW().attacked).toEqual({ by: "anyone", failure: "free", criticalFailure: "keep" });
    expect(ROW().repeat).toEqual({ atTurnEnd: true });
    expect(ROW().degrees.success.immuneSeconds).toBe(DAY);
    expect(ROW().degrees.criticalSuccess.immuneSeconds).toBe(DAY);
    expect(ROW().degrees.failure).toMatchObject({ none: false, conditions: [{ slug: "fascinated", durationSeconds: null }], recordSeconds: null });
    expect(ROW().degrees.criticalFailure).toMatchObject({ none: false, conditions: [{ slug: "fascinated", durationSeconds: null }], recordSeconds: null });
  });
  it("a changed text drops the row: nothing is offered or run", async () => {
    const b = board({ ability: "creeper-spray" });
    b.item.system.description.value += "<p>Extra.</p>";
    expect(ongoingEntryFor(b.item)).toBeNull();
    expect(await run(b)).toEqual({ performed: false });
  });
  it("the validator knows the line shape, the shapes list, the turn-end repeat and the anyone rule, and rejects a malformed one", () => {
    const ok = (mutate) => { const t = structuredClone(RAW); mutate(t.entries.find((e) => e.descriptionHash === "13f7f18b004054")); return validateOngoingTable(t).problems.join(" "); };
    expect(ok(() => {})).toBe("");
    expect(ok((e) => { e.shape.type = "ray"; })).toMatch(/shape must be/);
    expect(ok((e) => { e.shapes = [{ type: "ray", rangeFeet: 30 }]; })).toMatch(/shapes must be/);
    expect(ok((e) => { e.repeat = { atTurnEnd: false }; })).toMatch(/repeat must be/);
    expect(ok((e) => { e.repeat = { atTurnEnd: true, everySeconds: 6 }; })).toMatch(/repeat must be/);
    expect(ok((e) => { e.attacked.by = "nobody"; })).toMatch(/attacked must be/);
  });
});

describe("linePlacements: a 5-foot-wide line from the source", () => {
  const tok = (gx, gy) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1 });
  const c = (id, gx, gy) => ({ id, name: id, token: tok(gx, gy) });
  const src = { id: "s", token: tok(0, 1) };
  it("catches creatures on the aim's line within the length, none beside or behind it, and lists allies apart", () => {
    const foes = [c("a", 1, 1), c("b", 3, 1), c("far", 8, 1), c("side", 2, 3), c("behind", -2, 1)];
    const [toA] = linePlacements(src, foes, [c("ally", 5, 1)], 30, 100, 5).filter((p) => p.centerId === "a");
    expect(toA.affected.map((o) => o.id).sort()).toEqual(["a", "b"]); // 30 ft = 6 squares: far (8) is out
    expect(toA.affectedAllies.map((o) => o.id)).toEqual(["ally"]);
    const [toSide] = linePlacements(src, foes, [], 30, 100, 5).filter((p) => p.centerId === "side");
    expect(toSide.affected.map((o) => o.id)).toEqual(["side"]);
  });
});

describe.each([[false], [true]])("the offer: a line or a cone, whichever catches more (live shape %s)", (live) => {
  const row = (b, over) => (b.core.computeConePlacements = vi.fn(async (_c, _t, opponents) => opponents.map((o) => ({ centerType: "opponent", centerId: o.id, affected: over(opponents), affectedAllies: [] }))));
  it("a line when foes stand in a row and the cone would catch fewer", async () => {
    const b = board({ ability: "creeper-spray", live, targets: [{ id: "t1", gx: 1 }, { id: "t2", gx: 2 }, { id: "t3", gx: 4 }] });
    row(b, (o) => o.slice(0, 1));
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "ongoing", cost: 2, name: "Spray Pollen" });
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2", "t3"]);
    expect(out[0].summary).toMatch(/30-foot line, Will DC 20: failure Fascinated/);
  });
  it("a cone when it catches more than the best line", async () => {
    const b = board({ ability: "creeper-spray", live, targets: [{ id: "t1", gx: 1, gy: 1 }, { id: "t2", gx: 1, gy: 2 }, { id: "t3", gx: 1, gy: 0 }] });
    row(b, (o) => o);
    const out = await offer(b);
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2", "t3"]);
    expect(out[0].summary).toMatch(/15-foot cone/);
  });
  it("is not offered while an ally would be caught, with no actions, or when everyone is immune", async () => {
    const b = board({ ability: "creeper-spray", live, targets: [{ id: "t1", gx: 1 }] });
    expect(await offer(b, 1)).toEqual([]);
    await b.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { [b.item.id]: { t1: 5000 } });
    expect(await offer(b)).toEqual([]);
  });
});

describe.each([[false], [true]])("applying it (live shape %s)", (live) => {
  it.each(["success", "criticalSuccess"])("a %s: no effect and a 24-hour immunity (never re-offered to that creature)", async (degree) => {
    const b = board({ ability: "creeper-spray", live, degrees: { t1: degree } });
    expect((await run(b)).performed).toBe(true);
    expect(b.effectsOn("t1")).toEqual([]);
    expect(b.calls.saves[0]).toMatchObject({ target: "t1", save: "will", dc: 20 });
    expect(b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[b.item.id].t1).toBe(1000 + DAY);
    expect(await offer(b)).toEqual([]);
  });
  it.each(["failure", "criticalFailure"])("a %s: Fascinated with no end of its own, a record, and a compulsion to move toward the creeper", async (degree) => {
    const b = board({ ability: "creeper-spray", live, degrees: { t1: degree } });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(b.calls.applied.at(-1).degree.conditions).toEqual([{ slug: "fascinated", durationSeconds: null }]);
    expect(recordOf(b)).toMatchObject({ key: "ongoing|spray-pollen|yellow-musk-creeper-13f7", sourceCombatantId: "src", expiresAt: null, outcome: degree, turnEndSave: true, nextSaveAt: null, sourceItemId: b.item.id, successImmuneSeconds: DAY });
    expect(b.effectsOn("t1")[0].system.duration.unit).toBe("unlimited");
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1000)).toMatchObject({ sourceCombatantId: "src", abilityName: "Spray Pollen", compulsion: { kind: "moveToward" } });
    expect(r.text).toMatch(/Spray Pollen: t1 (fails|critically fails) the Will DC 20 save \(Fascinated \(unlimited duration\); a new save at the end of each of its turns/);
    expect(r.gmNote).toMatch(/hostile action/);
    expect(b.calls.effects.at(-1).opts.description).toMatch(/A new Will DC 20 save is allowed at the end of each of its turns/); // the effect's own text names the repeat
  });
  it("the recharge is not read (the text has none), and the use spends no frequency", async () => {
    const b = board({ ability: "creeper-spray", live });
    await run(b);
    expect(b.calls.recharge).toEqual([]);
  });
});

// The schedule: the hostile-action rule and the end-of-turn save, through the real schedule with scripted deps.
function depsFor(b, { saves = [], agent = true } = {}) {
  const calls = { saves: [], posts: [], whispers: [], immunity: [] };
  const queue = [...saves];
  return { calls, deps: {
    entryByKey: (key) => TABLE.find((e) => e.key === key) ?? null,
    isAgentControlled: () => agent,
    rollSave: vi.fn(async (combatant, d) => { calls.saves.push({ target: combatant.id, ...d }); return queue.shift() ?? "failure"; }),
    setImmunity: vi.fn(async (combat, itemId, targetId, until) => { calls.immunity.push({ itemId, targetId, until }); }),
    alliesOf: (c) => combatantAllies(b.combat, c),
    post: vi.fn(async (h) => { calls.posts.push(h); }), whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
    worldTime: () => globalThis.game.time.worldTime,
  } };
}
async function sprayed(degree, { live = false, targets } = {}) {
  const b = board({ ability: "creeper-spray", live, degrees: { t1: degree }, ...(targets ? { targets } : {}) });
  await run(b);
  return b;
}

describe.each([[false], [true]])("a hostile action against the creature or its allies (live shape %s)", (live) => {
  const targets = [{ id: "t1", gx: 1 }, { id: "t2", gx: 2 }];
  it("ends a failure when anyone attacks the creature (the creeper, a bystander), taking the condition with it", async () => {
    for (const attacker of ["src", "bystander"]) {
      const b = await sprayed("failure", { live, targets });
      expect(b.effectsOn("t1")).toHaveLength(1);
      const d = depsFor(b);
      await onAttackedByAnyone(b.combat, b.byId("t1"), attacker, d.deps);
      expect(b.effectsOn("t1")).toEqual([]);
      expect(b.byId("t1").actor.getCondition("fascinated")).toBeNull();
      expect(d.calls.posts.join()).toMatch(/Spray Pollen on .*ends \(the creature was attacked\)/);
    }
  });
  it("the creeper's own-attack rule leaves an anyone rule to onAttackedByAnyone (no double handling): onAttacked alone frees nothing", async () => {
    const b = await sprayed("failure", { live, targets });
    const d = depsFor(b);
    await onAttacked(b.combat, b.byId("t1"), "src", d.deps);
    expect(b.effectsOn("t1")).toHaveLength(1);
    expect(d.calls.posts).toEqual([]);
  });
  it("ends it when an ally of the creature is attacked; an attack on the creeper's own side does not", async () => {
    const b = await sprayed("failure", { live, targets });
    const d = depsFor(b);
    await handleHostile(b, b.byId("t2"), "src", d);
    expect(b.effectsOn("t1")).toEqual([]);
    const c = await sprayed("failure", { live, targets });
    await handleHostile(c, c.src, "bystander", depsFor(c));
    expect(c.effectsOn("t1")).toHaveLength(1);
  });
  it("a critical failure keeps it whoever attacks", async () => {
    const b = await sprayed("criticalFailure", { live, targets });
    const d = depsFor(b);
    await handleHostile(b, b.byId("t1"), "src", d);
    await handleHostile(b, b.byId("t2"), "bystander", d);
    expect(b.effectsOn("t1")).toHaveLength(1);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
  });
});
const handleHostile = (b, victim, attackerId, d) => onAttackedByAnyone(b.combat, victim, attackerId, d.deps);

describe.each([[false], [true]])("the new save at the end of each of its turns (live shape %s)", (live) => {
  it("a success ends the fascination and grants the 24-hour immunity; a critical success too", async () => {
    for (const result of ["success", "criticalSuccess"]) {
      const b = await sprayed("failure", { live });
      const d = depsFor(b, { saves: [result] });
      await runTurnEnd(b.combat, "t1", d.deps);
      expect(d.calls.saves).toEqual([{ target: "t1", save: "will", dc: 20, traits: ["incapacitation", "mental", "poison"] }]);
      expect(b.effectsOn("t1")).toEqual([]);
      expect(b.byId("t1").actor.getCondition("fascinated")).toBeNull();
      expect(d.calls.immunity).toEqual([{ itemId: b.item.id, targetId: "t1", until: 1000 + DAY }]);
    }
  });
  it("a failure keeps it (and a critical failure too); another creature's turn end rolls nothing", async () => {
    const b = await sprayed("failure", { live });
    const d = depsFor(b, { saves: ["failure", "criticalFailure"] });
    await runTurnEnd(b.combat, "t2", d.deps);
    expect(d.calls.saves).toEqual([]);
    await runTurnEnd(b.combat, "t1", d.deps);
    await runTurnEnd(b.combat, "t1", d.deps);
    expect(b.effectsOn("t1")).toHaveLength(1);
    expect(d.calls.immunity).toEqual([]);
  });
  it("a player character's save is whispered to the GM, not rolled; the effect stays", async () => {
    const b = await sprayed("failure", { live });
    const d = depsFor(b, { agent: false });
    await runTurnEnd(b.combat, "t1", d.deps);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.whispers.join()).toMatch(/may attempt a new Will DC 20 save against Spray Pollen/);
    expect(b.effectsOn("t1")).toHaveLength(1);
  });
});

describe("handleOngoingAttack reaches the anyone rule through the real table", () => {
  it("is exported and never throws on an empty combat", async () => {
    await expect(handleOngoingAttack({ combatants: [] }, { id: "v", actor: null }, "a", {})).resolves.toBeUndefined();
  });
});
