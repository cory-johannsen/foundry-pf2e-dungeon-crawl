import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf, ongoingOffered, ongoingCompulsionOf, extendStep } from "../scripts/npc-ongoing-effects.mjs";
import { ongoingEntries, executeOngoing, carriedRecord, ONGOING_FAMILY } from "../scripts/npc-ongoing-execute.mjs";
import { onAttacked, runTurnEnd, runTurnStartSaves, registerOngoingHooks } from "../scripts/ongoing-schedule.mjs";
import { withCompulsion } from "../scripts/combat-leaves-2.mjs";
import { board, MODULE_ID, conditionItem, ongoingItem, creatureOf } from "./helpers/ongoing-fixture.mjs";

// #2381 Task 4: group C (Beckoning Call, Worm Trill, Fiddle): emanations, extension on reuse, the compulsion seam, the attacked rules.
// Real pf2e 8.7.2 items (through the fixture helper), the shipped table, scripted saves. Plain and live-shaped fixtures.
const RAW = JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"));
const TABLE = validateOngoingTable(RAW).entries;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const entryOf = (b) => TABLE.find((e) => e.name === b.item.name && e.save.dc === Number(/dc:(\d+)/.exec(b.item.system.description.value)[1]));
const candidate = (b, targetId = "t1") => ({ type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId, cost: entryOf(b).cost });
const offer = (b, actions = 3) => ongoingEntries(b.combat, b.src, b.item, entryOf(b), actions, b.core);
const run = (b, targetId = "t1") => executeOngoing(b.combat, b.src, b.item, candidate(b, targetId), b.core);
const recordOf = (b, id = "t1") => ongoingOf(b.effectsOn(id).find((e) => ongoingOf(e)));
const THREE = [{ id: "t1", gx: 1 }, { id: "t2", gx: 2 }, { id: "t3", gx: 3 }];
const nextRound = (b, seconds = 6) => { b.advance(seconds); b.combat.round += 1; };
const expiries = (b) => b.combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
/** What applyNpcAbilityDegree records for a timed condition (the shape the real sweep reads), seeded for the stand-in applier. */
const seedExpiry = (b, targetId, slug, source) => b.combat.setFlag(MODULE_ID, "npcAbilityExpiry", [...expiries(b), { targetId, conditionSlug: slug, expiry: { untilRoundTurn: { round: b.combat.round + 1, turn: 0 } }, expiresAtWorldTime: globalThis.game.time.worldTime + 6, source }]);

describe("the shipped group C rows", () => {
  const row = (name, dc) => RAW.entries.find((e) => e.name === name && (dc == null || e.save.dc === dc));
  it("Beckoning Call: extends by 1 round and re-saves, compels toward the source, and is freed when the rusalka attacks it (a critical failure saves again instead)", () => {
    for (const dc of [27, 29]) {
      const r = row("Beckoning Call", dc);
      expect(r.extend).toEqual({ rounds: 1, resave: true });
      expect(r.compulsion).toEqual({ kind: "moveToward" });
      expect(r.attacked).toEqual({ failure: "freeAtEndOfSourceTurn", criticalFailure: "saveNextTurn" });
      expect(r.excludeTraits).toEqual(["fey"]);
    }
  });
  it("Worm Trill: extends and re-saves, no compulsion; a failure ends when the worm attacks, a critical failure does not", () => {
    const r = row("Worm Trill");
    expect(r.extend).toEqual({ rounds: 1, resave: true });
    expect(r.compulsion).toBeNull();
    expect(r.attacked).toEqual({ failure: "free", criticalFailure: "keep" });
  });
  it("Fiddle: a carrier is extended and never re-saved; a 1-round record on failure and critical failure", () => {
    for (const dc of [18, 20]) {
      const r = row("Fiddle", dc);
      expect(r.extend).toEqual({ rounds: 1, resave: false });
      expect(r.compulsion).toBeNull();
      expect(r.attacked).toBeNull();
      expect(r.degrees.failure.recordSeconds).toBe(6);
      expect(r.degrees.criticalFailure.recordSeconds).toBe(6);
    }
  });
  it("every other row states no extension rule, compulsion or attacked rule", () => {
    for (const e of RAW.entries.filter((x) => x.group !== "C")) expect([e.compulsion, e.attacked]).toEqual([null, null]);
  });
  it("the validator rejects a malformed extend, compulsion or attacked rule and keeps the rest of the table", () => {
    const bad = structuredClone(RAW);
    const at = (n) => bad.entries.findIndex((e) => e.name === n);
    bad.entries[at("Beckoning Call")].extend = { rounds: 1 };
    bad.entries[at("Worm Trill")].attacked = { failure: "explode", criticalFailure: "keep" };
    bad.entries[at("Fiddle")].compulsion = { kind: "teleport" };
    const { entries, problems } = validateOngoingTable(bad);
    expect(problems.join("\n")).toMatch(/extend must be null or \{ rounds, resave \}/);
    expect(problems.join("\n")).toMatch(/attacked must be null or/);
    expect(problems.join("\n")).toMatch(/compulsion must be null or/);
    expect(entries.length).toBe(RAW.entries.length - 3); // exactly the three bad rows are dropped
  });
  it("group C is offered through the shared gate, and a changed text is not", () => {
    for (const ability of ["beckoning-27", "beckoning-29", "trill", "fiddle", "fiddle-elite"]) {
      const item = ongoingItem(ability);
      expect(ongoingOffered(item, TABLE)?.name, ability).toBe(item.name);
      item.system.description.value += "<p>Extra.</p>";
      expect(ongoingOffered(item, TABLE), ability).toBeNull();
    }
  });
});

describe.each([[false], [true]])("extendStep on a record (live shape %s)", () => {
  it("moves a timed expiry out by the rounds and counts them; an unlimited record stays unlimited", () => {
    const entry = TABLE.find((e) => e.name === "Worm Trill");
    expect(extendStep({ expiresAt: 1006, extendRounds: 0 }, entry)).toMatchObject({ expiresAt: 1012, extendRounds: 1 });
    expect(extendStep({ expiresAt: null, extendRounds: 2 }, entry)).toMatchObject({ expiresAt: null, extendRounds: 3 });
  });
});

describe.each([[false], [true]])("the offer: emanations (live shape %s)", (live) => {
  it("Worm Trill is offered once for every creature within 100 feet, nearest first as the aim", async () => {
    const b = board({ ability: "trill", live, targets: [{ id: "t2", gx: 4 }, { id: "t1", gx: 1 }, { id: "far", gx: 22 }] });
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "ongoing", name: "Worm Trill", cost: 1, targetId: "t1" });
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2"]);
    expect(out[0].summary).toBe("Worm Trill (1 action): 100-foot emanation, Will DC 32: failure Fascinated (1 round) (hits t1, t2)");
  });
  it("Fiddle's 30 feet and the creature at 35 feet are out", async () => {
    const b = board({ ability: "fiddle", live, targets: [{ id: "t1", gx: 6 }, { id: "far", gx: 7 }] });
    const out = await offer(b);
    expect(out[0].affectedIds).toEqual(["t1"]);
  });
  it("is not offered with no one in range, too few actions, a changed text or only immune foes", async () => {
    expect(await offer(board({ ability: "fiddle", live, targets: [{ id: "far", gx: 8 }] }))).toEqual([]);
    expect(await offer(board({ ability: "fiddle", live }), 0)).toEqual([]);
    const immune = board({ ability: "fiddle", live });
    await immune.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { [immune.item.id]: { t1: 5000 } });
    expect(await offer(immune)).toEqual([]);
  });
  it("is not offered when it would also hit an ally, but a fey ally Beckoning Call skips does not block it", async () => {
    const withAlly = board({ ability: "trill", live, targets: [{ id: "t1", gx: 1 }, { id: "ally", gx: 2, disposition: -1 }] });
    expect(await offer(withAlly)).toEqual([]);
    const fey = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1 }, { id: "ally", gx: 2, disposition: -1, traits: ["fey"] }] });
    const out = await offer(fey);
    expect(out).toHaveLength(1);
    expect(out[0].affectedIds).toEqual(["t1"]);
    const nonFey = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1 }, { id: "ally", gx: 2, disposition: -1 }] });
    expect(await offer(nonFey)).toEqual([]);
  });
  it("a fey foe is not in Beckoning Call's emanation; a lone fey foe leaves nothing to offer", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1, traits: ["fey"] }, { id: "t2", gx: 2 }] });
    expect((await offer(b))[0].affectedIds).toEqual(["t2"]);
    expect(await offer(board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1, traits: ["fey"] }] }))).toEqual([]);
  });
  it("a carrier is still offered (the use extends it)", async () => {
    const b = board({ ability: "beckoning-29", live, targets: THREE, degrees: { t1: "failure", t2: "failure", t3: "failure" } });
    await run(b);
    nextRound(b);
    expect((await offer(b))[0].affectedIds.sort()).toEqual(["t1", "t2", "t3"]);
  });
});

describe.each([[false], [true]])("Beckoning Call (live shape %s)", (live) => {
  it("each creature in 300 feet saves at DC 29: a failure is Fascinated for 1 round with a record, a success is immune for 24 hours", async () => {
    const b = board({ ability: "beckoning-29", live, targets: THREE, degrees: { t1: "failure", t2: "success", t3: "criticalFailure" } });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(b.calls.saves.map((s) => [s.target, s.dc, s.save])).toEqual([["t1", 29, "will"], ["t2", 29, "will"], ["t3", 29, "will"]]);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    expect(b.byId("t2").actor.getCondition("fascinated")).toBeFalsy();
    expect(recordOf(b, "t1")).toMatchObject({ sourceCombatantId: "src", outcome: "failure", expiresAt: 1006, extendRounds: 0, grants: [{ slug: "fascinated", value: null }] });
    expect(recordOf(b, "t3")).toMatchObject({ outcome: "criticalFailure", expiresAt: 1006 });
    expect(b.effectsOn("t2")).toEqual([]);
    expect(b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[b.item.id].t2).toBe(1000 + 86400);
    expect(r.text).toMatch(/t1 fails the Will DC 29 save \(Fascinated \(1 round\)/);
    expect(r.gmNote).toMatch(/must spend each of its actions moving closer to the rusalka/);
  });
  it("a reuse on a later round extends the effect on each already-affected creature by 1 round: record, effect duration and condition expiry", async () => {
    const b = board({ ability: "beckoning-29", live, targets: THREE, degrees: { t1: "failure", t2: "failure", t3: "success" } });
    await run(b);
    await seedExpiry(b, "t1", "fascinated", "Beckoning Call");
    await seedExpiry(b, "t2", "fascinated", "Beckoning Call");
    nextRound(b);
    b.calls.applied.length = 0;
    const before = b.byId("t1").actor.itemTypes.effect.length;
    await run(b);
    // a creature that saved last time is immune: not asked again, not extended
    expect(b.calls.saves.filter((s) => s.target === "t3")).toHaveLength(1);
    expect(b.effectsOn("t3")).toEqual([]);
    expect(recordOf(b, "t1")).toMatchObject({ extendRounds: 1, expiresAt: 1012, outcome: "failure" });
    expect(recordOf(b, "t2")).toMatchObject({ extendRounds: 1, expiresAt: 1012 });
    expect(b.byId("t1").actor.itemTypes.effect).toHaveLength(before); // no second record effect
    expect(b.effectsOn("t1")[0].system.duration.value).toBe(12);
    expect(b.calls.applied.filter((a) => a.target === "t1" || a.target === "t2")).toEqual([]); // no second Fascinated
    const e1 = expiries(b).find((e) => e.targetId === "t1");
    expect(e1).toMatchObject({ expiresAtWorldTime: 1012, expiry: { untilRoundTurn: { round: 3, turn: 0 } } });
    expect(expiries(b)).toHaveLength(2);
  });
  it("the card says who was extended and who was not", async () => {
    const b = board({ ability: "beckoning-29", live, targets: THREE.slice(0, 2), degrees: { t1: "failure", t2: "failure" } });
    await run(b);
    nextRound(b);
    b.setDegree("t2", "success");
    const r = await run(b);
    expect(r.text).toMatch(/t1 fails the Will DC 29 save \(extended by 1 round/);
    expect(r.text).toMatch(/t2 succeeds the Will DC 29 save \(no effect; immune for 1 day/);
    expect(recordOf(b, "t2")).toMatchObject({ extendRounds: 0, expiresAt: 1006 }); // a creature that saved is not extended
  });
  it("a carrier whose Fascinated is already gone gets a fresh application, and the stale record effect is deleted", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [THREE[0]], degrees: { t1: "failure" } });
    await run(b);
    const stale = b.effectsOn("t1")[0];
    await b.byId("t1").actor.decreaseCondition("fascinated"); // the sweep took it
    nextRound(b);
    await run(b);
    expect(b.byId("t1").actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", expect.arrayContaining([stale.id]));
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    expect(recordOf(b, "t1")).toMatchObject({ extendRounds: 0, expiresAt: 1012 });
  });
  it("a record that ran out before the reuse is replaced, not extended", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [THREE[0]], degrees: { t1: "failure" } });
    await run(b);
    nextRound(b, 12);
    await run(b);
    expect(recordOf(b, "t1")).toMatchObject({ extendRounds: 0, expiresAt: 1018 });
  });
  it("nothing is spent when no legal target exists", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1, traits: ["fey"] }] });
    expect(await run(b)).toEqual({ performed: false });
    expect(b.calls.saves).toEqual([]);
  });
  it("a use that would now hit an ally spends nothing", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1 }, { id: "ally", gx: 2, disposition: -1 }] });
    expect(await run(b)).toEqual({ performed: false });
  });
  it("carriedRecord finds the effect for this source only", async () => {
    const b = board({ ability: "beckoning-29", live, targets: [THREE[0]], degrees: { t1: "failure" } });
    await run(b);
    expect(carriedRecord(b.byId("t1").actor, entryOf(b), "src")).toBeTruthy();
    expect(carriedRecord(b.byId("t1").actor, entryOf(b), "other")).toBeNull();
  });
});

describe.each([[false], [true]])("Worm Trill (live shape %s)", (live) => {
  it("DC 32: a success is immune for 24 hours, a failure Fascinated 1 round, a critical failure the same with the record marked", async () => {
    const b = board({ ability: "trill", live, targets: THREE, degrees: { t1: "criticalSuccess", t2: "failure", t3: "criticalFailure" } });
    await run(b);
    expect(b.calls.saves[0]).toMatchObject({ save: "will", dc: 32 });
    expect(b.effectsOn("t1")).toEqual([]);
    expect(b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[b.item.id].t1).toBe(1000 + 86400);
    expect(recordOf(b, "t2")).toMatchObject({ outcome: "failure", expiresAt: 1006 });
    expect(recordOf(b, "t3")).toMatchObject({ outcome: "criticalFailure" });
  });
  it("a reuse extends the creatures already affected by 1 round and the extended critical failure keeps its mark", async () => {
    const b = board({ ability: "trill", live, targets: THREE, degrees: { t1: "criticalSuccess", t2: "failure", t3: "criticalFailure" } });
    await run(b);
    nextRound(b);
    b.setDegree("t3", "failure"); // a weaker result on the reuse never lowers the original mark
    await run(b);
    expect(recordOf(b, "t2")).toMatchObject({ extendRounds: 1, expiresAt: 1012, outcome: "failure" });
    expect(recordOf(b, "t3")).toMatchObject({ extendRounds: 1, expiresAt: 1012, outcome: "criticalFailure" });
    expect(b.calls.saves.filter((s) => s.target === "t1")).toHaveLength(1); // immune
  });
});

describe.each([[false], [true]])("Fiddle (live shape %s)", (live) => {
  it("DC 18: a success is immune for 10 minutes; a failure is Off-Guard and -10 Speed; a critical failure is also Slowed 1", async () => {
    const b = board({ ability: "fiddle", live, targets: THREE, degrees: { t1: "success", t2: "failure", t3: "criticalFailure" } });
    await run(b);
    expect(b.calls.saves[0]).toMatchObject({ dc: 18 });
    expect(b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[b.item.id].t1).toBe(1000 + 600);
    const t2 = b.calls.applied.find((a) => a.target === "t2").degree;
    expect(t2.conditions.map((c) => c.slug)).toEqual(["off-guard"]);
    expect(t2.penalties).toEqual([{ selectors: ["all-speeds"], type: "status", value: -10, durationSeconds: 6 }]);
    const t3 = b.calls.applied.find((a) => a.target === "t3").degree;
    expect(t3.conditions.map((c) => [c.slug, c.value ?? null])).toEqual([["off-guard", null], ["slowed", 1]]);
    expect(recordOf(b, "t2")).toMatchObject({ outcome: "failure", expiresAt: 1006 });
  });
  it("a creature still fiddled at on the next round gets no new save and is extended by 1 round, penalty included; a new one saves", async () => {
    const b = board({ ability: "fiddle", live, targets: [THREE[0], THREE[1], { id: "t3", gx: 3 }], degrees: { t1: "failure", t2: "success", t3: "failure" } });
    // t3 joins late: only t1 and t2 are in range on the first use
    b.byId("t3").token.x = 40 * 100;
    await run(b);
    const penalty = { id: "pen-t1", name: "Fiddle (penalty)", type: "effect", flags: { [MODULE_ID]: { npcAbilityPenalty: true } }, system: { duration: { value: 6, unit: "seconds", expiry: "turn-start" } }, update: vi.fn(async (c) => { penalty.system.duration.value = c["system.duration.value"]; }) };
    b.byId("t1").actor.itemTypes.effect = [...b.byId("t1").actor.itemTypes.effect, penalty];
    await seedExpiry(b, "t1", "off-guard", "Fiddle");
    nextRound(b);
    b.byId("t3").token.x = 3 * 100;
    b.calls.saves.length = 0;
    await run(b);
    expect(b.calls.saves.map((s) => s.target)).toEqual(["t3"]); // t1 carries (no save), t2 is immune
    expect(recordOf(b, "t1")).toMatchObject({ extendRounds: 1, expiresAt: 1012 });
    expect(penalty.system.duration.value).toBe(12);
    expect(expiries(b).find((e) => e.targetId === "t1")).toMatchObject({ expiresAtWorldTime: 1012, expiry: { untilRoundTurn: { round: 3 } } });
    expect(recordOf(b, "t3")).toMatchObject({ extendRounds: 0, expiresAt: 1012 });
  });
  it("the card says the extended creature got no new save", async () => {
    const b = board({ ability: "fiddle", live, targets: [THREE[0]], degrees: { t1: "failure" } });
    await run(b);
    nextRound(b);
    const r = await run(b);
    expect(r.text).toMatch(/t1: still affected, no new save \(extended by 1 round\)/);
    expect(b.calls.saves).toHaveLength(1);
  });
});

describe.each([[false], [true]])("the compulsion seam through the real withCompulsion (live shape %s)", (live) => {
  const stride = { id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src", summary: "Move toward the source" };
  const list = () => [stride, { id: "strike:x", type: "strike" }, { id: "endTurn", type: "endTurn" }];
  async function carrier(ability, gx, degree = "failure") {
    const b = board({ ability, live, targets: [{ id: "t1", gx }], degrees: { t1: degree } });
    await run(b);
    return b;
  }
  it("a Beckoning Call failure is narrowed to one Stride toward the rusalka and ending the turn", async () => {
    const b = await carrier("beckoning-29", 8);
    const out = withCompulsion(list(), b.combat, b.byId("t1"));
    expect(out.map((c) => c.type)).toEqual(["stride", "endTurn"]);
    expect(out[0].summary).toMatch(/^Compelled by Beckoning Call/);
  });
  it("a critical failure is compelled the same way", async () => {
    const b = await carrier("beckoning-27", 8, "criticalFailure");
    expect(withCompulsion(list(), b.combat, b.byId("t1")).map((c) => c.type)).toEqual(["stride", "endTurn"]);
  });
  it("adjacent to the rusalka it stays still and does not act", async () => {
    const b = await carrier("beckoning-29", 1);
    expect(withCompulsion(list(), b.combat, b.byId("t1")).map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("a creature that saved, a human-driven creature, and a Worm Trill or Fiddle carrier are not narrowed", async () => {
    const b = await carrier("beckoning-29", 8, "success");
    const input = list();
    expect(withCompulsion(input, b.combat, b.byId("t1"))).toBe(input);
    const human = await carrier("beckoning-29", 8);
    human.byId("t1").getFlag = () => false;
    const inputH = list();
    expect(withCompulsion(inputH, human.combat, human.byId("t1"))).toBe(inputH);
    for (const ability of ["trill", "fiddle"]) {
      const c = await carrier(ability, 4);
      const l = list();
      expect(withCompulsion(l, c.combat, c.byId("t1")), ability).toBe(l);
    }
  });
  it("ongoingCompulsionOf names the source, and an expired record compels nothing", async () => {
    const b = await carrier("beckoning-29", 8);
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1000)).toMatchObject({ sourceCombatantId: "src", abilityName: "Beckoning Call", compulsion: { kind: "moveToward" } });
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1007)).toBeNull();
    expect(ongoingCompulsionOf(b.combat, "src", TABLE, 1000)).toBeNull();
    b.src.isDefeated = true; // a source that left the fight compels no more
    expect(ongoingCompulsionOf(b.combat, "t1", TABLE, 1000)).toBeNull();
  });
});

describe.each([[false], [true]])("attacked by the source (live shape %s)", (live) => {
  const deps = (b, saves = []) => {
    const calls = { posts: [], whispers: [], saves: [] };
    const queue = [...saves];
    return {
      calls,
      deps: {
        entryByKey: (k) => TABLE.find((e) => e.key === k) ?? null,
        isAgentControlled: (c) => c.getFlag(MODULE_ID, "agentControlled") === true,
        rollSave: vi.fn(async (c, d) => { calls.saves.push({ target: c.id, ...d }); return queue.shift() ?? "failure"; }),
        post: vi.fn(async (h) => { calls.posts.push(h); }),
        whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
        worldTime: () => globalThis.game.time.worldTime,
      },
    };
  };
  async function carrier(ability, degree) {
    const b = board({ ability, live, targets: [THREE[0]], degrees: { t1: degree } });
    await run(b);
    return b;
  }
  it("Beckoning Call, failure: the rusalka's attack frees it at the end of the rusalka's turn, not before", async () => {
    const b = await carrier("beckoning-29", "failure");
    const d = deps(b);
    await onAttacked(b.combat, b.byId("t1"), "src", d.deps);
    expect(recordOf(b, "t1").freeAtEndOf).toBe("src");
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    await runTurnEnd(b.combat, "someone-else", d.deps);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    await runTurnEnd(b.combat, "src", d.deps);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeFalsy();
    expect(b.effectsOn("t1")).toEqual([]);
    expect(d.calls.posts.join()).toMatch(/Beckoning Call on <strong>t1<\/strong> ends/);
  });
  it("Beckoning Call, critical failure: it may save again at the start of its own next turn, and a pass frees it; a failure keeps it", async () => {
    const b = await carrier("beckoning-27", "criticalFailure");
    const d = deps(b, ["failure", "success"]);
    await onAttacked(b.combat, b.byId("t1"), "src", d.deps);
    expect(recordOf(b, "t1")).toMatchObject({ attackSave: true });
    expect(recordOf(b, "t1").freeAtEndOf).toBeUndefined();
    await runTurnEnd(b.combat, "src", d.deps);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy(); // not freed by the end of the rusalka's turn
    await runTurnStartSaves(b.combat, b.byId("t1"), d.deps);
    expect(d.calls.saves[0]).toMatchObject({ target: "t1", save: "will", dc: 27 });
    expect(recordOf(b, "t1")).toMatchObject({ attackSave: false }); // the failure spent the chance
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    await onAttacked(b.combat, b.byId("t1"), "src", d.deps);
    await runTurnStartSaves(b.combat, b.byId("t1"), d.deps);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeFalsy();
    expect(b.effectsOn("t1")).toEqual([]);
  });
  it("the turn-end release also clears the condition-expiry entries, and acts for the active GM only through the pf2e.endTurn hook", async () => {
    const b = await carrier("beckoning-29", "failure");
    await seedExpiry(b, "t1", "fascinated", "Beckoning Call");
    await onAttacked(b.combat, b.byId("t1"), "src", deps(b).deps);
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => false, deps: () => deps(b).deps });
    await handlers["pf2e.endTurn"](b.src, b.combat);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeTruthy(); // not the active GM's client
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: () => deps(b).deps });
    await handlers["pf2e.endTurn"](b.src, b.combat);
    expect(b.byId("t1").actor.getCondition("fascinated")).toBeFalsy();
    expect(expiries(b)).toEqual([]);
  });
  it("a player character gets a GM whisper instead of a rolled save", async () => {
    const b = await carrier("beckoning-27", "criticalFailure");
    b.byId("t1").getFlag = () => false;
    const d = deps(b);
    await onAttacked(b.combat, b.byId("t1"), "src", d.deps);
    await runTurnStartSaves(b.combat, b.byId("t1"), d.deps);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.whispers.join()).toMatch(/t1 may attempt a new Will DC 27 save against Beckoning Call/);
  });
  it("an attack by anyone else changes nothing", async () => {
    const b = await carrier("beckoning-29", "failure");
    const d = deps(b);
    await onAttacked(b.combat, b.byId("t1"), "bystander", d.deps);
    expect(recordOf(b, "t1").freeAtEndOf).toBeUndefined();
  });
  it("Worm Trill: a hostile action from the worm ends a failure now, but not a critical failure", async () => {
    const f = await carrier("trill", "failure");
    await onAttacked(f.combat, f.byId("t1"), "src", deps(f).deps);
    expect(f.byId("t1").actor.getCondition("fascinated")).toBeFalsy();
    expect(f.effectsOn("t1")).toEqual([]);
    const c = await carrier("trill", "criticalFailure");
    await onAttacked(c.combat, c.byId("t1"), "src", deps(c).deps);
    expect(c.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    expect(recordOf(c, "t1")).toMatchObject({ outcome: "criticalFailure" });
  });
  it("Fiddle has no attacked rule", async () => {
    const b = await carrier("fiddle", "failure");
    await onAttacked(b.combat, b.byId("t1"), "src", deps(b).deps);
    expect(b.byId("t1").actor.getCondition("off-guard")).toBeTruthy();
  });
  it("clears the condition-expiry entries it ended so a later fascination from elsewhere is not removed by them", async () => {
    const b = await carrier("trill", "failure");
    await seedExpiry(b, "t1", "fascinated", "Worm Trill");
    await onAttacked(b.combat, b.byId("t1"), "src", deps(b).deps);
    expect(expiries(b)).toEqual([]);
  });
});

void conditionItem;

// Dispatcher ruling on #2897: a trait or kind a text excludes ("each non-frost worm creature", "each non-fey creature") is applied BEFORE the
// ally check, so an excluded ally neither blocks the offer or the use nor is a target. Real pack creatures supply the traits.
const traitsOf = (key) => creatureOf(key).system.traits.value;
const FROST_WORM = { name: "Frost Worm", traits: traitsOf("trill") }; // animal, cold: no worm trait, so the row names the kind
const PAKANO = { name: "Pakano (Level 12)", traits: ["animal", "chaotic", "cold", "evil"] };
const FEY = { name: "Grig", traits: traitsOf("fiddle") };
describe.each([[false], [true]])("target exclusions come before the ally check (live shape %s)", (live) => {
  const ally = (who, over = {}) => ({ id: "ally", gx: 2, disposition: -1, ...who, ...over });
  it("the Worm Trill row names the frost worm kind", () => {
    const r = RAW.entries.find((e) => e.name === "Worm Trill");
    expect(r.excludeNames).toEqual(["frost worm", "pakano"]);
    for (const e of RAW.entries.filter((x) => x.name !== "Worm Trill")) expect(e.excludeNames, e.key).toEqual([]);
  });
  it("the validator rejects a malformed excludeNames list", () => {
    const bad = structuredClone(RAW);
    bad.entries[0].excludeNames = "frost worm";
    expect(validateOngoingTable(bad).problems.join()).toMatch(/excludeNames must be a list/);
  });
  it.each([["a frost worm", FROST_WORM], ["Pakano", PAKANO]])("%s ally within 100 feet does not block Worm Trill, offer or use, and is not a target", async (_n, who) => {
    const b = board({ ability: "trill", live, targets: [{ id: "t1", gx: 1 }, ally(who)] });
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0].affectedIds).toEqual(["t1"]);
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(b.calls.saves.map((s) => s.target)).toEqual(["t1"]);
    expect(b.effectsOn("ally")).toEqual([]);
  });
  it("a frost worm that is a foe is not a target either; the others are", async () => {
    const b = board({ ability: "trill", live, targets: [{ id: "t1", gx: 1 }, { id: "worm", gx: 2, ...FROST_WORM }] });
    expect((await offer(b))[0].affectedIds).toEqual(["t1"]);
    await run(b);
    expect(b.calls.saves.map((s) => s.target)).toEqual(["t1"]);
  });
  it("a worm of another kind ally DOES block Worm Trill (offer and use)", async () => {
    const b = board({ ability: "trill", live, targets: [{ id: "t1", gx: 1 }, ally({ name: "Giant Worm", traits: ["animal"] })] });
    expect(await offer(b)).toEqual([]);
    expect(await run(b)).toEqual({ performed: false });
    expect(b.calls.saves).toEqual([]);
  });
  it("a fey ally does NOT block Beckoning Call and is not a target; a non-fey ally does", async () => {
    const fey = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1 }, ally(FEY)] });
    expect((await offer(fey))[0].affectedIds).toEqual(["t1"]);
    expect((await run(fey)).performed).toBe(true);
    expect(fey.calls.saves.map((s) => s.target)).toEqual(["t1"]);
    const plain = board({ ability: "beckoning-29", live, targets: [{ id: "t1", gx: 1 }, ally({ name: "Ogre", traits: ["giant"] })] });
    expect(await offer(plain)).toEqual([]);
    expect(await run(plain)).toEqual({ performed: false });
  });
  it("an ally with no actor neither blocks nor is hit", async () => {
    const b = board({ ability: "trill", live, targets: [{ id: "t1", gx: 1 }, ally({ name: "Ghost" })] });
    b.byId("ally").actor = null;
    expect((await offer(b))[0].affectedIds).toEqual(["t1"]);
    expect((await run(b)).performed).toBe(true);
  });
});
