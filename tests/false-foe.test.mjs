import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf, ongoingOffered, ongoingCompulsionOf } from "../scripts/npc-ongoing-effects.mjs";
import { ongoingEntries, executeOngoing } from "../scripts/npc-ongoing-execute.mjs";
import { falseFoeEntry, falseFoeEntries, chooseFoe, executeFalseFoe, FALSE_FOE_FAMILY } from "../scripts/false-foe.mjs";
import { runTurnEnd, runTurnStartSaves } from "../scripts/ongoing-schedule.mjs";
import { compelledCandidates } from "../scripts/sustained-effects.mjs";
import { withCompulsion } from "../scripts/combat-leaves-2.mjs";
import { combatantOpponents } from "../scripts/combat-leaves.mjs";
import { combatantAllies } from "../scripts/combat-primitives.mjs";
import { degreeVsDc } from "../scripts/combat-primitives.mjs";
import { board, MODULE_ID } from "./helpers/ongoing-fixture.mjs";

// #2765 Task 3: False Foe (Japalisura). The REAL pf2e 8.7.2 item, the shipped table (a group C row with a Deception `check`), scripted dice and saves.
// Plain and live-shaped fixtures (`actor.perception.dc.value` live versus `system.perception.dc` as a number on the source).
const RAW = JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"));
const TABLE = validateOngoingTable(RAW).entries;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const TARGETS = [{ id: "t1", gx: 1 }, { id: "foeA", gx: 2 }, { id: "foeB", gx: 4 }];

/** The Japalisura next to t1, whose own allies are foeA (near) and foeB (far); a scripted Deception roll against t1's Perception DC `dc`. */
function setup({ live = false, targets = TARGETS, roll = { total: 20, natural: 10 }, dc = 18, degrees = {} } = {}) {
  const b = board({ ability: "false-foe", live, targets, degrees });
  for (const t of b.targets) {
    if (live) t.actor.perception = { dc: { value: dc } };
    else t.actor.system.perception = { dc };
  }
  const rollSkillTotal = vi.fn(async () => roll);
  const core = { ...b.core, combatantOpponents, rollSkillTotal, degreeVsDc };
  const entry = () => falseFoeEntry(b.item);
  const offer = (n = 3) => falseFoeEntries(b.combat, b.src, b.item, entry(), n, core);
  const run = async (targetId = "t1") => {
    const [c] = (await offer()).filter((e) => e.targetId === targetId);
    return executeFalseFoe(b.combat, b.src, b.item, c, core);
  };
  return { b, core, rollSkillTotal, entry, offer, run };
}
const recordOf = (b, id = "t1") => ongoingOf(b.effectsOn(id).find((e) => ongoingOf(e)));
const immunity = (b, id) => b.combat.getFlag(MODULE_ID, "npcAbilityImmunity")?.[b.item.id]?.[id] ?? 0;

describe("the shipped row", () => {
  const row = () => RAW.entries.find((e) => e.name === "False Foe");
  it("is one group C row pinned to the real text: a Deception check against Perception, an adjacent target, once per round, Will DC 32", () => {
    expect(validateOngoingTable(RAW).problems).toEqual([]);
    expect(row()).toMatchObject({ descriptionHash: "1fe4c1b7c151ab", group: "C", cost: 1, save: { stat: "will", dc: 32 }, shape: { type: "single", rangeFeet: 5 }, frequency: { max: 1, per: "round" }, check: { skill: "deception", against: "perception" }, compulsion: { kind: "attackTarget" }, extend: null, attacked: null, repeat: null });
  });
  it("critical success is a 1-minute record, success a short one that the first turn's end cuts, failure a 1-day immunity, critical failure nothing", () => {
    const d = row().degrees;
    expect(d.criticalSuccess).toMatchObject({ none: false, recordSeconds: 60, immuneSeconds: null });
    expect(d.success).toMatchObject({ none: false, recordSeconds: 12, immuneSeconds: null });
    expect(d.failure).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(d.criticalFailure).toMatchObject({ none: true, immuneSeconds: null });
  });
  it("the validator rejects a malformed check or an unknown compulsion kind and keeps the rest", () => {
    const bad = structuredClone(RAW);
    bad.entries.find((e) => e.name === "False Foe").check = { skill: "athletics", against: "perception" };
    bad.entries.find((e) => e.name === "Compel Condemned" && e.save.dc === 22).compulsion = { kind: "teleport" };
    const { problems, entries } = validateOngoingTable(bad);
    expect(problems.join("\n")).toMatch(/check must be/);
    expect(problems.join("\n")).toMatch(/compulsion must be null or/);
    expect(entries.length).toBe(RAW.entries.length - 2);
  });
  it("is matched by the matcher and the shared gate, and a changed text by neither", () => {
    const b = board({ ability: "false-foe" });
    expect(falseFoeEntry(b.item)?.name).toBe("False Foe");
    expect(ongoingOffered(b.item, TABLE)?.name).toBe("False Foe");
    b.item.system.description.value += "<p>Extra.</p>";
    expect(falseFoeEntry(b.item)).toBeNull();
    expect(ongoingOffered(b.item, TABLE)).toBeNull();
    expect(falseFoeEntry(board({ ability: "compel-catrina" }).item)).toBeNull(); // an ongoing row without a check
  });
  it("the generic ongoing offer and executor leave it alone (it has no Will save to roll first)", async () => {
    const s = setup();
    expect(await ongoingEntries(s.b.combat, s.b.src, s.b.item, s.entry(), 3, s.core)).toEqual([]);
    expect(await executeOngoing(s.b.combat, s.b.src, s.b.item, { family: "ongoing", itemId: s.b.item.id, targetId: "t1", cost: 1 }, s.core)).toEqual({ performed: false });
  });
});

describe.each([[false], [true]])("chooseFoe (live shape %s)", (live) => {
  const fx = (targets) => { const s = setup({ live, targets }); return s.b; };
  it("is the target's nearest ALLY, never one of the Japalisura's side even when it is nearer (the target attacks its own side)", () => {
    const b = fx([...TARGETS, { id: "decoy", gx: 1, gy: 0, disposition: -1 }]);
    const core = { combatantAllies, pf2eDistanceFeet: b.core.pf2eDistanceFeet };
    expect(chooseFoe(b.combat, b.byId("t1"), b.src, core)).toBe("foeA");
    expect(b.byId("decoy").token.disposition).toBe(-1);
  });
  it("is the target's nearest ally that is not the Japalisura or the target", () => {
    const b = fx(TARGETS);
    const core = { combatantAllies, pf2eDistanceFeet: b.core.pf2eDistanceFeet };
    expect(chooseFoe(b.combat, b.byId("t1"), b.src, core)).toBe("foeA");
  });
  it("never the Japalisura or the target itself; null when the target has no ally", () => {
    const b = fx([{ id: "t1", gx: 1 }]);
    const core = { combatantAllies, pf2eDistanceFeet: b.core.pf2eDistanceFeet };
    expect(chooseFoe(b.combat, b.byId("t1"), b.src, core)).toBeNull();
    const c = fx(TARGETS);
    expect(chooseFoe(c.combat, c.byId("t1"), c.src, core)).not.toBe("src");
  });
  it("breaks a tie in distance by the lower HP, and skips a defeated ally", () => {
    const b = fx([{ id: "t1", gx: 2 }, { id: "up", gx: 1, gy: 1 }, { id: "low", gx: 3, gy: 1 }]);
    const core = { combatantAllies, pf2eDistanceFeet: b.core.pf2eDistanceFeet };
    b.byId("up").actor.system.attributes.hp.value = 15;
    b.byId("low").actor.system.attributes.hp.value = 4;
    expect(chooseFoe(b.combat, b.byId("t1"), b.src, core)).toBe("low");
    b.byId("low").isDefeated = true;
    expect(chooseFoe(b.combat, b.byId("t1"), b.src, core)).toBe("up");
  });
});

describe.each([[false], [true]])("the offer (live shape %s)", (live) => {
  it("is one 1-action entry per adjacent foe that has another enemy to point at, with the check in the summary", async () => {
    const s = setup({ live });
    const out = await s.offer();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: FALSE_FOE_FAMILY, cost: 1, targetId: "t1", name: "False Foe" });
    expect(out[0].summary).toBe("False Foe (1 action): t1, Deception against its Perception DC; critical success: it attacks foeA for 1 minute (Will DC 32 at the end of each of its turns)");
  });
  it("is not offered at 10 feet, with no action left, with no other enemy to choose, for an immune target, or one that already carries it", async () => {
    expect(await setup({ live, targets: [{ id: "t1", gx: 2 }, { id: "foeA", gx: 3 }] }).offer()).toEqual([]);
    expect(await setup({ live }).offer(0)).toEqual([]);
    expect(await setup({ live, targets: [{ id: "t1", gx: 1 }] }).offer()).toEqual([]);
    const imm = setup({ live });
    await imm.b.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { [imm.b.item.id]: { t1: 99999 } });
    expect(await imm.offer()).toEqual([]);
    const carrying = setup({ live, roll: { total: 40, natural: 15 } });
    await carrying.run();
    carrying.b.combat.round = 2; // the frequency has recharged: only the record it carries stops a second use
    expect(await carrying.offer()).toEqual([]);
  });
  it("once per round: not offered again in the round it was used, back in the next", async () => {
    const s = setup({ live, roll: { total: 5, natural: 2 } }); // a critical failure applies nothing, so only the frequency can stop a second use
    await s.run();
    expect(await s.offer()).toEqual([]);
    s.b.combat.round = 2;
    expect(await s.offer()).toHaveLength(1);
  });
});

describe.each([[false], [true]])("the check and its four degrees (live shape %s)", (live) => {
  it("critical success: a 1-minute record naming the chosen creature, and an end-of-turn Will DC 32 save", async () => {
    const s = setup({ live, roll: { total: 28, natural: 10 } }); // 28 vs DC 18: +10
    const r = await s.run();
    expect(r.performed).toBe(true);
    expect(s.rollSkillTotal.mock.calls[0][1]).toBe("deception");
    expect(recordOf(s.b)).toMatchObject({ sourceAbility: "False Foe", sourceCombatantId: "src", chosenId: "foeA", endTurnSave: true, expiresAt: 1060, save: { stat: "will", dc: 32 }, grants: [], outcome: "criticalSuccess" });
    expect(recordOf(s.b).freeAtEndOf).toBeUndefined();
    expect(s.b.effectsOn("t1")[0].system.duration.value).toBe(60);
    expect(immunity(s.b, "t1")).toBe(0);
    expect(r.text).toMatch(/t1 \(Perception DC 18\)/);
    expect(r.text).toMatch(/foeA/);
    expect(s.b.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("success: the same record, ending at the end of the creature's first turn with no save", async () => {
    const s = setup({ live, roll: { total: 20, natural: 10 } });
    await s.run();
    expect(recordOf(s.b)).toMatchObject({ chosenId: "foeA", freeAtEndOf: "t1", outcome: "success", expiresAt: 1012 });
    expect(recordOf(s.b).endTurnSave).toBeUndefined();
  });
  it("failure: the target sees through it and is immune to False Foe for 1 day; no record", async () => {
    const s = setup({ live, roll: { total: 14, natural: 10 } }); // 14 vs 18: failure
    const r = await s.run();
    expect(s.b.effectsOn("t1")).toEqual([]);
    expect(immunity(s.b, "t1")).toBe(1000 + 86400);
    expect(r.text).toMatch(/immune to False Foe for 1 day/);
  });
  it("critical failure: nothing is applied (the text lists no effect): no record, no immunity, no condition", async () => {
    const s = setup({ live, roll: { total: 5, natural: 3 } }); // 5 vs 18: -13
    const r = await s.run();
    expect(r.performed).toBe(true);
    expect(s.b.effectsOn("t1")).toEqual([]);
    expect(immunity(s.b, "t1")).toBe(0);
    expect(s.b.calls.applied.filter((a) => a.degree.immuneSeconds)).toEqual([]);
    expect(s.b.byId("t1").actor.itemTypes.condition).toEqual([]);
    expect(r.text).toMatch(/critical failure/);
  });
  it("a natural 20 or 1 moves the degree, as for any check", async () => {
    const up = setup({ live, roll: { total: 14, natural: 20 } }); // failure -> success
    await up.run();
    expect(recordOf(up.b)).toMatchObject({ outcome: "success" });
    const down = setup({ live, roll: { total: 20, natural: 1 } }); // success -> failure
    await down.run();
    expect(recordOf(down.b)).toBeNull();
    expect(immunity(down.b, "t1")).toBe(1000 + 86400);
  });
  it("reads the Perception DC from the live Statistic or the prepared number, and rolls nothing when it cannot be read", async () => {
    const s = setup({ live, dc: 25, roll: { total: 24, natural: 10 } });
    await s.run();
    expect(recordOf(s.b)).toBeNull(); // 24 vs 25: failure
    const none = setup({ live });
    for (const t of none.b.targets) { delete t.actor.perception; delete t.actor.system.perception; }
    expect(await none.run()).toEqual({ performed: false });
    expect(none.rollSkillTotal).not.toHaveBeenCalled();
  });
  it("a changed text, or a failed roll, spends nothing", async () => {
    const s = setup({ live });
    const [c] = await s.offer();
    s.b.item.system.description.value += "<p>Extra.</p>";
    expect(await executeFalseFoe(s.b.combat, s.b.src, s.b.item, c, s.core)).toEqual({ performed: false });
    const bad = setup({ live });
    bad.core.rollSkillTotal = vi.fn(async () => null);
    const [c2] = await bad.offer();
    expect(await executeFalseFoe(bad.b.combat, bad.b.src, bad.b.item, c2, bad.core)).toEqual({ performed: false });
    expect(bad.b.effectsOn("t1")).toEqual([]);
  });
});

describe.each([[false], [true]])("the seam (live shape %s)", (live) => {
  const strike = (targetId) => ({ id: `strike:fist:${targetId}`, type: "strike", targetId, summary: `fist vs ${targetId}` });
  const stride = (targetId) => ({ id: `stride:approach:${targetId}`, type: "stride", posture: "approach", targetId, summary: `Move toward ${targetId}` });
  const end = { id: "endTurn", type: "endTurn" };
  async function afflicted(degreeRoll = { total: 28, natural: 10 }) {
    const s = setup({ live, roll: degreeRoll });
    await s.run();
    return s;
  }
  it("ongoingCompulsionOf names the chosen creature while the record lasts and the chosen creature is in the fight; the Japalisura need not be", async () => {
    const s = await afflicted();
    expect(ongoingCompulsionOf(s.b.combat, "t1", TABLE, 1000)).toMatchObject({ abilityName: "False Foe", compulsion: { kind: "attackTarget" }, targetCombatantId: "foeA" });
    expect(ongoingCompulsionOf(s.b.combat, "t1", TABLE, 1061)).toBeNull();
    s.b.src.isDefeated = true;
    expect(ongoingCompulsionOf(s.b.combat, "t1", TABLE, 1000)).toMatchObject({ targetCombatantId: "foeA" });
    s.b.byId("foeA").isDefeated = true;
    expect(ongoingCompulsionOf(s.b.combat, "t1", TABLE, 1000)).toBeNull(); // nothing left to attack
  });
  it("the compelled creature is narrowed to the Strike against the chosen creature, else a Stride toward it, never to ending its turn while it can do one", async () => {
    const s = await afflicted();
    const withStrike = withCompulsion([stride("foeA"), strike("foeB"), strike("foeA"), strike("src"), end], s.b.combat, s.b.byId("t1"));
    expect(withStrike.map((c) => c.id)).toEqual(["strike:fist:foeA"]);
    expect(withStrike[0].summary).toMatch(/^Compelled by False Foe: fist vs foeA/);
    const walks = withCompulsion([stride("src"), stride("foeA"), strike("foeB"), end], s.b.combat, s.b.byId("t1"));
    expect(walks.map((c) => c.id)).toEqual(["stride:approach:foeA"]);
  });
  it("with no route (no Strike, no Stride toward it) the turn ends, with a GM line", async () => {
    const s = await afflicted();
    const report = vi.fn();
    const out = compelledCandidates([stride("src"), strike("foeB"), end], s.b.byId("t1"), { compulsion: ongoingCompulsionOf(s.b.combat, "t1", TABLE, 1000), isAgentControlled: () => true, isAdjacent: () => false, report });
    expect(out).toEqual([end]);
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/can't reach/));
  });
  it("a player character is not narrowed (the GM is whispered instead); a creature that saved or whose record ran out is not compelled", async () => {
    const s = await afflicted();
    s.b.byId("t1").getFlag = () => false;
    const input = [stride("foeA"), end];
    expect(withCompulsion(input, s.b.combat, s.b.byId("t1"))).toBe(input);
    const gone = await afflicted({ total: 14, natural: 10 });
    const l = [stride("foeA"), end];
    expect(withCompulsion(l, gone.b.combat, gone.b.byId("t1"))).toBe(l);
  });
});

describe.each([[false], [true]])("how it ends (live shape %s)", (live) => {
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
  async function afflicted(roll) {
    const s = setup({ live, roll });
    await s.run();
    return s;
  }
  it("critical success: at the end of each of its turns the creature rolls Will DC 32; a failure keeps it, a success ends it", async () => {
    const s = await afflicted({ total: 28, natural: 10 });
    const d = deps(s.b, ["failure", "criticalSuccess"]);
    await runTurnEnd(s.b.combat, "foeA", d.deps); // someone else's turn ends: nothing
    expect(d.calls.saves).toEqual([]);
    await runTurnEnd(s.b.combat, "t1", d.deps);
    expect(d.calls.saves[0]).toMatchObject({ target: "t1", save: "will", dc: 32 });
    expect(recordOf(s.b)).toBeTruthy();
    expect(d.calls.posts.join()).toMatch(/fails the Will DC 32 save at the end of its turn: False Foe stays/);
    await runTurnEnd(s.b.combat, "t1", d.deps);
    expect(s.b.effectsOn("t1")).toEqual([]);
    expect(d.calls.posts.join()).toMatch(/False Foe on <strong>t1<\/strong> ends \(a Will save passed\)/);
  });
  it("success: it ends at the end of the creature's first turn, without a save", async () => {
    const s = await afflicted({ total: 20, natural: 10 });
    const d = deps(s.b);
    await runTurnEnd(s.b.combat, "foeA", d.deps);
    expect(recordOf(s.b)).toBeTruthy();
    await runTurnEnd(s.b.combat, "t1", d.deps);
    expect(s.b.effectsOn("t1")).toEqual([]);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.posts.join()).toMatch(/False Foe on <strong>t1<\/strong> ends \(its first turn ended\)/);
  });
  it("a player character gets a GM whisper for the save at the end of its turn, and the record stays", async () => {
    const s = await afflicted({ total: 28, natural: 10 });
    s.b.byId("t1").getFlag = () => false;
    const d = deps(s.b);
    await runTurnEnd(s.b.combat, "t1", d.deps);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.whispers.join()).toMatch(/t1 may attempt a Will DC 32 save against False Foe/);
    expect(recordOf(s.b)).toBeTruthy();
  });
  it("a player character's turn start is a GM whisper naming who it must attack; an AI-driven one is not whispered", async () => {
    const s = await afflicted({ total: 28, natural: 10 });
    const ai = deps(s.b);
    await runTurnStartSaves(s.b.combat, s.b.byId("t1"), ai.deps);
    expect(ai.calls.whispers).toEqual([]);
    s.b.byId("t1").getFlag = () => false;
    const pc = deps(s.b);
    await runTurnStartSaves(s.b.combat, s.b.byId("t1"), pc.deps);
    expect(pc.calls.whispers.join()).toMatch(/t1 believes foeA is its mortal foe: it must spend all its actions to reach and attack foeA/);
  });
});
