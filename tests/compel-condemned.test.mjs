import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf, ongoingOffered, ongoingCompulsionOf } from "../scripts/npc-ongoing-effects.mjs";
import { ongoingEntries, executeOngoing, ONGOING_FAMILY } from "../scripts/npc-ongoing-execute.mjs";
import { onDamaged, onAttacked, registerOngoingHooks } from "../scripts/ongoing-schedule.mjs";
import { withCompulsion } from "../scripts/combat-leaves-2.mjs";
import { board, MODULE_ID, ongoingItem } from "./helpers/ongoing-fixture.mjs";

// #2765 Task 1: Compel Condemned (Catrina DC 22, Yianyin DC 25) as two group C rows. The REAL pf2e 8.7.2 items (through the fixture helper), the
// shipped table, scripted saves; plain and live-shaped fixtures. No condition is granted (the text grants none): the record carries the compulsion.
const RAW = JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"));
const TABLE = validateOngoingTable(RAW).entries;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const entryOf = (b) => TABLE.find((e) => e.name === b.item.name && e.save.dc === Number(/dc:(\d+)/.exec(b.item.system.description.value)[1]));
const candidate = (b, targetId = "t1") => ({ type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId, cost: entryOf(b).cost });
const offer = (b, actions = 3) => ongoingEntries(b.combat, b.src, b.item, entryOf(b), actions, b.core);
const run = (b, targetId = "t1") => executeOngoing(b.combat, b.src, b.item, candidate(b, targetId), b.core);
const recordOf = (b, id = "t1") => ongoingOf(b.effectsOn(id).find((e) => ongoingOf(e)));
const nextRound = (b, seconds = 6) => { b.advance(seconds); b.combat.round += 1; };
const THREE = [{ id: "t1", gx: 1 }, { id: "t2", gx: 2 }, { id: "t3", gx: 3 }];
const immunity = (b, id) => b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")?.[b.item.id]?.[id] ?? 0;

describe("the shipped rows", () => {
  const rows = () => RAW.entries.filter((e) => e.name === "Compel Condemned");
  it("the table validates with both rows (no row dropped)", () => {
    expect(validateOngoingTable(RAW).problems).toEqual([]);
    expect(rows().map((r) => [r.save.dc, r.descriptionHash])).toEqual([[22, "120c8d48220a4d"], [25, "1a31bf9ec8fc4d"]]);
  });
  it("each row: single target within 30 feet, no condition, a 1-round record with the compulsion, extend by 1 round, damage frees a failure", () => {
    for (const r of rows()) {
      expect(r).toMatchObject({ group: "C", cost: 1, shape: { type: "single", rangeFeet: 30 }, frequency: null, excludeTraits: [], extend: { rounds: 1, resave: false, laterRoundsOnly: true }, compulsion: { kind: "moveToward" }, attacked: { failure: "free", criticalFailure: "keep", trigger: "damage", immuneOnFree: 86400 } });
      expect(r.degrees.success).toMatchObject({ none: true, immuneSeconds: 86400 });
      expect(r.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
      for (const d of ["failure", "criticalFailure"]) expect(r.degrees[d]).toMatchObject({ none: false, conditions: [], penalties: [], immuneSeconds: null, recordSeconds: 6 });
    }
  });
  it("the validator accepts immuneOnFree only with attacked.failure free, and trigger only attack or damage", () => {
    const bad = structuredClone(RAW);
    const a = bad.entries.findIndex((e) => e.name === "Compel Condemned" && e.save.dc === 22);
    const b = bad.entries.findIndex((e) => e.name === "Compel Condemned" && e.save.dc === 25);
    bad.entries[a].attacked = { failure: "freeAtEndOfSourceTurn", criticalFailure: "keep", immuneOnFree: 86400 };
    bad.entries[b].attacked = { failure: "free", criticalFailure: "keep", trigger: "poke" };
    const { problems, entries } = validateOngoingTable(bad);
    expect(problems.join("\n")).toMatch(/immuneOnFree/);
    expect(problems.join("\n")).toMatch(/trigger/);
    expect(entries.length).toBe(RAW.entries.length - 2);
  });
  it("the gate offers both texts and not a changed one", () => {
    for (const id of ["compel-catrina", "compel-yianyin"]) {
      const item = ongoingItem(id);
      expect(ongoingOffered(item, TABLE)?.name, id).toBe("Compel Condemned");
      item.system.description.value += "<p>Extra.</p>";
      expect(ongoingOffered(item, TABLE), id).toBeNull();
    }
  });
});

describe.each([[false], [true]])("Compel Condemned (live shape %s)", (live) => {
  it("is offered for a foe within 30 feet, with the save and the effect in the summary, and not at 35 feet", async () => {
    const out = await offer(board({ ability: "compel-catrina", live }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "ongoing", cost: 1, targetId: "t1", name: "Compel Condemned" });
    expect(out[0].summary).toBe("Compel Condemned (1 action): t1, Will DC 22: failure compelled to move toward the source (1 round)");
    expect(await offer(board({ ability: "compel-catrina", live, targets: [{ id: "t1", gx: 7 }] }))).toEqual([]);
  });
  it("a failure and a critical failure make a 1-round record that grants no condition; a success is immune for 24 hours", async () => {
    const b = board({ ability: "compel-yianyin", live, targets: THREE, degrees: { t1: "failure", t2: "success", t3: "criticalFailure" } });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/t1 fails the Will DC 25 save \(compelled to move toward the source \(1 round\)/); // the card names the compulsion, not "the curse"
    expect(b.calls.saves.map((s) => [s.target, s.dc, s.save])).toEqual([["t1", 25, "will"]]);
    expect(recordOf(b, "t1")).toMatchObject({ sourceCombatantId: "src", outcome: "failure", expiresAt: 1006, grants: [], round: 1 });
    expect(b.byId("t1").actor.itemTypes.condition).toEqual([]);
    expect(immunity(b, "t1")).toBe(0);
    await run(b, "t2");
    expect(recordOf(b, "t2")).toBeNull();
    expect(immunity(b, "t2")).toBe(1000 + 86400);
    await run(b, "t3");
    expect(recordOf(b, "t3")).toMatchObject({ outcome: "criticalFailure", expiresAt: 1006 });
    expect(b.effectsOn("t1")[0].system.duration.value).toBe(6);
  });
  it("the record names the compulsion, not a curse, in its card text", async () => {
    const b = board({ ability: "compel-catrina", live, degrees: { t1: "failure" } });
    await run(b);
    expect(b.calls.effects[0].opts.description).toMatch(/Compel Condemned: compelled to move toward the source \(1 round\)\./);
    expect(b.calls.effects[0].opts.description).not.toMatch(/curse/);
  });
  it("a changed text applies nothing", async () => {
    const b = board({ ability: "compel-catrina", live });
    b.item.system.description.value += "<p>Extra.</p>";
    expect(await run(b)).toEqual({ performed: false });
    expect(b.calls.saves).toEqual([]);
  });
});

describe.each([[false], [true]])("a reuse extends every affected creature (live shape %s)", (live) => {
  it("a use on a later round extends the creatures it did not target, by 1 round each, and the target it did", async () => {
    const b = board({ ability: "compel-catrina", live, targets: THREE, degrees: { t1: "failure", t2: "failure", t3: "failure" } });
    await run(b, "t1");
    b.combat.round = 1;
    // same round, second use on another creature: the first record is not extended ("on subsequent rounds")
    await run(b, "t2");
    expect(recordOf(b, "t1")).toMatchObject({ expiresAt: 1006, extendRounds: 0 });
    nextRound(b);
    const r = await run(b, "t3");
    expect(recordOf(b, "t1")).toMatchObject({ expiresAt: 1012, extendRounds: 1 });
    expect(recordOf(b, "t2")).toMatchObject({ expiresAt: 1012, extendRounds: 1 });
    expect(recordOf(b, "t3")).toMatchObject({ expiresAt: 1012, extendRounds: 0 }); // freshly applied, a record of its own
    expect(b.effectsOn("t1")[0].system.duration.value).toBe(12);
    expect(r.text).toMatch(/t1: extended by 1 round/);
    expect(r.text).toMatch(/t2: extended by 1 round/);
  });
  it("a use on a later round against a creature that is already affected extends it with no new save", async () => {
    const b = board({ ability: "compel-catrina", live, degrees: { t1: "failure" } });
    await run(b);
    nextRound(b);
    const r = await run(b);
    expect(b.calls.saves).toHaveLength(1);
    expect(recordOf(b)).toMatchObject({ expiresAt: 1012, extendRounds: 1 });
    expect(r.text).toMatch(/t1: still affected, no new save \(extended by 1 round\)/);
  });
  it("a creature whose record ran out is not extended", async () => {
    const b = board({ ability: "compel-catrina", live, targets: THREE, degrees: { t1: "failure", t2: "failure" } });
    await run(b, "t1");
    nextRound(b, 12);
    await run(b, "t2");
    expect(recordOf(b, "t1")).toMatchObject({ expiresAt: 1006, extendRounds: 0 });
  });
});

describe.each([[false], [true]])("the compulsion seam (live shape %s)", (live) => {
  const stride = { id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src", summary: "Move toward the catrina" };
  const list = () => [stride, { id: "strike:x", type: "strike" }, { id: "endTurn", type: "endTurn" }];
  it("a failure is narrowed to a Stride toward the catrina or ending the turn; adjacent it stays still and does not act", async () => {
    const far = board({ ability: "compel-catrina", live, targets: [{ id: "t1", gx: 5 }], degrees: { t1: "failure" } });
    await run(far);
    expect(withCompulsion(list(), far.combat, far.byId("t1")).map((c) => c.type)).toEqual(["stride", "endTurn"]);
    const near = board({ ability: "compel-catrina", live, targets: [{ id: "t1", gx: 1 }], degrees: { t1: "criticalFailure" } });
    await run(near);
    expect(withCompulsion(list(), near.combat, near.byId("t1")).map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("names the catrina as the source and stops binding when the record runs out", async () => {
    const b = board({ ability: "compel-catrina", live, degrees: { t1: "failure" } });
    await run(b);
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1000)).toMatchObject({ sourceCombatantId: "src", abilityName: "Compel Condemned", compulsion: { kind: "moveToward" } });
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1007)).toBeNull();
  });
});

describe.each([[false], [true]])("any damage ends a failure and grants immunity; a critical failure keeps it (live shape %s)", (live) => {
  const depsFor = (b) => {
    const calls = { posts: [], immunity: [] };
    return {
      calls,
      deps: {
        entryByKey: (k) => TABLE.find((e) => e.key === k) ?? null,
        post: vi.fn(async (h) => { calls.posts.push(h); }),
        worldTime: () => globalThis.game.time.worldTime,
        setImmunity: vi.fn(async (combat, itemId, targetId, until) => { calls.immunity.push([itemId, targetId, until]); await combat.setFlag(MODULE_ID, "npcAbilityImmunity", { ...(combat.getFlag(MODULE_ID, "npcAbilityImmunity") ?? {}), [itemId]: { [targetId]: until } }); }),
      },
    };
  };
  async function carrier(degree) {
    const b = board({ ability: "compel-catrina", live, degrees: { t1: degree } });
    await run(b);
    return b;
  }
  it("failure: damage ends the effect and the creature is immune to Compel Condemned for 24 hours", async () => {
    const b = await carrier("failure");
    const d = depsFor(b);
    await onDamaged(b.combat, b.byId("t1"), d.deps);
    expect(b.effectsOn("t1")).toEqual([]);
    expect(d.calls.immunity).toEqual([[b.item.id, "t1", 1000 + 86400]]);
    expect(immunity(b, "t1")).toBe(1000 + 86400);
    expect(d.calls.posts.join()).toMatch(/Compel Condemned on <strong>t1<\/strong> ends \(the creature took damage\)/);
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1000)).toBeNull();
    expect(await offer(b)).toEqual([]); // immune: not offered again
  });
  it("critical failure: damage does not end it", async () => {
    const b = await carrier("criticalFailure");
    const d = depsFor(b);
    await onDamaged(b.combat, b.byId("t1"), d.deps);
    expect(recordOf(b)).toMatchObject({ outcome: "criticalFailure" });
    expect(d.calls.immunity).toEqual([]);
  });
  it("an attack roll by the source is not damage: it frees nothing", async () => {
    const b = await carrier("failure");
    await onAttacked(b.combat, b.byId("t1"), "src", depsFor(b).deps);
    expect(recordOf(b)).toBeTruthy();
  });
  it("a creature with no record, or a record from another ability, is untouched", async () => {
    const b = await carrier("failure");
    const d = depsFor(b);
    await onDamaged(b.combat, b.src, d.deps);
    expect(recordOf(b)).toBeTruthy();
    expect(d.calls.immunity).toEqual([]);
  });
  it("the updateActor hook frees it on the active GM's client when the update carries positive damageTaken, and only then", async () => {
    const b = await carrier("failure");
    const d = depsFor(b);
    const victim = b.byId("t1");
    globalThis.game.combats = { contents: [b.combat] };
    const handlers = {};
    const Hooks = { on: (n, f) => (handlers[n] = f) };
    registerOngoingHooks(Hooks, { isActiveGM: () => false, deps: () => d.deps });
    await handlers.updateActor(victim.actor, {}, { damageTaken: 5 });
    expect(recordOf(b)).toBeTruthy(); // not the active GM
    registerOngoingHooks(Hooks, { isActiveGM: () => true, deps: () => d.deps });
    await handlers.updateActor(victim.actor, {}, { damageTaken: 0 });
    await handlers.updateActor(victim.actor, {}, { damageTaken: -4 });
    await handlers.updateActor(victim.actor, {}, {});
    expect(recordOf(b)).toBeTruthy(); // no damage: healing and no option change nothing
    await handlers.updateActor(victim.actor, {}, { damageTaken: 5 });
    expect(b.effectsOn("t1")).toEqual([]);
    expect(immunity(b, "t1")).toBe(1000 + 86400);
  });
});
