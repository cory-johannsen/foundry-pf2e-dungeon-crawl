// #4013: an NPC that casts a battle-form spell takes the form. pf2e's BattleForm rule is character-only (the verifier's live read: validActorTypes ["character"]; TempHP, CreatureSize,
// BaseSpeed, Sense, Strike, FlatModifier, Resistance all allow npc), so the module translates the #3958 table row into plain rule elements and its own `assumeForm` record (#1077).
// LIVE shapes (the verifier's read of a scratch NPC, a Hobgoblin Soldier copy with an innate primal Elemental Form at rank 5): `system.attributes.speed` is NULL derived (the source is
// { value, otherSpeeds, details }) and the real Speeds are `system.movement.speeds.<type>.{value, base}`; AC is `system.attributes.ac.value` (derived 18); the Strikes are
// `system.actions` entries whose `item` is the melee item (`isRanged` false/true), the item's total modifier `system.bonus.value`; the casting entry is `prepared.value: "innate"`.
// Real pack data: the table rows (data/battle-form-spells.json), the pack spell and the pack spell effect. Made-up creature names.
import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { setBattleFormSpells, findBattleFormRow, battleFormCandidates, executeBattleFormSpell, formOfferRefusal, chooseForm, tierAt, castRankOf } from "../scripts/battle-form-spells.mjs";
import { battleFormRecord, npcFormRefusal, applyNpcBattleForm, evalFormulaAc, npcOwnBestStrikeDamage } from "../scripts/npc-battle-form.mjs";
import { currentForm, leaveForm, formRestrictsStrike, formDropsCandidate } from "../scripts/form-state.mjs";

const PACK = checkPf2eDataDir();
const TABLE = JSON.parse(readFileSync(new URL("../data/battle-form-spells.json", import.meta.url), "utf8")).entries;
const MOD = "pf2e-dungeon-crawl";
const packs = () => resolvePf2eDataDir().packsDir;
function walk(dir, name) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${f.name}`;
    if (f.isDirectory()) { const hit = walk(p, name); if (hit) return hit; } else if (f.name === name) return p;
  }
  return null;
}
const spellJson = (file) => JSON.parse(readFileSync(walk(`${packs()}/spells`, file), "utf8"));
const effectJsonByName = (file) => JSON.parse(readFileSync(`${packs()}/spell-effects/${file}`, "utf8"));

let SEQ = 0;
function spellItem(file, { heightened } = {}) {
  const json = spellJson(file);
  return { id: `sp${++SEQ}`, name: json.name, slug: json.name.toLowerCase().replace(/ /g, "-"), type: "spell", system: { ...structuredClone(json.system), location: { value: "e1", ...(heightened ? { heightenedLevel: heightened } : {}) } }, isCantrip: false };
}
const innateEntry = (spells) => ({ id: "e1", system: { prepared: { value: "innate" }, slots: {} }, spells: { contents: spells } });

/** A live-shaped NPC: derived speed null, source speed an object, movement.speeds, melee items behind system.actions, a Map of items, flags. */
function npcOf({ level = 1, ac = 18, melee = 9, entries = [], width = 1, speeds = { land: 25 }, unlinked = false } = {}) {
  const items = new Map();
  const flags = {};
  const meleeItem = { id: "m1", name: "Longsword", type: "melee", isRanged: false, system: { bonus: { value: melee }, damageRolls: { a: { damage: "1d8+4", damageType: "slashing" } }, traits: { value: [] } } };
  items.set("m1", meleeItem);
  const actor = {
    id: "hob", name: "Test Hobgoblin", type: "npc", uuid: "Actor.hob", isToken: unlinked, level, items, flags,
    system: {
      details: { level: { value: level } },
      attributes: { ac: { value: ac }, hp: { value: 20, max: 20, temp: 0 }, speed: null },
      movement: { speeds: Object.fromEntries([...Object.entries(speeds).map(([k, v]) => [k, { value: v, base: v }]), ["travel", { value: speeds.land ?? 0, base: speeds.land ?? 0 }]]) },
      traits: { size: { value: "med" } },
      actions: [{ type: "strike", ready: true, item: meleeItem }],
      abilities: { str: { mod: 3 } },
    },
    _source: { system: { attributes: { ac: { value: ac }, speed: { value: speeds.land ?? 0, otherSpeeds: [], details: "" } } } },
    itemTypes: { melee: [meleeItem], effect: [] },
    spellcasting: { contents: entries },
    rollOptions: { all: {} }, getRollOptions: () => [],
    getFlag: (m, k) => flags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { flags[m] = { ...(flags[m] ?? {}), [k]: v }; }),
    unsetFlag: vi.fn(),
    update: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const doc = { ...d, id: `ef${++SEQ}`, uuid: `Actor.hob.Item.ef${SEQ}` }; items.set(doc.id, doc); actor.itemTypes.effect.push(doc); return doc; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { items.delete(id); actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => e.id !== id); } }),
  };
  const tokenDoc = { id: "t1", x: 0, y: 0, width, height: width, parent: null, update: vi.fn(async function (d) { Object.assign(this, d); }) };
  actor.getActiveTokens = (_linked, asDocument) => (asDocument ? [tokenDoc] : [{ document: tokenDoc }]);
  return { actor, tokenDoc, meleeItem };
}
const sceneOf = (tokenDoc, others = []) => {
  const scene = { grid: { size: 100 }, width: 3000, height: 3000, walls: { contents: [] }, tokens: [tokenDoc, ...others.map((o, i) => ({ id: `o${i}`, x: o.gx * 100, y: o.gy * 100, width: 1, height: 1 }))] };
  tokenDoc.parent = scene;
  return scene;
};

function setup({ rank = 5, formName = "Elemental Form", file = "elemental-form.json", level = 1, melee = 9, others = [], width = 1 } = {}) {
  const spell = spellItem(file, { heightened: rank });
  const entry = innateEntry([spell]);
  const { actor, tokenDoc, meleeItem } = npcOf({ level, melee, entries: [entry], width });
  const scene = sceneOf(tokenDoc, others);
  const row = findBattleFormRow(spell);
  const combatant = { id: "c1", name: actor.name, actor, token: tokenDoc, combat: { scene } };
  return { spell, entry, actor, tokenDoc, meleeItem, scene, row, combatant };
}
const PACK_EFFECT = () => effectJsonByName("spell-effect-elemental-form.json");
function coreOf(actor) {
  const effectDoc = (json) => ({ name: json.name, uuid: `Compendium.pf2e.spell-effects.Item.${json._id}`, toObject: () => structuredClone(json) });
  return {
    castSpellEntry: vi.fn(async () => ({ cast: true })),
    fromUuid: vi.fn(async () => effectDoc(PACK_EFFECT())),
    user: () => ({ flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }),
    createTimedEffectFromRules: vi.fn(async (_c, item, _t, rules, seconds, opts) => {
      const [doc] = await actor.createEmbeddedDocuments("Item", [{ name: opts.name, type: "effect", system: { rules, duration: { value: seconds } }, flags: opts.flags }]);
      return doc;
    }),
  };
}
const candidateFor = (s) => {
  const pick = chooseForm(s.row, s.rank ?? 5);
  return { id: "castBattleForm:elemental-form", type: "castBattleForm", cost: 2, spellId: s.spell.id, entryId: s.entry.id, rowKey: s.row.key, effectUuid: pick.effect.uuid, formValue: pick.form.value, castRank: 5 };
};
const hasRule = (rules, key, pred = () => true) => rules.some((r) => r.key === key && pred(r));

beforeEach(() => setBattleFormSpells(structuredClone(TABLE)));

describe.skipIf(!PACK.ok)("battleFormRecord: the table row as plain rule elements for an NPC (#4013)", () => {
  it("the AC formula is the real table's: '<n> + @actor.level' with the NPC's level; anything else is unreadable", () => {
    expect(evalFormulaAc("19 + @actor.level", 3)).toBe(22);
    expect(evalFormulaAc("16 + @actor.level", 0)).toBe(16);
    expect(evalFormulaAc("2 * @actor.level", 3)).toBeNull();
    expect(evalFormulaAc(null, 3)).toBeNull();
  });
  it("an NPC casting Elemental Form at three ranks gets the form's size, Speeds, AC, temporary HP and Strikes (no BattleForm rule)", () => {
    for (const rank of [5, 6, 7]) {
      const s = setup({ rank });
      const pick = chooseForm(s.row, rank);
      const tier = tierAt(pick.form, rank);
      const out = battleFormRecord({ row: s.row, effectRow: pick.effect, form: pick.form, tier, castRank: rank, actor: s.actor });
      expect(out.refused, `rank ${rank}`).toBeUndefined();
      expect(hasRule(out.rules, "BattleForm")).toBe(false);
      expect(out.rules.find((r) => r.key === "CreatureSize")?.value).toBe(tier.size);
      expect(out.rules.find((r) => r.key === "TempHP")?.value).toBe(tier.tempHP);
      const ac = out.rules.find((r) => r.key === "FlatModifier" && r.selector === "ac");
      expect(ac.value, `rank ${rank}`).toBe(evalFormulaAc(tier.armorClass, 1) - 18); // formula minus the NPC's own base AC
      expect(ac.type).toBe("untyped");
      for (const [type, feet] of Object.entries(pick.form.speeds)) {
        expect(out.rules.some((r) => r.key === "BaseSpeed" && r.selector === type && r.value === feet), `${type} ${feet}`).toBe(true);
      }
      const strikes = out.rules.filter((r) => r.key === "Strike");
      expect(strikes.map((r) => r.slug).sort()).toEqual(tier.strikes.map((x) => x.name).sort());
      expect(out.record).toMatchObject({ replacesStrikes: "all", slug: expect.any(String), restricts: ["cast-spell", "activate-item"] });
    }
  });
  it("its own Speeds the form drops are forced to the form's (formSpeedRules), read from movement.speeds, not the null derived speed", () => {
    const s = setup({ rank: 5 });
    const pick = chooseForm(s.row, 5);
    const out = battleFormRecord({ row: s.row, effectRow: pick.effect, form: pick.form, tier: tierAt(pick.form, 5), castRank: 5, actor: s.actor });
    expect(s.actor.system.attributes.speed).toBeNull();
    const landRule = out.rules.find((r) => r.key === "BaseSpeed" && r.selector === "land");
    if (pick.form.speeds.land !== 25) expect(landRule).toBeTruthy();
    if ((pick.form.speeds.land ?? 0) < 25) expect(landRule.force).toBe(true);
  });
  it("the form's attack modifier is used, or the NPC's own best melee modifier when it is higher", () => {
    const s = setup({ rank: 5, melee: 9 });
    const pick = chooseForm(s.row, 5);
    const tier = tierAt(pick.form, 5);
    const form = battleFormRecord({ row: s.row, effectRow: pick.effect, form: pick.form, tier, castRank: 5, actor: s.actor });
    expect(form.rules.find((r) => r.key === "Strike").attackModifier).toBe(Math.max(...tier.strikes.map((x) => x.modifier), 0) >= 9 ? tier.strikes.find((x) => x.name === form.rules.find((r) => r.key === "Strike").slug).modifier : 9);
    const strong = setup({ rank: 5, melee: 40 });
    const out = battleFormRecord({ row: strong.row, effectRow: pick.effect, form: pick.form, tier, castRank: 5, actor: strong.actor });
    for (const r of out.rules.filter((x) => x.key === "Strike")) expect(r.attackModifier).toBe(40);
  });
  it("copies the effect's senses, resistances and weaknesses for the chosen form (read from the pack effect, not typed)", () => {
    const s = setup({ rank: 5 });
    const pick = chooseForm(s.row, 5);
    const effectRules = PACK_EFFECT().system.rules;
    const out = battleFormRecord({ row: s.row, effectRow: pick.effect, form: pick.form, tier: tierAt(pick.form, 5), castRank: 5, actor: s.actor, effectRules });
    const chosen = effectRules.find((r) => r.key === "BattleForm" && Array.isArray(r.predicate) && r.predicate.includes(pick.form.rollOption));
    const wantedResist = chosen.overrides.resistances ?? [];
    for (const res of wantedResist) expect(hasRule(out.rules, "Resistance", (r) => r.type === res.type), res.type).toBe(true);
    if (chosen.overrides.senses) expect(out.rules.filter((r) => r.key === "Sense").length).toBe(Object.keys(chosen.overrides.senses).length);
  });
  it("a form with usable false (no land speed), no tier at the cast rank, or an unreadable AC is refused with the reason", () => {
    const s = setup({ rank: 5 });
    const air = s.row.effects[0].forms.find((f) => f.usable === false);
    expect(air).toBeTruthy();
    const out = battleFormRecord({ row: s.row, effectRow: s.row.effects[0], form: air, tier: tierAt(air, 5), castRank: 5, actor: s.actor });
    expect(out.refused).toMatch(/no land speed/);
    const pick = chooseForm(s.row, 5);
    expect(battleFormRecord({ row: s.row, effectRow: pick.effect, form: pick.form, tier: null, castRank: 4, actor: s.actor }).refused).toMatch(/tier/);
    const noAc = structuredClone(pick.form);
    const badTier = { ...tierAt(noAc, 5), armorClass: "a mystery" };
    expect(battleFormRecord({ row: s.row, effectRow: pick.effect, form: noAc, tier: badTier, castRank: 5, actor: s.actor }).refused).toMatch(/AC/);
    const noLevel = setup({ rank: 5 });
    delete noLevel.actor.system.details.level;
    noLevel.actor.level = undefined;
    expect(battleFormRecord({ row: noLevel.row, effectRow: pick.effect, form: pick.form, tier: tierAt(pick.form, 5), castRank: 5, actor: noLevel.actor }).refused).toMatch(/level/);
  });
});

describe.skipIf(!PACK.ok)("applyNpcBattleForm and ending the form (#4013)", () => {
  it("creates the timed effect with the rules, records the form, hides the NPC's own Strikes and blocks spellcasting; Dismiss (leaveForm) gives everything back", async () => {
    const s = setup({ rank: 5 });
    const core = coreOf(s.actor);
    const cand = candidateFor(s);
    const r = await applyNpcBattleForm(null, s.combatant, { ...cand, spell: s.spell, entry: s.entry, row: s.row }, core);
    expect(r.performed).toBe(true);
    expect(core.createTimedEffectFromRules).toHaveBeenCalledTimes(1);
    const [, item, , rules, seconds] = core.createTimedEffectFromRules.mock.calls[0];
    expect(item.name).toBe("Elemental Form");
    expect(seconds).toBe(60);
    expect(hasRule(rules, "FlatModifier", (x) => x.selector === "ac")).toBe(true);
    const record = currentForm(s.actor);
    expect(record).toMatchObject({ source: "Elemental Form", replacesStrikes: "all", dismissCost: 1 });
    expect(record.effectUuid).toMatch(/^Actor\.hob\.Item\./);
    // the NPC's own Strike is hidden; spellcasting is blocked
    expect(formRestrictsStrike(s.actor, s.actor.system.actions[0])).toBe(true);
    expect(formDropsCandidate(s.actor, { type: "cast", spellId: s.spell.id }, (id) => (id === s.spell.id ? s.spell : null))).toBe(true);
    // Dismiss
    const left = await leaveForm(s.actor, { reason: "dismiss" });
    expect(left?.slug).toBe(record.slug);
    expect(currentForm(s.actor)).toBeNull();
    expect(formRestrictsStrike(s.actor, s.actor.system.actions[0])).toBe(false);
    expect(s.actor.itemTypes.effect).toEqual([]);
  });
  it("the form ends when its effect expires (the effect item is gone): the record reads as not in form", async () => {
    const s = setup({ rank: 5 });
    await applyNpcBattleForm(null, s.combatant, { ...candidateFor(s), spell: s.spell, entry: s.entry, row: s.row }, coreOf(s.actor));
    s.actor.items.delete(s.actor.itemTypes.effect[0].id);
    expect(currentForm(s.actor)).toBeNull();
  });
  it("a Large or Huge form grows the token, keeps the original footprint, gives it back, and is refused where it does not fit", async () => {
    const ok = setup({ rank: 7 });
    await applyNpcBattleForm(null, ok.combatant, { ...candidateFor({ ...ok, rank: 7 }), castRank: 7, spell: ok.spell, entry: ok.entry, row: ok.row }, coreOf(ok.actor));
    const tier = tierAt(chooseForm(ok.row, 7).form, 7);
    const squares = { tiny: 1, sm: 1, med: 1, lg: 2, huge: 3, grg: 4 }[tier.size];
    expect(ok.tokenDoc.width).toBe(squares);
    expect(currentForm(ok.actor).originalFootprint).toEqual({ gw: 1, gh: 1 });
    await leaveForm(ok.actor, { reason: "dismiss" });
    expect(ok.tokenDoc.width).toBe(1);
    const blocked = setup({ rank: 7, others: [{ gx: 1, gy: 1 }, { gx: 2, gy: 0 }] });
    const refused = await applyNpcBattleForm(null, blocked.combatant, { ...candidateFor({ ...blocked, rank: 7 }), castRank: 7, spell: blocked.spell, entry: blocked.entry, row: blocked.row }, coreOf(blocked.actor));
    if (squares > 1) expect(refused.performed).toBe(false);
  });
  it("an unlinked token's synthetic actor takes the same path (the flag is written with setFlag, cleared by leaveForm)", async () => {
    const s = setup({ rank: 5 });
    s.actor.isToken = true;
    await applyNpcBattleForm(null, s.combatant, { ...candidateFor(s), spell: s.spell, entry: s.entry, row: s.row }, coreOf(s.actor));
    expect(s.actor.setFlag).toHaveBeenCalledWith(MOD, "form", expect.objectContaining({ replacesStrikes: "all" }));
    expect(s.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("no combatant is assumed beyond the one given: a token-only actor (no combat, no combatant.combat) still applies", async () => {
    const s = setup({ rank: 5 });
    const tokenOnly = { id: "t1", name: s.actor.name, actor: s.actor, token: s.tokenDoc };
    const r = await applyNpcBattleForm(null, tokenOnly, { ...candidateFor(s), spell: s.spell, entry: s.entry, row: s.row }, coreOf(s.actor));
    expect(r.performed).toBe(true);
  });
});

describe.skipIf(!PACK.ok)("the NPC offer and the self cast through #3958's gates (#4013)", () => {
  const ctxFor = (s, over = {}) => ({ spellCandidates: [{ type: "strike" }], actionsRemaining: 3, tokenDoc: s.tokenDoc, scene: s.scene, ...over });
  it("an NPC with an innate Elemental Form is offered it when the form's best Strike beats its own; the policy is #3958's", () => {
    const s = setup({ rank: 5, melee: 9 });
    s.meleeItem.system.damageRolls = { a: { damage: "1d4", damageType: "slashing" } }; // a weak own Strike
    const out = battleFormCandidates(s.actor, ctxFor(s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "castBattleForm", castRank: 5, rowKey: s.row.key });
    expect(formOfferRefusal(s.actor, [], 3)).toBeNull();
    expect(formOfferRefusal(s.actor, [{ type: "cast" }], 3)).toBe("a ready spell candidate");
    expect(formOfferRefusal(s.actor, [], 1)).toBe("fewer than 2 actions");
    expect(battleFormCandidates(s.actor, ctxFor(s, { actionsRemaining: 1 }))).toEqual([]);
  });
  it("an NPC whose own best Strike is better is not offered the form; its own damage is read from the melee items' damageRolls", () => {
    const s = setup({ rank: 5 });
    s.meleeItem.system.damageRolls = { a: { damage: "4d12+10", damageType: "slashing" } }; // 36
    expect(npcOwnBestStrikeDamage(s.actor)).toBe(36);
    expect(battleFormCandidates(s.actor, ctxFor(s))).toEqual([]);
  });
  it("an NPC already in a form is refused; one with an unreadable AC or level is never offered", async () => {
    const s = setup({ rank: 5 });
    s.meleeItem.system.damageRolls = { a: { damage: "1d4", damageType: "slashing" } };
    await applyNpcBattleForm(null, s.combatant, { ...candidateFor(s), spell: s.spell, entry: s.entry, row: s.row }, coreOf(s.actor));
    expect(formOfferRefusal(s.actor, [], 3)).toBe("already in a battle form");
    const bad = setup({ rank: 5 });
    bad.meleeItem.system.damageRolls = { a: { damage: "1d4", damageType: "slashing" } };
    bad.actor.system.attributes.ac = {};
    bad.actor._source.system.attributes.ac = {};
    expect(battleFormCandidates(bad.actor, ctxFor(bad))).toEqual([]);
  });
  it("npcFormRefusal names why for each reason", () => {
    const s = setup({ rank: 5 });
    const pick = chooseForm(s.row, 5);
    expect(npcFormRefusal(s.actor, { row: s.row, effectRow: pick.effect, form: pick.form, tier: tierAt(pick.form, 5), castRank: 5 })).toBeNull();
    const pc = { ...s.actor, type: "character" };
    expect(npcFormRefusal(pc, { row: s.row, effectRow: pick.effect, form: pick.form, tier: tierAt(pick.form, 5), castRank: 5 })).toBe("not an NPC");
  });
  it("executeBattleFormSpell for an NPC casts once and applies the form; a character's path is unchanged", async () => {
    const s = setup({ rank: 5 });
    const core = coreOf(s.actor);
    const cand = candidateFor(s);
    const r = await executeBattleFormSpell({ scene: s.scene }, s.combatant, cand, core);
    expect(r.performed).toBe(true);
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
    expect(currentForm(s.actor)).toMatchObject({ source: "Elemental Form" });
    const again = await executeBattleFormSpell({ scene: s.scene }, s.combatant, cand, core);
    expect(again).toEqual({ performed: false });
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
  });
});
