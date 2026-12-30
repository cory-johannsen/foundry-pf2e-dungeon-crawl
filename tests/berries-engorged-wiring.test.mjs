import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { validateOwnStateTable, setOwnStateTable } from "../scripts/npc-own-state.mjs";
import { validateBloodSprayTable, setBloodSprayTable, isEngorged } from "../scripts/blood-engorged.mjs";
import { registerDrainDecayHooks } from "../scripts/drain-decay.mjs";
import { adjustmentsFor } from "../scripts/iwr-adjustments.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { makeTroopUser } from "./helpers/make-troop-user.mjs"; // #4306
import { actorOf, liveItem, packItem, worldOf, pack, MODULE, LOSS_PER_DRAINED } from "./helpers/drain-riders-world.mjs";

// #2746 wiring: the REAL Drainberry Bush and Strangleroot items (pf2e 8.7.2) through the real offer (computeNpcSelfEntries /
// buildNpcSelfVocabulary / buildNpcSelfCandidates), the real executor (executeNpcSelfCandidate), the real condition/damage/effect seams, the
// real Blood Spray executor and the real updateWorldTime hook. Only Foundry (actors, dice, the save roll) is faked. Written BEFORE the implementation.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const GRAB = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const OWN = validateOwnStateTable(load("data/npc-own-state-abilities.json")).entries;
const SPRAY = validateBloodSprayTable(load("data/npc-blood-spray.json")).entries;
const DAY = 86400;
const H = 3600;

let damageTotal;
let spraySaves; // enemy id -> reflex outcome
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(GRAB);
  setOwnStateTable(OWN);
  setBloodSprayTable(SPRAY);
  damageTotal = 20;
  spraySaves = {};
  globalThis.game.time.worldTime = 1000;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 5; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
    async evaluate() { this.total = damageTotal; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); r.formula = this.formula; return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setGrabSaveTable(null); setOwnStateTable(null); setBloodSprayTable(null); vi.restoreAllMocks(); });

const outcomeRoll = (id, table) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: table[id] ?? "failure" } } } }); return { total: 18, dice: [] }; });
function victim(id, { square = 1, conds = { grabbed: 1 }, type = "character", fortOutcomes = {} } = {}) {
  const actor = actorOf(id, { type, hp: 60, max: 60, conds });
  actor.saves.fortitude.roll = outcomeRoll(id, fortOutcomes);
  actor.saves.reflex.roll = outcomeRoll(id, spraySaves);
  return { id, square, actor };
}
const hasPack = pack.ok;

describe.runIf(hasPack)("Drainberry Bush: Drain Blood grows a cluster per creature damaged (Task 1)", () => {
  const bush = (flags) => {
    const drain = liveItem(packItem("Drainberry Bush", "Drain Blood"));
    const berries = liveItem(packItem("Drainberry Bush", "Blood Berries"));
    const actor = actorOf("bush", { name: "Drainberry Bush", items: [drain, berries] });
    if (flags) actor.flags.healCounters = flags;
    return { drain, actor };
  };
  const run = async (w, item) => {
    expect(await grabSaveCandidates(w.combat, w.npc, item)).toHaveLength(1);
    return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId: "a" });
  };
  it("three held creatures (one saves): two clusters grow, expiring a day on, after rolling the bush's initial clusters; the card names them", async () => {
    const { drain, actor } = bush();
    const vs = [victim("a"), victim("b"), victim("c", { fortOutcomes: { c: "success" } })];
    const w = worldOf(actor, { victims: vs });
    const r = await run(w, drain);
    expect(r.performed).toBe(true);
    expect(actor.flags.healCounters["blood-berries"]).toEqual(Array(5 + 2).fill(1000 + DAY)); // Roll stub: 5 initial + 2 grown
    expect(r.text).toMatch(/Blood berries: \+2 \(now 7 live clusters\)/);
    expect(r.gmNote ?? "").not.toMatch(/berries/);
  });
  it("a bush that already has clusters keeps its older expiries and drops an expired one", async () => {
    const { drain, actor } = bush({ "blood-berries": [500, 5000] });
    const w = worldOf(actor, { victims: [victim("a")] });
    await run(w, drain);
    expect(actor.flags.healCounters["blood-berries"]).toEqual([5000, 1000 + DAY]);
  });
});

describe.runIf(hasPack)("Strangleroot: engorged, bleed immunity, Blood Spray, hourly Drained decrease (Tasks 2 and 3)", () => {
  const root = (hp = 20) => {
    const drain = liveItem(packItem("Strangleroot", "Drain Blood"));
    const spray = liveItem(packItem("Strangleroot", "Blood Spray"));
    const passive = liveItem(packItem("Strangleroot", "Blood Engorged"));
    const actor = actorOf("root", { name: "Strangleroot", hp, max: 100, immunities: ["bleed", "unconscious", "visual"], items: [drain, spray, passive] });
    return { drain, spray, actor };
  };
  const drainIt = async (w, drain, targetId = "r1") => executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: drain.id, targetId });
  const restrained = (id = "r1", o = {}) => victim(id, { conds: { restrained: 1, ...(o.conds ?? {}) }, ...o });
  const sprayEntries = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.npc, remaining)).filter((e) => e.family === "bloodSpray");
  const foe = (id, square) => victim(id, { square, conds: {} });

  it("Drain Blood: the plain Drained, the one 1-hour Blood Engorged effect, the decay marker; no GM notes about them", async () => {
    const { drain, actor } = root();
    const v = restrained();
    const w = worldOf(actor, { victims: [v] });
    const r = await drainIt(w, drain);
    expect(r.performed).toBe(true);
    expect(v.actor.getCondition("drained").value).toBe(1);
    expect(isEngorged(actor, 1001)).toBe(true);
    const engorged = actor.itemTypes.effect.filter((e) => e.name === "Blood Engorged");
    expect(engorged).toHaveLength(1);
    expect(engorged[0].flags[MODULE].bloodEngorged.expiresAtWorldTime).toBe(1000 + H);
    expect(engorged[0].flags[MODULE].endsWithCombat).toBeUndefined();
    const marker = v.actor.itemTypes.effect.find((e) => e.flags[MODULE]?.drainDecay);
    expect(marker.flags[MODULE].drainDecay).toEqual({ nextDecayAt: 1000 + H, sourceActorId: "root" });
    expect(r.text).toMatch(/blood engorged for 1 hour/);
    expect(r.gmNote ?? "").not.toMatch(/engorged|per hour|not modeled/);
  });
  it("a second Drain Blood renews the one effect and keeps the victim's decay schedule", async () => {
    const { drain, actor } = root();
    const v = restrained();
    const w = worldOf(actor, { victims: [v] });
    await drainIt(w, drain);
    globalThis.game.time.worldTime = 1500;
    await drainIt(w, drain);
    expect(v.actor.getCondition("drained").value).toBe(2);
    expect(actor.itemTypes.effect.filter((e) => e.name === "Blood Engorged")).toHaveLength(1);
    expect(actor.itemTypes.effect.find((e) => e.name === "Blood Engorged").flags[MODULE].bloodEngorged.expiresAtWorldTime).toBe(1500 + H);
    expect(v.actor.itemTypes.effect.filter((e) => e.flags[MODULE]?.drainDecay)).toHaveLength(1);
    expect(v.actor.itemTypes.effect.find((e) => e.flags[MODULE]?.drainDecay).flags[MODULE].drainDecay.nextDecayAt).toBe(1000 + H);
  });
  it("engorges even when the drain dealt no damage (the text says 'becomes blood engorged')", async () => {
    const { drain, actor } = root();
    const v = restrained("r1", { });
    v.actor.applyDamage = vi.fn(async () => {});
    const w = worldOf(actor, { victims: [v] });
    await drainIt(w, drain);
    expect(isEngorged(actor, 1001)).toBe(true);
  });
  it("#3237: Drain Blood's effect carries pf2e's Immunity remove rule (no module IWR adjustment); deleting the effect removes the rule's source", async () => {
    const { drain, actor } = root();
    const w = worldOf(actor, { victims: [restrained()] });
    await drainIt(w, drain);
    const adj = () => adjustmentsFor(w.combat, w.who("c1"), { worldTime: 1001 });
    const fx = actor.itemTypes.effect.find((e) => e.name === "Blood Engorged");
    expect(fx.system.rules).toEqual([{ key: "Immunity", mode: "remove", type: ["bleed"] }]);
    expect(adj()).toEqual([]);
    await fx.delete();
    expect(actor.itemTypes.effect.some((e) => e.name === "Blood Engorged")).toBe(false);
  });
  it("Blood Spray is NOT offered unengorged, offered while engorged with an enemy in 20 feet (cost 2), not with none or out of reach", async () => {
    const { actor } = root();
    const w = worldOf(actor, { victims: [foe("e1", 4)], grabbed: [] });
    expect(await sprayEntries(w)).toEqual([]);
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    const entries = await sprayEntries(w);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Blood Spray", cost: 2, affectedIds: ["e1"] });
    expect(entries[0].summary).toMatch(/20-foot emanation.*basic Reflex save \(DC 25\).*6d10 poison/);
    expect(await sprayEntries(w, 1)).toEqual([]);
    expect(await sprayEntries(worldOf(actor, { victims: [], grabbed: [] }))).toEqual([]);
    expect(await sprayEntries(worldOf(actor, { victims: [foe("far", 6)], grabbed: [] }))).toEqual([]);
    globalThis.game.time.worldTime = 1000 + H; // expired
    expect(await sprayEntries(w)).toEqual([]);
  });
  // #4306 (added after the wiring; checked by a reverted-source mutant): the Blood Spray executor prints the #4190 troop geometry, GM-only.
  const sprayRun = async ({ troop }) => {
    const { actor } = root();
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    const w = worldOf(actor, { victims: [foe("e1", 2)], grabbed: [] });
    if (troop) makeTroopUser(w.npc, [[0, 0], [0, 9]], { size: 1 });
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const candidate = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "blood-spray" }] }).find((c) => c.family === "bloodSpray");
    return executeNpcSelfCandidate(w.combat, w.npc, candidate);
  };
  it("Blood Spray by a troop user: the GM note carries the emanation heading and the segment; the result text does not", async () => {
    const r = await sprayRun({ troop: true });
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/emanation from/);
    expect(r.gmNote).toMatch(/segment/);
    expect(r.text).not.toMatch(/emanation from/);
  });
  it("Blood Spray with no troop on either side: no geometry line", async () => {
    const r = await sprayRun({ troop: false });
    expect(r.gmNote ?? "").not.toMatch(/emanation from/);
  });
  it("Blood Spray: 6d10 poison rolled once, each enemy saves on its own (a throwing save does not stop the others), the effect always ends", async () => {
    const { actor, spray } = root();
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    spraySaves.e1 = "failure"; spraySaves.e2 = "success"; // the same object the foes' rolls read
    const e1 = foe("e1", 2), e2 = foe("e2", 3), e3 = foe("e3", 4);
    e3.actor.saves.reflex.roll = vi.fn(async () => { throw new Error("roll blew up"); });
    const w = worldOf(actor, { victims: [e1, e2, e3], grabbed: [] });
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const candidate = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "blood-spray" }] }).find((c) => c.family === "bloodSpray");
    expect(candidate).toBeTruthy();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(e1.actor.system.attributes.hp.value).toBe(60 - 20); // failure: full 20
    expect(e2.actor.system.attributes.hp.value).toBe(60 - 10); // success on a basic save: half
    expect(e3.actor.system.attributes.hp.value).toBe(60);
    expect(r.gmNote).toMatch(/e3/);
    expect(isEngorged(actor, 1001)).toBe(false);
    expect(actor.itemTypes.effect.filter((e) => e.name === "Blood Engorged")).toEqual([]);
    expect(spray.toMessage).toHaveBeenCalledTimes(1);
    for (const e of [e1, e2]) expect(e.actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(25);
  });
  it("#3385: Blood Spray's emanation is area damage: applyDamage receives the area-damage roll option as a Set", async () => {
    const { actor, spray } = root();
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    spraySaves.e1 = "failure";
    const e1 = foe("e1", 2);
    const seen = [];
    const real = e1.actor.applyDamage;
    e1.actor.applyDamage = vi.fn(async (args) => { seen.push(args.rollOptions); return real.call(e1.actor, args); });
    const w = worldOf(actor, { victims: [e1], grabbed: [] });
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const candidate = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "blood-spray" }] }).find((c) => c.family === "bloodSpray");
    await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(Set);
    expect([...seen[0]]).toEqual(["area-damage"]);
  });
  it("Blood Spray ends the engorged state even when every save succeeds; with the effect gone at execution nothing is spent", async () => {
    const { actor, spray } = root();
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    spraySaves.e1 = "criticalSuccess";
    const w = worldOf(actor, { victims: [foe("e1", 2)], grabbed: [] });
    const candidate = { type: "npcSelf", family: "bloodSpray", itemId: spray.id, cost: 2, effect: "bloodSpray", name: "Blood Spray" };
    const r = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(r.performed).toBe(true);
    expect(isEngorged(actor, 1001)).toBe(false);
    spray.toMessage.mockClear();
    const again = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(again).toEqual({ performed: false });
    expect(spray.toMessage).not.toHaveBeenCalled();
  });
  it("a changed Blood Spray text is not offered (the pin)", async () => {
    const { actor, spray } = root();
    spray.system.description.value = spray.system.description.value.replace("dc:25", "dc:26");
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    expect(await sprayEntries(worldOf(actor, { victims: [foe("e1", 2)], grabbed: [] }))).toEqual([]);
  });
  it("after an hour of world time the victim's Drained falls by 1 through the real updateWorldTime hook, and the marker ends at 0", async () => {
    const { drain, actor } = root();
    const v = restrained();
    const w = worldOf(actor, { victims: [v] });
    await drainIt(w, drain);
    expect(v.actor.getCondition("drained").value).toBe(1);
    const hooks = { on: vi.fn() };
    registerDrainDecayHooks(hooks, { isGm: () => true, actors: () => [v.actor, actor] });
    const fire = hooks.on.mock.calls.find((c) => c[0] === "updateWorldTime")[1];
    await fire(1000 + H - 1, 60);
    expect(v.actor.getCondition("drained").value).toBe(1);
    await fire(1000 + H, 60);
    expect(v.actor.getCondition("drained")).toBeNull();
    expect(v.actor.itemTypes.effect.find((e) => e.flags[MODULE]?.drainDecay)).toBeUndefined();
  });
  it("Drained 5 still kills and marks nothing", async () => {
    const { drain, actor } = root();
    const v = restrained("r1", { conds: { restrained: 1, drained: 4 } });
    const w = worldOf(actor, { victims: [v] });
    await drainIt(w, drain);
    expect(v.actor.itemTypes.effect.find((e) => e.flags[MODULE]?.drainDecay)).toBeUndefined();
  });
});

describe("module wiring", () => {
  it("module.mjs registers the decay hooks through safeRegister, beside the until-healed hooks", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/safeRegister\("registerDrainDecayHooks"/);
    expect(src).toMatch(/import \{ registerDrainDecayHooks \} from "\.\/drain-decay\.mjs"/);
  });
});
