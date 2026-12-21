import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { halveCursedHealing } from "../scripts/cursed-healing.mjs";
import { deathGripEffect } from "../scripts/death-curse.mjs";
import { makeActor as makeCurseActor } from "./helpers/curse-fixture.mjs";
import { IMMUNITY_SLUG, chooseBattleMedicineTarget, battleMedicineOffer, battleMedicineEntries, executeBattleMedicine } from "../scripts/battle-medicine.mjs";

// #2588 Task 3: the AI-controlled character's Battle Medicine. Each case runs against two actor shapes: the plain one (items an array, skills a
// plain object, no itemTypes) and the live one (actor.items a Foundry Collection, itemTypes the prepared per-type arrays, skills.medicine a
// Statistic with a derived rank, the toolkit's system.slug derived and equipped.carryType a string, combatant tokens with a flags store).
const MODULE = "pf2e-dungeon-crawl";
const makeCursed = () => { const a = makeCurseActor({ id: "aria", live: true }); a.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u1", tokenId: "t-u1", name: "Unrisen" }, halves: ["healing", "vitality"], dc: 30 })]); return a; };
const REAL = JSON.parse(readFileSync(new URL("./fixtures/battle-medicine-real.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

const featItem = (over = {}) => ({ id: "f1", name: "Battle Medicine", type: "feat", system: structuredClone(REAL.feat.system), ...over });
const toolkitItem = (carryType = "held") => ({ id: "tk", name: "Healer's Toolkit", type: "equipment", system: { ...structuredClone(REAL.toolkit.system), slug: "healers-toolkit", equipped: { carryType } } });
const effectItem = (healerId, slug = IMMUNITY_SLUG) => ({ id: `e-${healerId}-${slug}`, type: "effect", system: { slug }, flags: { [MODULE]: { battleMedicine: { healerActorId: healerId } } } });

function mkActor(id, live, { items = [], rank = null, hp = 20, max = 20, traits = [] } = {}) {
  const list = [...items];
  const a = {
    id, name: id, type: "character", system: { attributes: { hp: { value: hp, max } }, traits: { value: traits } },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const it = { ...d, id: `n${list.length}`, type: "effect" }; list.push(it); sync(); return it; })),
    deleteEmbeddedDocuments: vi.fn(async () => []), increaseCondition: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}),
    applyDamage: vi.fn(async () => {}), update: vi.fn(async () => {}),
    skills: rank === null ? {} : { medicine: { rank, slug: "medicine" } },
  };
  const sync = () => {
    if (!live) { a.items = list; return; }
    a.items = collection(list);
    a.itemTypes = { equipment: list.filter((i) => i.type === "equipment"), effect: list.filter((i) => i.type === "effect"), feat: list.filter((i) => i.type === "feat") };
  };
  sync();
  return a;
}

/** A combat: the healer at x=0, `allies` and `foes` at the given squares (disposition -1 is the party side, 1 the foes, as the fixtures elsewhere). */
function build({ live = false, rank = 1, feat = featItem(), toolkit = toolkitItem("held"), allies = [{ id: "ca", gx: 1, hp: 5, max: 20 }], foes = [], healerItems = [] } = {}) {
  const items = [...(feat ? [feat] : []), ...(toolkit ? [toolkit] : []), ...healerItems];
  const healerActor = mkActor("healer", live, { items, rank });
  const token = (id, gx, disposition) => ({ id, x: gx * 100, y: 0, width: 1, height: 1, disposition, flags: {}, getFlag: () => undefined });
  const healer = { id: "ch", name: "Father Threepwood", tokenId: "th", token: token("th", 0, -1), isDefeated: false, getFlag: (s, k) => (s === MODULE && k === "agentControlled" ? true : undefined), actor: healerActor };
  const mk = (o, disposition) => ({
    id: o.id, name: o.name ?? o.id, tokenId: `t-${o.id}`, token: token(`t-${o.id}`, o.gx, disposition), isDefeated: !!o.defeated, getFlag: () => undefined,
    actor: mkActor(`a-${o.id}`, live, { hp: o.hp, max: o.max, items: o.items ?? [], traits: o.traits ?? [] }),
  });
  const a2 = allies.map((o) => mk(o, -1));
  const f2 = foes.map((o) => mk(o, 1));
  const all = [healer, ...a2, ...f2];
  const combat = { id: "k1", round: 1, started: true, scene: { id: "s1", grid: { size: 100 } }, combatant: healer, combatants: collection(all), getFlag: () => undefined };
  return { combat, healer, allies: a2, foes: f2 };
}

describe("chooseBattleMedicineTarget", () => {
  const c = (id, hp, max, over = {}) => ({ id, ally: true, hp, max, immune: false, ...over });
  it("takes the ally with the most missing HP among those below half", () => {
    expect(chooseBattleMedicineTarget([c("a", 9, 20), c("b", 3, 20), c("z", 8, 40)])?.id).toBe("z"); // missing 32 beats 17 and 11
  });
  it("is null with only healthy (half or more), immune, full, enemy or hpless candidates", () => {
    expect(chooseBattleMedicineTarget([c("a", 10, 20), c("b", 20, 20), c("c", 2, 20, { immune: true }), c("d", 2, 20, { ally: false }), c("e", undefined, 20)])).toBeNull();
    expect(chooseBattleMedicineTarget([])).toBeNull();
    expect(chooseBattleMedicineTarget(null)).toBeNull();
  });
  it("breaks a tie by the lowest id", () => {
    expect(chooseBattleMedicineTarget([c("b", 5, 20), c("a", 5, 20)])?.id).toBe("a");
  });
});

describe.each([["plain", false], ["live", true]])("battleMedicineOffer (%s shapes)", (_n, live) => {
  const offer = (o, deps) => { const w = build({ live, ...o }); return { w, res: battleMedicineOffer(w.combat, w.healer, deps) }; };
  it("is offered with the feat, a held toolkit, training and a hurt adjacent ally; the DC is the highest the rank allows", () => {
    for (const [rank, dc, bonus] of [[1, 15, 0], [2, 20, 10], [3, 30, 30], [4, 40, 50]]) {
      expect(offer({ rank }).res).toMatchObject({ ok: true, dc, bonus, patientId: "ca", cost: 1 });
    }
    expect(offer({ toolkit: toolkitItem("worn") }).res.ok).toBe(true);
  });
  it("is not offered with no feat, a stowed or absent toolkit, or Medicine untrained", () => {
    expect(offer({ feat: null }).res).toMatchObject({ ok: false, reason: "no-feat" });
    expect(offer({ toolkit: toolkitItem("stowed") }).res).toMatchObject({ ok: false, reason: "no-toolkit" });
    expect(offer({ toolkit: null }).res).toMatchObject({ ok: false, reason: "no-toolkit" });
    expect(offer({ rank: 0 }).res).toMatchObject({ ok: false, reason: "untrained" });
  });
  it("is not offered for a drifted text (the GM is told once)", () => {
    const drifted = featItem(); drifted.system.description.value = drifted.system.description.value.replace("1 day", "2 days");
    const warnDrift = vi.fn();
    expect(offer({ feat: drifted }, { warnDrift }).res).toMatchObject({ ok: false, reason: "drifted" });
    expect(warnDrift).toHaveBeenCalledTimes(1);
  });
  it("needs the feat's action cost (read from the item) within the actions remaining", () => {
    expect(offer({}, { actionsRemaining: 1 }).res.ok).toBe(true);
    expect(offer({}, { actionsRemaining: 0 }).res).toMatchObject({ ok: false, reason: "actions" });
  });
  it("is not offered with no adjacent ally, only healthy or immune or defeated allies, an enemy, or an undead or construct", () => {
    const none = (o) => expect(offer(o).res).toMatchObject({ ok: false, reason: "no-patient" });
    none({ allies: [] });
    none({ allies: [{ id: "ca", gx: 2, hp: 2, max: 20 }] });
    none({ allies: [{ id: "ca", gx: 1, hp: 10, max: 20 }] });
    none({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, defeated: true }] });
    none({ allies: [], foes: [{ id: "orc", gx: 1, hp: 2, max: 20 }] });
    none({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, traits: ["undead"] }] });
    none({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, traits: ["construct"] }] });
    none({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, items: [effectItem("healer")] }] });
  });
  it("another healer's immunity or Treat Wounds immunity does not hide an ally", () => {
    expect(offer({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, items: [effectItem("other")] }] }).res.ok).toBe(true);
    expect(offer({ allies: [{ id: "ca", gx: 1, hp: 2, max: 20, items: [effectItem("healer", "effect-treat-wounds-immunity")] }] }).res.ok).toBe(true);
  });
  it("picks the most-hurt adjacent ally below half HP", () => {
    const { res } = offer({ allies: [{ id: "a1", gx: 1, hp: 9, max: 20 }, { id: "a2", gx: -1, hp: 3, max: 20 }, { id: "a3", gx: 3, hp: 1, max: 20 }] });
    expect(res.patientId).toBe("a2");
  });
});

describe.each([["plain", false], ["live", true]])("battleMedicineEntries (%s shapes)", (_n, live) => {
  it("is one entry naming the patient, the DC and the cost; none when not offered; never throws", () => {
    const w = build({ live, rank: 2 });
    const entries = battleMedicineEntries(w.combat, w.healer, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ slug: "battle-medicine", name: "Battle Medicine", cost: 1, patientId: "ca", dc: 20 });
    expect(entries[0].summary).toMatch(/ca/);
    const noKit = build({ live, toolkit: null });
    expect(battleMedicineEntries(noKit.combat, noKit.healer, 3)).toEqual([]);
    expect(battleMedicineEntries(null, null, 3)).toEqual([]);
  });
});

describe.each([["plain", false], ["live", true]])("executeBattleMedicine (%s shapes)", (_n, live) => {
  const run = async ({ degree = "success", total = 10, rank = 1, hp = 5, max = 20, rolled = total, ...rest } = {}) => {
    const w = build({ live, rank, allies: [{ id: "ca", gx: 1, hp, max }], ...rest });
    const patient = w.allies[0];
    const deps = {
      rollSkill: vi.fn(async () => (degree ? { degree, total: 18 } : null)), roll: vi.fn(async (formula) => ({ total: rolled, formula })), post: vi.fn(),
      fromUuid: async () => ({ toObject: () => structuredClone(REAL.effect) }),
    };
    const cand = battleMedicineEntries(w.combat, w.healer, 3)[0];
    const res = await executeBattleMedicine(w.combat, w.healer, cand, deps);
    return { w, patient, deps, res, cand };
  };
  const immunityWritten = (patient) => patient.actor.createEmbeddedDocuments.mock.calls.length === 1 && patient.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.slug === IMMUNITY_SLUG;

  it("the heal carries the real feat as its item and its traits (healing, manipulate: no vitality) as roll options, so a Death Grip creature is not halved (#3228, #3277)", async () => {
    const { patient } = await run({ degree: "success" });
    const args = patient.actor.applyDamage.mock.calls[0][0];
    expect(args.item.name).toBe("Battle Medicine");
    expect([...args.rollOptions].sort()).toEqual(REAL.feat.system.traits.value.map((t) => `item:trait:${t}`).sort());
    expect(args.rollOptions.has("item:trait:vitality")).toBe(false);
    const cursed = makeCursed();
    const r = halveCursedHealing(cursed, args);
    expect(r.args.damage).toBe(args.damage); // healing and manipulate only: the curse halves healing AND vitality
    expect(r.note).toBeNull();
  });
  it.each([["success", "2d8"], ["criticalSuccess", "4d8"]])("a %s rolls %s healing at DC 15, applies it as healing and puts the immunity on the patient", async (degree, dice) => {
    const { patient, deps, res } = await run({ degree });
    expect(deps.rollSkill).toHaveBeenCalledWith(expect.anything(), "medicine", 15);
    expect(deps.roll).toHaveBeenCalledWith(dice);
    expect(patient.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -10, token: patient.token, rollOptions: expect.any(Set) }));
    expect(immunityWritten(patient)).toBe(true);
    expect(res).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    expect(res.text).toMatch(/Father Threepwood/);
    expect(res.text).toMatch(/ca/);
    expect(res.text).toMatch(/DC 15/);
    expect(res.text).toMatch(/10 HP/);
    expect(res.text).toMatch(/immune/i);
  });
  it("adds the rank bonus at the higher DCs (expert 20 +10, master 30 +30, legendary 40 +50)", async () => {
    for (const [rank, dc, formula] of [[2, 20, "2d8+10"], [3, 30, "2d8+30"], [4, 40, "2d8+50"]]) {
      const { deps } = await run({ rank, degree: "success" });
      expect(deps.rollSkill).toHaveBeenCalledWith(expect.anything(), "medicine", dc);
      expect(deps.roll).toHaveBeenCalledWith(formula);
    }
  });
  it("clamps what the card says was restored to the missing HP", async () => {
    const { res, patient } = await run({ degree: "criticalSuccess", rolled: 30, hp: 4, max: 20 });
    expect(res.text).toMatch(/16 HP/);
    expect(patient.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -30, token: patient.token, rollOptions: expect.any(Set) }));
  });
  it("a failure restores nothing but still applies the immunity", async () => {
    const { patient, deps, res } = await run({ degree: "failure" });
    expect(deps.roll).not.toHaveBeenCalled();
    expect(patient.actor.applyDamage).not.toHaveBeenCalled();
    expect(immunityWritten(patient)).toBe(true);
    expect(res).toMatchObject({ performed: true, tone: "neutral" });
  });
  it("a critical failure deals 1d8 untyped damage to the target and applies the immunity", async () => {
    const { patient, deps, res } = await run({ degree: "criticalFailure", rolled: 6 });
    expect(deps.roll).toHaveBeenCalledWith("1d8");
    expect(patient.actor.applyDamage).toHaveBeenCalledWith({ damage: 6, token: patient.token });
    expect(immunityWritten(patient)).toBe(true);
    expect(res).toMatchObject({ performed: true, tone: "failure" });
    expect(res.text).toMatch(/6 damage/);
  });
  it("never touches the wounded condition, and writes only the immunity", async () => {
    for (const degree of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      const { patient, w } = await run({ degree });
      for (const a of [patient.actor, w.healer.actor]) {
        expect(a.increaseCondition).not.toHaveBeenCalled();
        expect(a.decreaseCondition).not.toHaveBeenCalled();
        expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
      }
      expect(patient.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    }
  });
  it("a second use on the same patient is not offered; another healer's patient is unaffected", async () => {
    const { w } = await run({ degree: "success" });
    expect(battleMedicineEntries(w.combat, w.healer, 3)).toEqual([]);
  });
  it("a roll that could not be made does nothing (no action spent, no immunity)", async () => {
    const { patient, res } = await run({ degree: null });
    expect(res).toEqual({ performed: false });
    expect(patient.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(patient.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("re-reads the world: a patient who is no longer hurt, in reach or free of immunity is a no-op", async () => {
    const w = build({ live });
    const cand = battleMedicineEntries(w.combat, w.healer, 3)[0];
    const deps = { rollSkill: vi.fn(async () => ({ degree: "success", total: 18 })), roll: vi.fn(async () => ({ total: 5 })), post: vi.fn() };
    w.allies[0].actor.system.attributes.hp.value = 15;
    expect(await executeBattleMedicine(w.combat, w.healer, cand, deps)).toEqual({ performed: false });
    w.allies[0].actor.system.attributes.hp.value = 5;
    expect(await executeBattleMedicine(w.combat, w.healer, { ...cand, patientId: "nobody" }, deps)).toEqual({ performed: false });
    expect(await executeBattleMedicine(w.combat, w.healer, { ...cand, itemId: "other" }, deps)).toEqual({ performed: false });
    expect(deps.rollSkill).not.toHaveBeenCalled();
  });
});
