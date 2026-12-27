import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, executeNpcSelfCandidate, applyDefeatIfReducedToZero } from "../scripts/dungeon-combat.mjs";
import { pushTokenAway, computeHeldEscapeEntries } from "../scripts/combat-leaves-4.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { setAttachTable, validateAttachTable } from "../scripts/npc-attach.mjs";
import { attachOf, attachedHostOf, setAttach, markDrained } from "../scripts/attach-record.mjs";
import { postStrikeRiderReminder } from "../scripts/dungeon-strike-riders.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { attachItem, drainItem, liveItem } from "./helpers/attach-fixture.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2738 Task 4: the whole path through the REAL seams. A live-shaped Bloodseeker's Barbed Leg Strike hits a Medium host (real
// applyAgentDecision -> the Strike seam -> resolveAttachRider -> the record flag, Off-Guard effect); the real candidate builder
// (getPendingAgentTurn) offers Blood Drain only against that host; the real executor (executeNpcSelfCandidate) drains it and marks the
// record; then the real defeat seam (applyDefeatIfReducedToZero) and the real push seam (pushTokenAway) bleed the host.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const GRAB_TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const ATTACH_TABLE = validateAttachTable(load("data/npc-attach-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

beforeEach(() => {
  installStrikeGlobals();
  setGrabSaveTable(GRAB_TABLE);
  setAttachTable(ATTACH_TABLE);
});

/** A host that loses HP when damaged and keeps its embedded effects, the live shape the drain reads. */
function liveHost(id, gx, gy) {
  const c = opponent(id, gx, gy, { hp: 20 });
  const effects = [];
  c.actor.itemTypes.effect = effects;
  c.actor.items = effects;
  c.actor.system.attributes.hp.temp = 0;
  c.actor.system.traits.value = ["human", "humanoid"];
  c.actor.traits = new Set(["human", "humanoid"]);
  c.actor.applyDamage = vi.fn(async ({ damage }) => { c.actor.system.attributes.hp.value -= damage.total ?? 0; });
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${effects.length}`, ...structuredClone(s) }; effects.push(e); return e; }));
  c.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } });
  c.actor.uuid = `Actor.${id}`;
  return c;
}

function bloodseeker({ drainHash = "0d578a2937b1f2", attachHash = "02b3c80c4c9efc", hosts }) {
  const drain = ability({ name: "Blood Drain", description: drainItem(drainHash).system.description.value });
  const attach = liveItem(attachItem(attachHash), "att1");
  const barbedLeg = strike("barbed-leg", { outcomes: ["success"] });
  barbedLeg.item.system.attackEffects = { value: ["attach"] };
  const w = setup({ item: drain, strikes: [barbedLeg], opponents: hosts, picks: [], npcItems: [attach], npcGx: 1, npcGy: 1 });
  w.npc.actor.system.traits.size.value = "tiny";
  w.npc.actor.update = vi.fn(async () => {});
  w.npc.toggleDefeated = vi.fn(async () => { w.npc.isDefeated = true; });
  w.npc.actor.itemTypes.effect = [];
  w.npc.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `n${w.npc.actor.itemTypes.effect.length}`, ...structuredClone(s) }; w.npc.actor.itemTypes.effect.push(e); return e; }));
  w.npc.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = w.npc.actor.itemTypes.effect.findIndex((e) => e.id === i); if (k >= 0) w.npc.actor.itemTypes.effect.splice(k, 1); } });
  // the attach record flag writes like Foundry's (merge, `-=` deletes)
  const store = {};
  const get = w.combat.getFlag;
  const set = w.combat.setFlag;
  w.combat.getFlag = (m, k) => (k === "attachRecord" ? store[k] : get(m, k));
  w.combat.setFlag = async (m, k, v) => (k === "attachRecord" ? foundrySetFlag(store, k, v) : set(m, k, v));
  w.store = store;
  w.drain = drain;
  return w;
}
const offered = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((e) => e.name === "Blood Drain").map((e) => e.targetId);
const drainIt = (w, targetId) => executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.drain.id, targetId });

describe("Attach through the real seams", () => {
  it("hit -> record and Off-Guard -> Blood Drain offered only against the host -> drained -> killed bleeds the host", async () => {
    const pc = liveHost("pc", 2, 1);
    const pc2 = liveHost("pc2", 1, 2); // adjacent too, never the host
    const w = bloodseeker({ hosts: [pc, pc2] });

    // before the hit: not attached, so the drain is offered against nobody
    expect(await offered(w.combat)).toEqual([]);

    await applyAgentDecision(w.combat, "npc", "strike:barbed-leg:pc", "r");
    expect(attachOf(w.combat, "npc")).toMatchObject({ hostId: "pc", limb: "barbed-leg", drained: false, bleedOnEnd: true });
    expect(w.npc.actor.itemTypes.effect.map((e) => e.flags[MODULE].attachOffGuard)).toEqual([{ attackerId: "npc", who: "attacker" }]);
    expect(pc.actor.createEmbeddedDocuments).not.toHaveBeenCalled(); // not held, no Off-Guard on the host
    expect(attachedHostOf(w.combat, "npc")).toBe(pc);

    expect(await offered(w.combat)).toEqual(["pc"]);

    const r = await drainIt(w, "pc");
    expect(r).toMatchObject({ performed: true });
    expect(pc.actor.system.attributes.hp.value).toBeLessThan(20);
    expect(pc.actor.itemTypes.effect.some((e) => e.flags?.[MODULE]?.untilHealed)).toBe(true);
    expect(attachOf(w.combat, "npc").drained).toBe(true);

    // the real defeat seam: the drained attacker is killed
    w.npc.actor.system.attributes.hp.value = 0;
    pc.actor.applyDamage.mockClear();
    await applyDefeatIfReducedToZero(w.npc);
    expect(attachOf(w.combat, "npc")).toBeNull();
    expect(w.npc.actor.itemTypes.effect).toHaveLength(0);
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(pc.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("1[bleed]");
    expect(w.store.attachRecord).toEqual({});
  });

  it("a Strike that hits an equal-size host does not attach and the drain is not offered", async () => {
    const pc = liveHost("pc", 2, 1);
    const w = bloodseeker({ hosts: [pc] });
    w.npc.actor.system.traits.size.value = "med";
    await applyAgentDecision(w.combat, "npc", "strike:barbed-leg:pc", "r");
    expect(attachOf(w.combat, "npc")).toBeNull();
    expect(await offered(w.combat)).toEqual([]);
  });

  it("an undrained attacker killed gives no bleed", async () => {
    const pc = liveHost("pc", 2, 1);
    const w = bloodseeker({ hosts: [pc] });
    await applyAgentDecision(w.combat, "npc", "strike:barbed-leg:pc", "r");
    w.npc.actor.system.attributes.hp.value = 0;
    pc.actor.applyDamage.mockClear(); // the Strike's own damage landed first
    await applyDefeatIfReducedToZero(w.npc);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(attachOf(w.combat, "npc")).toBeNull();
  });

  it("the real push seam: a drained attacker pushed away bleeds the host, an undrained one does not", async () => {
    const pc = liveHost("pc", 2, 1);
    const w = bloodseeker({ hosts: [pc] });
    w.combat.scene.tokens = [];
    await applyAgentDecision(w.combat, "npc", "strike:barbed-leg:pc", "r");
    await drainIt(w, "pc");
    expect(attachOf(w.combat, "npc").drained).toBe(true);
    pc.actor.applyDamage.mockClear();
    await pushTokenAway(w.combat, pc, w.npc, 1);
    expect(attachOf(w.combat, "npc")).toBeNull();
    expect(pc.actor.applyDamage.mock.calls.map((c) => c[0].damage.formula)).toEqual(["1[bleed]"]);
  });

  it("the rider's GM reminder is not posted for a reviewed Attach (the rider whispers its own result)", async () => {
    const pc = liveHost("pc", 2, 1);
    const w = bloodseeker({ hosts: [pc] });
    globalThis.ChatMessage.create.mockClear();
    await postStrikeRiderReminder(w.npc, w.npc.actor.system.actions[0] ?? { slug: "barbed-leg", item: { slug: "barbed-leg", system: { attackEffects: { value: ["attach"] } } } }, "success");
    const reminders = globalThis.ChatMessage.create.mock.calls.filter((c) => /Rider effect/.test(c[0]?.content ?? ""));
    expect(reminders).toEqual([]);
  });
});

describe("the host's Escape through the real decision path (an AI host)", () => {
  function hostWorld({ outcome }) {
    const bug = opponent("bug", 2, 1, { size: "tiny", hp: 5 });
    bug.actor.skills = { athletics: { mod: 5, dc: { value: 15 } } };
    bug.actor.uuid = "Actor.bug";
    const w = setup({ item: ability({ name: "Slam", description: "<p>x</p>" }), strikes: [], opponents: [bug], picks: [{ type: "escapeAttach", slug: "escape-attach-bug" }], npcGx: 1, npcGy: 1 });
    w.npc.actor.system.traits.size.value = "lg";
    w.npc.actor.uuid = "Actor.npc";
    w.npc.actor.skills = { athletics: { mod: 9, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); }) }, acrobatics: { mod: 2 } };
    w.npc.actor.itemTypes.effect = [];
    const store = {};
    const get = w.combat.getFlag;
    const set = w.combat.setFlag;
    w.combat.getFlag = (m, k) => (k === "attachRecord" ? store[k] : get(m, k));
    w.combat.setFlag = async (m, k, v) => (k === "attachRecord" ? foundrySetFlag(store, k, v) : set(m, k, v));
    return { ...w, bug, store };
  }
  it("is offered through computeHeldEscapeEntries (1 action) only while attached, and the real executor ends the attach with no bleed", async () => {
    const w = hostWorld({ outcome: "success" });
    await setAttach(w.combat, w.bug, w.npc, { bleedOnEnd: true });
    await markDrained(w.combat, "bug");
    expect(computeHeldEscapeEntries(w.combat, w.npc, 0).filter((e) => e.type === "escapeAttach")).toEqual([]);
    const entries = computeHeldEscapeEntries(w.combat, w.npc, 3).filter((e) => e.type === "escapeAttach");
    expect(entries).toMatchObject([{ type: "escapeAttach", attackerId: "bug", dc: 15, descriptorKey: "escapeAttach" }]);
    await applyAgentDecision(w.combat, "npc", "escapeAttach:bug", "r");
    expect(w.npc.actor.skills.athletics.roll).toHaveBeenCalled();
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(w.store.attachRecord).toEqual({});
    expect(w.npc.actor.applyDamage).not.toHaveBeenCalled(); // no bleed on Escape
    expect(computeHeldEscapeEntries(w.combat, w.npc, 3).filter((e) => e.type === "escapeAttach")).toEqual([]);
  });
  it("a failed Escape leaves the attach standing", async () => {
    const w = hostWorld({ outcome: "failure" });
    await setAttach(w.combat, w.bug, w.npc, {});
    await applyAgentDecision(w.combat, "npc", "escapeAttach:bug", "r");
    expect(attachOf(w.combat, "bug")).not.toBeNull();
  });
});

// Call-through lines the behavioural tests above do not reach (the AtVariant Strike seam and the module
// bootstrap): pinned by source so a removed line fails here.
describe("#2738 call-through lines that no behavioural test reaches", () => {
  const text = (rel) => readScriptText(new URL(`../${rel}`, import.meta.url), "utf8");
  it("both Strike seams call resolveAttachRider right after resolveDrainBloodRider", () => {
    const lines = text("scripts/dungeon-combat.mjs").split("\n");
    const drain = lines.flatMap((l, i) => (l.includes("await resolveDrainBloodRider(") ? [i] : []));
    expect(drain.length).toBe(2);
    for (const i of drain) expect(lines[i + 1]).toContain("await resolveAttachRider(combat, combatant, target, strike, outcome)");
  });
  it("module.mjs registers the attach hooks through safeRegister", () => {
    expect(text("scripts/module.mjs")).toMatch(/safeRegister\("registerAttachHooks", \(\) => registerAttachHooks\(Hooks\)\)/);
  });
});
