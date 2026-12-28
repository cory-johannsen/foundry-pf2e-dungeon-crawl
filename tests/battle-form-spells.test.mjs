import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  setBattleFormSpells, findBattleFormRow, battleFormCandidates, battleFormOfferFor, executeBattleFormSpell, shouldOfferForm, formOfferRefusal, chooseForm, tierAt,
  castRankOf, ownBestStrikeDamage, READY_SPELL_CANDIDATE_TYPES, SIZE_SQUARES, BATTLE_FORM_CANDIDATE_TYPE,
} from "../scripts/battle-form-spells.mjs";
import { CANDIDATE_TYPE_CLASS } from "../scripts/form-state.mjs";
import { buildCandidateList } from "../scripts/agent-candidates.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3958 Task 3: the offer policy, the candidates and the self cast, on LIVE-shaped fixtures: real pack spell items (their real description text, so the row's
// descriptionHash really matches), real spell-effect items, a character-type actor (`system.actions` strikes, `getRollOptions()` an Array, `rollOptions.all` an object,
// `spellcasting.contents`), a prepared entry (`slots.slotN.prepared: [{id, expended}]`) or a spontaneous one (`slots.slotN.{value,max}`), a scene with a tokens collection.
const PACK = checkPf2eDataDir();
const TABLE = JSON.parse(readFileSync(new URL("../data/battle-form-spells.json", import.meta.url), "utf8")).entries;
const DC = readCombatSource();
const AC = readFileSync(new URL("../scripts/agent-candidates.mjs", import.meta.url), "utf8");

function walk(dir, name) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${f.name}`;
    if (f.isDirectory()) { const hit = walk(p, name); if (hit) return hit; } else if (f.name === name) return p;
  }
  return null;
}
const packs = () => resolvePf2eDataDir().packsDir;
const slugify = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const spellJson = (name) => JSON.parse(readFileSync(walk(`${packs()}/spells`, `${slugify(name)}.json`), "utf8"));
let SEQ = 0;
/** A spell item as an actor holds it: the pack system data, an id, a slug, its entry as location. */
function spellItem(name, { entryId = "e1", heightened } = {}) {
  const json = spellJson(name);
  const id = `sp${++SEQ}`;
  return { id, name: json.name, slug: slugify(json.name), type: "spell", system: { ...structuredClone(json.system), location: { value: entryId, ...(heightened ? { heightenedLevel: heightened } : {}) } }, isCantrip: false };
}
const effectJson = (uuid) => JSON.parse(readFileSync(walk(`${packs()}/spell-effects`, readdirSync(`${packs()}/spell-effects`).find((f) => JSON.parse(readFileSync(`${packs()}/spell-effects/${f}`, "utf8"))._id === uuid.split(".").pop())), "utf8"));
const fetchEffect = async (uuid) => { const json = effectJson(uuid); return { name: json.name, uuid, toObject: () => structuredClone(json) }; };

const emptySlots = () => Object.fromEntries(Array.from({ length: 11 }, (_, n) => [`slot${n}`, { max: 0, value: 0, prepared: [] }]));
/** A prepared entry with `spells` each prepared in `ranks[i]` (default: its own rank), unexpended. */
function preparedEntry(spells, ranks = []) {
  const slots = emptySlots();
  spells.forEach((s, i) => { const r = ranks[i] ?? s.system.level.value; slots[`slot${r}`].max += 1; slots[`slot${r}`].prepared.push({ id: s.id }); });
  return { id: "e1", system: { prepared: { value: "prepared" }, slots }, spells: { contents: spells } };
}
function spontaneousEntry(spells, value = 1) {
  const slots = emptySlots();
  for (const s of spells) slots[`slot${s.system.level.value}`] = { max: 2, value };
  return { id: "e1", system: { prepared: { value: "spontaneous" }, slots }, spells: { contents: spells } };
}
const fighterStrike = (dice = 1, die = "d8") => ({ ready: true, item: { isRanged: false, system: { damage: { dice, die }, runes: { striking: 0 } } } });
function actorOf({ entries = [], type = "character", actions = [fighterStrike()], strMod = 3, rollOptions = [] } = {}) {
  const created = [];
  const actor = {
    id: "a1", name: "Fighter", type,
    system: { actions, abilities: { str: { mod: strMod } } },
    rollOptions: { all: Object.fromEntries(rollOptions.map((o) => [o, true])) },
    getRollOptions: () => [...rollOptions],
    itemTypes: { effect: [] },
    spellcasting: { contents: entries },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.push(...docs); return docs; }),
    created,
  };
  return actor;
}
/** A scene with the given other tokens (gx, gy, in squares), a 100 px grid and 3000 px each way. */
function sceneOf(others = []) {
  const scene = { grid: { size: 100 }, width: 3000, height: 3000, walls: { contents: [] }, tokens: others.map((o, i) => ({ id: `o${i}`, x: o.gx * 100, y: o.gy * 100, width: 1, height: 1 })) };
  const tokenDoc = { id: "t1", x: 0, y: 0, width: 1, height: 1, parent: scene };
  return { scene, tokenDoc };
}
const ctxOf = (over = {}) => ({ spellCandidates: [{ type: "strike" }, { type: "stride" }], actionsRemaining: 3, ...sceneOf(), ...over });
const entryFor = (name, opts) => { const s = spellItem(name, opts); return { spell: s, entry: preparedEntry([s], opts?.rank ? [opts.rank] : []) }; };
const casterOf = (name, { rank, ...over } = {}) => { const { spell, entry } = entryFor(name, { rank }); return { spell, entry, actor: actorOf({ entries: [entry], ...over }) }; };

beforeEach(() => setBattleFormSpells(structuredClone(TABLE)));

describe.skipIf(!PACK.ok)("the battle-form spell offer (#3958)", () => {
  it("offers a fighter with Animal Form and no other spell the best usable form (never orca or shark)", () => {
    const { actor, spell, entry } = casterOf("Animal Form");
    const out = battleFormCandidates(actor, ctxOf());
    expect(out).toHaveLength(1);
    const c = out[0];
    expect(c).toMatchObject({ type: BATTLE_FORM_CANDIDATE_TYPE, cost: 2, spellId: spell.id, entryId: entry.id, castRank: 2, formValue: "bear", rowKey: "battle-form|animal-form" });
    expect(c.id).toBe("castBattleForm:animal-form");
    expect(["orca", "shark"]).not.toContain(c.formValue);
    expect(c.label).toBe("Animal Form (bear)");
    expect(c.summary).toMatch(/^Animal Form \(bear\): 2 actions/);
    expect(c.summary).toMatch(/no spellcasting in the form/);
  });

  it("offers ONE candidate per spell, however many choices it has", () => {
    const { actor } = casterOf("Animal Form");
    expect(battleFormCandidates(actor, ctxOf()).filter((c) => c.spellId)).toHaveLength(1);
  });

  it("refuses while a ready attack, debuff, heal or other spell candidate is on the list, and not for a Strike or a Stride", () => {
    const { actor } = casterOf("Animal Form");
    for (const type of READY_SPELL_CANDIDATE_TYPES) {
      expect(battleFormCandidates(actor, ctxOf({ spellCandidates: [{ type: "strike" }, { type }] })), type).toEqual([]);
      expect(formOfferRefusal(actor, [{ type }], 3)).toBe("a ready spell candidate");
    }
    expect(shouldOfferForm(actor, ctxOf({ spellCandidates: [{ type: "strike" }, { type: "stride" }, { type: "seek" }, { type: "endTurn" }] }))).toBe(true);
  });

  it("the ready-spell types are exactly the spell-class candidate types (form-state's table) but its own", () => {
    const spellTypes = Object.entries(CANDIDATE_TYPE_CLASS).filter(([, c]) => c === "spell").map(([t]) => t).filter((t) => t !== BATTLE_FORM_CANDIDATE_TYPE && t !== "castShield"); // #4026: Shield is a self-cast filler like a form, not a ready spell that blocks one
    expect([...READY_SPELL_CANDIDATE_TYPES].sort()).toEqual(spellTypes.sort());
    expect(CANDIDATE_TYPE_CLASS[BATTLE_FORM_CANDIDATE_TYPE]).toBe("spell");
  });

  it("refuses when the actor's own Strike is better, and offers once the form's beats it", () => {
    const strong = casterOf("Animal Form", { actions: [fighterStrike(2, "d12")], strMod: 5 }); // 13 + 5 = 18 > 10
    expect(ownBestStrikeDamage(strong.actor)).toBe(18);
    expect(battleFormCandidates(strong.actor, ctxOf())).toEqual([]);
    const weak = casterOf("Animal Form", { actions: [fighterStrike(1, "d4")], strMod: 0 }); // 2.5
    expect(battleFormCandidates(weak.actor, ctxOf())).toHaveLength(1);
    const equal = casterOf("Animal Form", { actions: [fighterStrike(1, "d12")], strMod: 4 }); // 6.5 + 4 = 10.5 > 10
    expect(battleFormCandidates(equal.actor, ctxOf())).toEqual([]);
  });

  it("the actor's own Strike: a ranged weapon takes no Strength modifier, a Strike that is not ready (stowed) does not count", () => {
    const ranged = { ready: true, item: { isRanged: true, system: { damage: { dice: 1, die: "d8" }, runes: { striking: 1 } } } }; // striking: 2 dice
    const stowed = { ready: false, item: { isRanged: false, system: { damage: { dice: 3, die: "d12" }, runes: { striking: 0 } } } };
    const actor = actorOf({ actions: [ranged, stowed], strMod: 4 });
    expect(ownBestStrikeDamage(actor)).toBe(9); // 2d8 = 9, no Strength; the unready 3d12 is ignored
    expect(ownBestStrikeDamage(actorOf({ actions: [] }))).toBe(0);
  });

  it("a non-caster's form must beat its own: an actor with no Strike at all is offered it", () => {
    const { actor } = casterOf("Animal Form", { actions: [] });
    expect(battleFormCandidates(actor, ctxOf())).toHaveLength(1);
  });

  it("refuses in a battle form (the roll option, in either live shape), and with under 2 actions", () => {
    const inForm = casterOf("Animal Form", { rollOptions: ["battle-form"] });
    expect(battleFormCandidates(inForm.actor, ctxOf())).toEqual([]);
    const onlyObject = casterOf("Animal Form");
    onlyObject.actor.rollOptions.all["battle-form"] = true;
    expect(battleFormCandidates(onlyObject.actor, ctxOf())).toEqual([]);
    const { actor } = casterOf("Animal Form");
    expect(battleFormCandidates(actor, ctxOf({ actionsRemaining: 1 }))).toEqual([]);
    expect(battleFormCandidates(actor, ctxOf({ actionsRemaining: 2 }))).toHaveLength(1);
  });

  it("refuses an actor that is neither a character nor an NPC (#4013 rewrote this: an NPC is now offered through npc-battle-form.mjs, tests/npc-battle-form.test.mjs)", () => {
    const { actor } = casterOf("Animal Form", { type: "vehicle" });
    expect(formOfferRefusal(actor, [], 3)).toBe("not a character");
    expect(battleFormCandidates(actor, ctxOf())).toEqual([]);
  });

  it("refuses a spell with no ready slot (expended prepared instance, empty spontaneous pool)", () => {
    const { actor, entry } = casterOf("Animal Form");
    entry.system.slots.slot2.prepared[0].expended = true;
    expect(battleFormCandidates(actor, ctxOf())).toEqual([]);
    const s = spellItem("Animal Form");
    const spont = actorOf({ entries: [spontaneousEntry([s], 0)] });
    expect(battleFormCandidates(spont, ctxOf())).toEqual([]);
    const ready = actorOf({ entries: [spontaneousEntry([s], 1)] });
    expect(battleFormCandidates(ready, ctxOf())).toHaveLength(1);
    expect(castRankOf(s, spontaneousEntry([s], 1))).toBe(2);
  });

  it("a prepared spell is cast at the rank of the slot holding it (lowest unexpended), a heightened one at the higher rank", () => {
    const s = spellItem("Animal Form");
    expect(castRankOf(s, preparedEntry([s], [4]))).toBe(4);
    const lowOk = preparedEntry([s], [2]);
    lowOk.system.slots.slot5.prepared.push({ id: s.id });
    expect(castRankOf(s, lowOk)).toBe(2);
  });

  it("the footprint: a Huge form needs 3x3 free squares (never 4x4), a Large form 2x2, a Medium one nothing", () => {
    expect(SIZE_SQUARES).toMatchObject({ tiny: 1, sm: 1, med: 1, lg: 2, huge: 3, grg: 4 });
    const huge = casterOf("Animal Form", { rank: 5 });
    expect(battleFormCandidates(huge.actor, ctxOf()).map((c) => c.castRank)).toEqual([5]); // free scene
    const inside3 = sceneOf([{ gx: 2, gy: 2 }]); // inside the 3x3 block
    expect(battleFormCandidates(huge.actor, ctxOf(inside3))).toEqual([]);
    const outside3 = sceneOf([{ gx: 3, gy: 3 }]); // inside a 4x4 block only: a 3x3 Huge still fits
    expect(battleFormCandidates(huge.actor, ctxOf(outside3))).toHaveLength(1);
    const edge = sceneOf([]);
    edge.scene.width = 200; edge.scene.height = 200; // the scene's edge is too near
    expect(battleFormCandidates(huge.actor, ctxOf(edge))).toEqual([]);
    const large = casterOf("Animal Form", { rank: 4 });
    expect(battleFormCandidates(large.actor, ctxOf(sceneOf([{ gx: 1, gy: 1 }])))).toEqual([]);
    expect(battleFormCandidates(large.actor, ctxOf(sceneOf([{ gx: 2, gy: 2 }])))).toHaveLength(1);
    const medium = casterOf("Animal Form", { rank: 2 });
    expect(battleFormCandidates(medium.actor, ctxOf(sceneOf([{ gx: 1, gy: 0 }, { gx: 0, gy: 1 }, { gx: 1, gy: 1 }])))).toHaveLength(1);
    expect(battleFormCandidates(huge.actor, ctxOf({ tokenDoc: null, scene: null }))).toEqual([]); // no token to measure: a Huge form fails closed
  });

  it("Primal Herd (Huge only) is refused when the 3x3 is blocked", () => {
    const { actor } = casterOf("Primal Herd", { rank: 10 });
    expect(battleFormCandidates(actor, ctxOf())).toHaveLength(1);
    expect(battleFormCandidates(actor, ctxOf(sceneOf([{ gx: 1, gy: 2 }])))).toEqual([]);
  });

  it("heightened: a rank-4 cast of Animal Form uses the rank-4 bracket (Large, the rank-4 damage)", () => {
    const { actor } = casterOf("Animal Form", { rank: 4 });
    const [c] = battleFormCandidates(actor, ctxOf());
    expect(c.castRank).toBe(4);
    const row = findBattleFormRow(actor.spellcasting.contents[0].spells.contents[0]);
    const form = row.effects[0].forms.find((f) => f.value === c.formValue);
    expect(tierAt(form, 4).size).toBe("lg");
    expect(tierAt(form, 4).from).toBe(4);
    expect(tierAt(form, 3).from).toBe(3);
    expect(tierAt(form, 1)).toBeNull();
  });

  it("only a usable form is ever chosen; the best Strike wins, ties go to table order", () => {
    const row = findBattleFormRow(casterOf("Animal Form").spell);
    const picked = chooseForm(row, 2);
    expect(picked.form.value).toBe("bear");
    const orca = row.effects[0].forms.find((f) => f.value === "orca");
    expect(orca.usable).toBe(false);
    const bigUnusable = structuredClone(row);
    const f = bigUnusable.effects[0].forms.find((x) => x.value === "orca");
    f.tiers[0].strikes[0].averageDamage = 999; // best on paper, but it has no land speed
    expect(chooseForm(bigUnusable, 2).form.value).toBe("bear");
    expect(chooseForm(row, 5, () => false)).toBeNull();
    expect(chooseForm(row, 5, (sq) => sq.gw < 3)).toBeNull();
  });

  it("Dinosaur Form: the form IS the effect; the best of its 6 effects wins (no ChoiceSet)", () => {
    const { actor, spell } = casterOf("Dinosaur Form");
    const [c] = battleFormCandidates(actor, ctxOf(sceneOf()));
    const row = findBattleFormRow(spell);
    expect(row.effects).toHaveLength(6);
    const best = chooseForm(row, 4);
    expect(c.effectUuid).toBe(best.effect.uuid);
    expect(c.formValue).toBeNull();
    expect(best.effect.name).toMatch(/Brontosaurus/); // 18, the first of the 18s in table order (Deinonychus 14.5 and Tyrannosaurus 15.5 lose)
    expect(c.summary).toMatch(/^Dinosaur Form \(Brontosaurus\)/);
  });

  it("a changed description drops only that spell's row (the hash)", () => {
    const a = casterOf("Animal Form");
    const b = casterOf("Insect Form");
    b.spell.system.description = { ...b.spell.system.description, value: `${b.spell.system.description.value} (edited)` };
    expect(findBattleFormRow(b.spell)).toBeNull();
    expect(findBattleFormRow(a.spell)?.name).toBe("Animal Form");
    const actor = actorOf({ entries: [{ ...a.entry, spells: { contents: [a.spell, b.spell] }, system: { prepared: { value: "prepared" }, slots: preparedEntry([a.spell, b.spell]).system.slots } }] });
    expect(battleFormCandidates(actor, ctxOf()).map((c) => c.rowKey)).toEqual(["battle-form|animal-form"]);
  });

  it("the group B spells (and any spell with no row) never produce a candidate", () => {
    for (const name of ["Dragon Form", "Element Embodied", "Monstrosity Form", "Nature Incarnate", "Apex Companion", "Avatar"]) {
      const { actor, spell } = casterOf(name);
      expect(findBattleFormRow(spell), name).toBeNull();
      expect(battleFormCandidates(actor, ctxOf()), name).toEqual([]);
    }
  });

  it("buildCandidateList takes the offer as a closure over the candidates it built: before End turn, and refused beside a ready spell", () => {
    const { actor } = casterOf("Animal Form");
    const offer = battleFormOfferFor({ actor, token: sceneOf().tokenDoc });
    const list = buildCandidateList({ opponents: [], readyActions: [], turnState: { actionsRemaining: 3, mapIncrement: 0 }, battleFormOffer: offer });
    expect(list.map((c) => c.type)).toEqual(["castBattleForm", "endTurn"]);
    const withSpell = buildCandidateList({
      opponents: [{ id: "o", name: "Orc", distanceSquares: 1, hasLineOfSight: true }], readyActions: [], turnState: { actionsRemaining: 3, mapIncrement: 0 },
      readyBuffSpells: [{ id: "b", slug: "buff", label: "Buff", cost: 2, rangeSquares: 6, entryId: "e1" }], allies: [{ id: "al", name: "Ally", distanceSquares: 1, hp: 1, maxHp: 2 }], battleFormOffer: offer,
    });
    expect(withSpell.some((c) => c.type === "castBuff")).toBe(true);
    expect(withSpell.some((c) => c.type === "castBattleForm")).toBe(false);
  });

  it("an offer that throws offers nothing and never breaks the turn", () => {
    const offer = battleFormOfferFor({ actor: { type: "character", get spellcasting() { throw new Error("boom"); } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(offer([], 3)).toEqual([]);
  });

  it("the card names the action and tells the result", () => {
    const { actor } = casterOf("Animal Form");
    const [c] = battleFormCandidates(actor, ctxOf());
    const shown = describeAgentAction(c, { performed: true, text: "Animal Form: becomes bear (rank 2)", tone: "success" });
    expect(shown.summary).toBe("Animal Form (bear)");
    expect(shown.result).toEqual({ text: "Animal Form: becomes bear (rank 2)", tone: "success" });
  });
});

describe.skipIf(!PACK.ok)("the self cast (#3958)", () => {
  const coreOf = (over = {}) => {
    const user = { flags: { pf2e: { settings: { showCheckDialogs: true } } }, update: vi.fn(async () => {}) };
    return { castSpellEntry: vi.fn(async () => {}), fromUuid: vi.fn(fetchEffect), user: () => user, userDoc: user, ...over };
  };
  const setup = (name = "Animal Form", opts = {}) => {
    const made = casterOf(name, opts);
    const [candidate] = battleFormCandidates(made.actor, ctxOf());
    const { tokenDoc } = sceneOf();
    return { ...made, candidate, combatant: { id: "c1", name: "Fighter", actor: made.actor, token: tokenDoc } };
  };

  it("casts once with no target, then creates the effect once on the caster with the pick baked in and the level at the cast rank", async () => {
    const { actor, candidate, combatant, entry, spell } = setup("Animal Form", { rank: 4 });
    const core = coreOf();
    const result = await executeBattleFormSpell({}, combatant, candidate, core);
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    expect(result.text).toBe("Animal Form: becomes bear (rank 4)");
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
    expect(core.castSpellEntry).toHaveBeenCalledWith(combatant, entry, spell, { createMessage: true, rank: 4 });
    expect(core.fromUuid).toHaveBeenCalledWith(candidate.effectUuid);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [data]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(data.name).toBe("Spell Effect: Animal Form");
    expect(data.system.level.value).toBe(4); // the pack effect's own level is the base rank 2
    const set = data.system.rules.find((r) => r.key === "ChoiceSet");
    expect(set.selection).toBe("bear");
    expect(Object.values(data.flags.pf2e.rulesSelections)).toContain("bear");
    expect(result.gmNote).toBeUndefined();
  });

  it("turns the check dialogs off for the cast and restores them after, even when the cast throws", async () => {
    const { candidate, combatant } = setup();
    const core = coreOf();
    await executeBattleFormSpell({}, combatant, candidate, core);
    expect(core.userDoc.update.mock.calls.map((c) => c[0]["flags.pf2e.settings.showCheckDialogs"])).toEqual([false, true]);
    const boom = coreOf({ castSpellEntry: vi.fn(async () => { throw new Error("cast failed"); }) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await executeBattleFormSpell({}, combatant, candidate, boom)).toEqual({ performed: false }); // nothing cast: nothing spent
    expect(boom.userDoc.update.mock.calls.map((c) => c[0]["flags.pf2e.settings.showCheckDialogs"])).toEqual([false, true]);
  });

  it("a failing create after the cast is a GM note to create the form by hand, never a throw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [label, mutate] of [
      ["create rejects", (s, c) => { s.actor.createEmbeddedDocuments.mockRejectedValue(new Error("nope")); return c; }],
      ["create drops it", (s, c) => { s.actor.createEmbeddedDocuments.mockResolvedValue([]); return c; }],
      ["fromUuid rejects", (s, c) => coreOf({ fromUuid: vi.fn(async () => { throw new Error("gone"); }) })],
      ["effect missing", (s, c) => coreOf({ fromUuid: vi.fn(async () => null) })],
    ]) {
      const s = setup();
      const core = mutate(s, coreOf());
      const result = await executeBattleFormSpell({}, s.combatant, s.candidate, core);
      expect(result.performed, label).toBe(true);
      expect(result.tone, label).toBe("failure");
      expect(result.gmNote, label).toMatch(/by hand/);
      expect(core.castSpellEntry, label).toHaveBeenCalledTimes(1);
    }
  });

  it("a pick on a form no longer in the row is refused unspent, and an effect with no ChoiceSet to answer is a note (the slot is spent)", async () => {
    const s = setup();
    const core = coreOf();
    const stale = { ...s.candidate, formValue: "dragon" };
    const refused = await executeBattleFormSpell({}, s.combatant, stale, core);
    expect(refused).toEqual({ performed: false });
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    const noSet = coreOf({ fromUuid: vi.fn(async (uuid) => { const e = await fetchEffect(uuid); const o = e.toObject(); o.system.rules = o.system.rules.filter((r) => r.key !== "ChoiceSet"); return { ...e, toObject: () => o }; }) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await executeBattleFormSpell({}, s.combatant, s.candidate, noSet);
    expect(result).toMatchObject({ performed: true, tone: "failure" });
    expect(result.gmNote).toMatch(/by hand/);
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("Dinosaur Form: no ChoiceSet, the chosen effect created as it is, at the cast rank", async () => {
    const { actor, candidate, combatant } = setup("Dinosaur Form");
    const core = coreOf();
    const result = await executeBattleFormSpell({}, combatant, candidate, core);
    expect(result.performed).toBe(true);
    expect(core.fromUuid).toHaveBeenCalledWith(candidate.effectUuid);
    const [[, [data]]] = actor.createEmbeddedDocuments.mock.calls;
    expect(data.name).toMatch(/Brontosaurus/);
    expect(data.system.level.value).toBe(4);
    expect(result.text).toMatch(/^Dinosaur Form: becomes Dinosaur Form \(Brontosaurus\)/);
  });

  it("spends the slot once: one cast per execution, none when the pick no longer holds (in a form, NPC, spell gone, row hash changed, no room)", async () => {
    const s = setup();
    const core = coreOf();
    s.actor.rollOptions.all["battle-form"] = true;
    expect(await executeBattleFormSpell({}, s.combatant, s.candidate, core)).toEqual({ performed: false });
    s.actor.rollOptions.all["battle-form"] = false;
    s.spell.system.description = { value: "<p>edited</p>" };
    expect(await executeBattleFormSpell({}, s.combatant, s.candidate, core)).toEqual({ performed: false });
    const npc = setup();
    npc.actor.type = "npc";
    expect(await executeBattleFormSpell({}, npc.combatant, npc.candidate, core)).toEqual({ performed: false });
    const gone = setup();
    gone.entry.spells.contents.length = 0;
    expect(await executeBattleFormSpell({}, gone.combatant, gone.candidate, core)).toEqual({ performed: false });
    const huge = setup("Animal Form", { rank: 5 });
    huge.combatant.token = sceneOf([{ gx: 1, gy: 1 }]).tokenDoc; // a token in the 3x3
    expect(await executeBattleFormSpell({}, huge.combatant, huge.candidate, core)).toEqual({ performed: false });
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    const wrongRow = setup();
    expect(await executeBattleFormSpell({}, wrongRow.combatant, { ...wrongRow.candidate, rowKey: "battle-form|insect-form" }, core)).toEqual({ performed: false });
    expect(await executeBattleFormSpell({}, wrongRow.combatant, { ...wrongRow.candidate, rowKey: undefined }, core)).toEqual({ performed: false });
    const ok = setup();
    await executeBattleFormSpell({}, ok.combatant, ok.candidate, core);
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
  });

  it("the next decision sees the form: the actor's state after the create reads as in a battle form, so no second form is offered", async () => {
    const { actor, candidate, combatant } = setup();
    const core = coreOf();
    await executeBattleFormSpell({}, combatant, candidate, core);
    actor.rollOptions.all["battle-form"] = true; // what pf2e's BattleForm rule raises once the effect is on
    expect(battleFormCandidates(actor, ctxOf())).toEqual([]);
  });
});

describe("the wiring in dungeon-combat.mjs (source pins, #3958)", () => {
  it("pins the import, the core, the dispatch and the argument verbatim", () => {
    // #2728 PR 11: the import line is split between the core (executeBattleFormSpell) and combat-agent-turn.mjs (battleFormOfferFor), both in the combined source
    expect(DC).toContain('import { executeBattleFormSpell } from "./battle-form-spells.mjs"; // #3958\n');
    expect(DC).toContain('import { battleFormOfferFor } from "./battle-form-spells.mjs"; // #3958\n');
    expect(DC).toContain("const BATTLE_FORM_SPELL_CORE = Object.freeze({ castSpellEntry, fromUuid: (uuid) => fromUuid(uuid), user: () => game.user });\n");
    expect(DC).toContain('  } else if (candidate.type === "castBattleForm") { const result = await executeBattleFormSpell(combat, combatant, candidate, BATTLE_FORM_SPELL_CORE); if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale); executionResult = result; // #3958\n');
    expect(DC).toContain("    battleFormOffer: battleFormOfferFor(combatant), // #3958\n");
    expect(DC.split("battleFormOfferFor(").length - 1).toBe(1);
    expect(DC.split("executeBattleFormSpell(").length - 1).toBe(1);
  });

  it("pins the closure parameter and its single splice before End turn in agent-candidates.mjs", () => {
    expect(AC).toContain("immobilized = false, battleFormOffer = null, shieldOffer = null, commandOffer = null }) {");
    expect(AC).toContain("if (typeof battleFormOffer === 'function') candidates.splice(candidates.length - 1, 0, ...battleFormOffer(candidates, turnState.actionsRemaining));");
    expect(AC).not.toMatch(/from ['"]\.\/battle-form-spells\.mjs['"]/);
  });
});
