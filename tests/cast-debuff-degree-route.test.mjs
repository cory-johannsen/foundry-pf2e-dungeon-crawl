import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { castDebuffViaDegreeRow } from "../scripts/cast-debuff-degree-route.mjs";
import { setSpellDegreeTable, getSpellDegreeTable, castSpellDegreeRow } from "../scripts/spell-degree-cast.mjs";
import { ENDED_BY_CORE, SPELL_DEGREE_CORE } from "../scripts/dungeon-combat.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";
import { runTurnEnd } from "../scripts/ongoing-schedule.mjs"; // #3924
import { EXPECTED, packSpellsByName } from "./helpers/debuff-spell-row-expectations.mjs"; // #3924

// #3900: an NPC caster's castDebuff of a spell with a reviewed spell-degree row (Paralyze, Enfeeble) casts through the row, not through the legacy
// parseConditionsByOutcome path (which read only @UUID{Label} tags: Paralyze's failure and critical failure parsed to nothing).
// Live shapes (pf2e 8.7.2 pack; NOT verified against a live Skirmancer Mage token, the probe was not run): an unlinked NPC token's actor holds
// `spellcasting.contents` (Collection .contents array) of entries with `statistic.dc.value` (the entry's stored spelldc.dc, 20 for the Skirmancer Mage's
// Arcane Prepared Spells) and `spells.contents` of spell items whose `system` is the pack item's source system (text, traits); a target is a combatant whose
// actor has `saves` statistics and whose `token` is a TokenDocument (castOptions.target.document).
const MODULE_ID = "pf2e-dungeon-crawl";
const PACK = checkPf2eDataDir().ok;
const ROWS = () => JSON.parse(readFileSync(new URL("../data/spell-degree-rows.json", import.meta.url), "utf8")).entries;
const packJson = (rel) => JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/${rel}`, "utf8"));
const MAGE = () => packJson("hellbreakers-bestiary/skirmancer-mage.json");
const mageSpell = (name) => MAGE().items.find((i) => i.type === "spell" && i.name === name);
const ROUND = 3;
const TURN = 2;
const NOW = 1000;

function target(id, { saves = ["will", "fortitude", "reflex"], type = "character" } = {}) {
  const items = [];
  const actor = {
    id: `a-${id}`, name: id, type, uuid: `Actor.a-${id}`, itemTypes: { condition: items, effect: [] },
    getCondition: (slug) => items.find((i) => i.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value } = {}) => {
      const made = { id: `${id}-${slug}`, type: "condition", slug, value: value ?? null, system: { slug, value: { value: value ?? null } } };
      items.push(made);
      return made;
    }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => { const made = { id: `${id}-fx${i}`, ...d }; if (d.type === "effect") actor.itemTypes.effect.push(made); return made; })),
    saves: Object.fromEntries(saves.map((s) => [s, { slug: s }])),
  };
  return { id, name: id, actor, token: { id: `tok-${id}`, x: 0, y: 0, width: 1, height: 1 }, isDefeated: false, getFlag: () => undefined };
}

/** An unlinked Skirmancer Mage combatant holding `spellDoc` (a pack item) in its prepared entry, a goblin-ish target `t1`, a combat with a flag store. */
function board({ spellDoc = mageSpell("Paralyze"), outcome = "failure", dc = 20, goblin = false } = {}) {
  const flags = {};
  const t = goblin ? target("t1", { type: "npc" }) : target("t1");
  const spell = { id: spellDoc._id, name: spellDoc.name, rank: 2, system: spellDoc.system };
  const entry = { id: "29shlbNACAjnJLD9", tradition: "arcane", statistic: { dc: { value: dc }, check: { mod: 12 } }, spells: { contents: [spell] } };
  const mage = { id: "mage", name: "Skirmancer Mage", actor: { id: "a-mage", name: "Skirmancer Mage", type: "npc", uuid: "Actor.a-mage", img: "mage.webp", spellcasting: { contents: [entry] } }, token: { id: "tok-mage", x: 0, y: 0, width: 1, height: 1 }, isDefeated: false, getFlag: () => undefined };
  const list = [mage, t];
  const combat = { id: "cb", round: ROUND, turn: TURN, scene: { id: "sc", grid: { size: 100, distance: 5 } }, combatants: list, turns: list, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  mage.combat = combat;
  const core = {
    castSpellEntry: vi.fn(async () => {}),
    rollSaveWithReactions: vi.fn(async () => outcome),
    applyDegree: ENDED_BY_CORE.applyDegree,
    getImmunityUntil: getNpcAbilityImmunityUntil,
    markHeld: vi.fn(async () => {}), // #3988: Ranage's Circle's hold writes the Escape marker; the whole-board whisper count is about notes, not the marker
    heldMarker: () => null,
  };
  const post = vi.fn();
  const whisper = vi.fn();
  return { mage, t, combat, core, entry, spell, flags, post, whisper, route: (o = {}) => castDebuffViaDegreeRow(core, mage, t, spell.id, entry.id, { save: "will", post, whisper, ...o }) };
}

const held = (c) => c.actor.itemTypes.condition.map((i) => [i.slug, i.value]);
const expiryOf = (b) => (b.flags.npcAbilityExpiry ?? []).map((e) => [e.conditionSlug, e.expiry?.untilRoundTurn ?? null, e.expiresAtWorldTime]);
const records = (t) => t.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).filter((d) => d.type === "effect");

let savedGame;
let savedTable;
beforeEach(() => {
  savedGame = globalThis.game;
  savedTable = getSpellDegreeTable();
  globalThis.game = { time: { worldTime: NOW }, user: { isGM: true } };
  setSpellDegreeTable(ROWS());
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { globalThis.game = savedGame; setSpellDegreeTable(savedTable.length ? savedTable : null); vi.restoreAllMocks(); });

describe.skipIf(!PACK)("Paralyze cast by a Skirmancer Mage applies the pack's text at each degree (#3900)", () => {
  it("the fixture is the live-shaped real pack item: Will save, one creature, the reviewed row's text hash", () => {
    const s = mageSpell("Paralyze");
    expect(s.system.defense.save.statistic).toBe("will");
    expect(s.system.target.value).toBe("1 creature");
    expect(ROWS().find((r) => r.name === "Paralyze").descriptionHash).toBe("122264cbf13397");
  });
  it("critical success: unaffected", async () => {
    const b = board({ outcome: "criticalSuccess" });
    expect(await b.route()).toEqual({ handled: true, outcome: "criticalSuccess" });
    expect(held(b.t)).toEqual([]);
    expect(records(b.t)).toEqual([]);
  });
  it("success: Stunned 1", async () => {
    const b = board({ outcome: "success" });
    expect(await b.route()).toEqual({ handled: true, outcome: "success" });
    expect(held(b.t)).toEqual([["stunned", 1]]);
    expect(records(b.t)).toEqual([]);
  });
  it("failure: Paralyzed for 1 round (6 s expiry), no turn-end record", async () => {
    const b = board({ outcome: "failure" });
    expect(await b.route()).toEqual({ handled: true, outcome: "failure" });
    expect(held(b.t)).toEqual([["paralyzed", null]]);
    expect(expiryOf(b)).toEqual([["paralyzed", { round: ROUND + 1, turn: TURN }, NOW + 6]]);
    expect(records(b.t)).toEqual([]);
  });
  it("critical failure: Paralyzed for 4 rounds, the carrier effect and the turn-end record with the Mage's spell DC 20", async () => {
    const b = board({ outcome: "criticalFailure" });
    expect(await b.route()).toEqual({ handled: true, outcome: "criticalFailure" });
    expect(held(b.t)).toEqual([["paralyzed", null]]);
    expect(expiryOf(b)).toEqual([["paralyzed", { round: ROUND + 4, turn: TURN }, NOW + 24]]);
    const made = records(b.t);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ type: "effect", name: "Paralyze (turn-end save)" });
    expect(made[0].flags[MODULE_ID].ongoing).toMatchObject({
      key: "spell-degree|paralyze", sourceAbility: "Paralyze", sourceCombatantId: "mage", sourceActorId: "a-mage",
      save: { stat: "will", dc: 20 }, grants: [{ slug: "paralyzed", value: null }], expiresAt: NOW + 24, outcome: "criticalFailure", turnEndSave: true, turnEndReduceSeconds: 6, grantedItemIds: ["t1-paralyzed"],
    });
    expect(b.whisper).not.toHaveBeenCalled();
  });
  it("one cast and one save: the save is the target's Will against the entry's DC 20, and the cast carries the target token", async () => {
    const b = board({ outcome: "failure" });
    await b.route();
    expect(b.core.rollSaveWithReactions).toHaveBeenCalledTimes(1);
    expect(b.core.rollSaveWithReactions.mock.calls[0].slice(1, 5)).toEqual([b.mage, b.t, "will", 20]);
    expect(b.core.castSpellEntry).toHaveBeenCalledTimes(1);
    expect(b.core.castSpellEntry).toHaveBeenCalledWith(b.mage, b.entry, b.spell, { createMessage: true, target: { document: b.t.token } });
  });
  it("nothing in the NPC's own output names a hazard", async () => {
    const b = board({ outcome: "failure" });
    await b.route();
    const text = [...b.post.mock.calls, ...b.whisper.mock.calls].map((c) => c[0]).join(" ");
    expect(text).not.toMatch(/hazard/i);
    expect(text).toMatch(/Paralyze/);
  });
});

describe.skipIf(!PACK)("Enfeeble cast by an NPC now takes the reviewed durations (#3900)", () => {
  const enfeeble = () => packJson("spells/spells/rank-1/enfeeble.json");
  const fx = (outcome) => board({ spellDoc: enfeeble(), outcome });
  it("success: Enfeebled 1 until the start of the caster's next turn; failure: Enfeebled 2 for 1 minute; critical failure: Enfeebled 3 for 1 minute", async () => {
    const s = fx("success");
    expect((await s.route({ save: "fortitude" })).handled).toBe(true);
    expect(held(s.t)).toEqual([["enfeebled", 1]]);
    expect(expiryOf(s)).toEqual([["enfeebled", { round: ROUND + 1, turn: TURN }, null]]);
    const f = fx("failure");
    await f.route({ save: "fortitude" });
    expect(held(f.t)).toEqual([["enfeebled", 2]]);
    expect(expiryOf(f)).toEqual([["enfeebled", { round: ROUND + 10, turn: TURN }, NOW + 60]]);
    const c = fx("criticalFailure");
    await c.route({ save: "fortitude" });
    expect(held(c.t)).toEqual([["enfeebled", 3]]);
    expect(expiryOf(c)).toEqual([["enfeebled", { round: ROUND + 10, turn: TURN }, NOW + 60]]);
  });
});

// #3924: the 18 reviewed debuff-spell rows, cast by an unlinked NPC caster (a real pack spell item in its prepared entry) at a goblin: every degree applies
// the modelled conditions with their durations, the Speed penalty as a timed effect, the turn-end record for Confusion and Dominate, and a rider is only
// whispered, once per target; nothing is applied by a note.
describe.skipIf(!PACK)("the 18 reviewed debuff-spell rows applied by an NPC caster (#3924)", () => {
  const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
  const cast = (name, outcome) => board({ spellDoc: packSpellsByName().get(name), outcome, goblin: true });
  const penaltyEffects = (t) => records(t).filter((d) => d.flags?.[MODULE_ID]?.npcAbilityPenalty);
  for (const [name, exp] of Object.entries(EXPECTED)) {
    for (const degree of DEGREES) {
      const x = exp.d[degree];
      it(`${name}, ${degree}: ${x.c.map(([s, v, d]) => `${s}${v ?? ""}/${d ?? "-"}`).join("+") || "no condition"}${x.p.length ? " + Speed -10" : ""}${x.note ? " + note" : ""}`, async () => {
        const b = cast(name, degree);
        expect(await b.route({ save: exp.save })).toEqual({ handled: true, outcome: degree });
        // the conditions the target holds, in order, with their value
        expect(held(b.t)).toEqual(x.c.map(([slug, value]) => [slug, value]));
        // each timed condition has an expiry on the clock and in rounds; an open-ended one has none
        expect(expiryOf(b)).toEqual(x.c.filter(([, , sec]) => sec != null).map(([slug, , sec]) => [slug, { round: ROUND + Math.ceil(sec / 6), turn: TURN }, NOW + sec]));
        // the Speed penalty: one timed effect, a status -10 FlatModifier on all-speeds, with the row's duration
        const pen = penaltyEffects(b.t);
        expect(pen).toHaveLength(x.p.length);
        x.p.forEach(([value, selector, sec], i) => {
          expect(pen[i].system.rules).toEqual([{ key: "FlatModifier", selector, type: "status", value }]);
          expect(pen[i].system.duration).toMatchObject(sec === 6 ? { value: 1, unit: "rounds" } : { value: 1, unit: "minutes" }); // 6 s = 1 round, 60 s = 1 minute
        });
        // the turn-end record (Confusion failure, Dominate failure) and nothing else written
        const rec = records(b.t).filter((d) => d.flags?.[MODULE_ID]?.ongoing);
        expect(rec).toHaveLength(x.save ? 1 : 0);
        if (x.save) {
          const longest = Math.max(...x.c.filter(([, , sec]) => sec != null).map(([, , sec]) => sec));
          expect(rec[0].flags[MODULE_ID].ongoing).toMatchObject({ key: `spell-degree|${name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-")}`, save: { stat: x.save[0], dc: 20 }, expiresAt: NOW + longest, turnEndReduceSeconds: x.save[1] * 6, turnEndSave: true });
        }
        // a rider is whispered once for the one target, with {dc} filled in, and applies nothing
        if (x.note) {
          expect(b.whisper).toHaveBeenCalledTimes(1);
          const text = b.whisper.mock.calls[0][0];
          expect(text).toContain("t1: ");
          expect(text).not.toContain("{dc}");
          expect(text.replace(/&#39;/g, "'")).toMatch(new RegExp(x.note.source.replaceAll("\\{dc\\}", "20"), x.note.flags));
        } else {
          expect(b.whisper).not.toHaveBeenCalled();
        }
        // one cast, one save, with the entry's DC and the real caster
        expect(b.core.castSpellEntry).toHaveBeenCalledTimes(1);
        expect(b.core.rollSaveWithReactions.mock.calls[0].slice(1, 5)).toEqual([b.mage, b.t, exp.save, 20]);
      });
    }
  }
  it("Magical Fetters' failure holds Clumsy 3 and an all-speeds -10 status effect for 60 s (the pack's 1 minute), its critical failure adds Slowed 1", async () => {
    const f = cast("Magical Fetters", "failure");
    await f.route({ save: "reflex" });
    expect(held(f.t)).toEqual([["clumsy", 3]]);
    expect(penaltyEffects(f.t)[0].system.rules[0]).toMatchObject({ selector: "all-speeds", type: "status", value: -10 });
    const c = cast("Magical Fetters", "criticalFailure");
    await c.route({ save: "reflex" });
    expect(held(c.t)).toEqual([["clumsy", 3], ["slowed", 1]]);
  });
  it("a row's own save must be the candidate's: Magical Fetters is Reflex, a Will candidate is not routed", async () => {
    const b = cast("Magical Fetters", "failure");
    expect(await b.route({ save: "will" })).toEqual({ handled: false });
    expect(b.core.castSpellEntry).not.toHaveBeenCalled();
  });
  it("Mind Games' critical success applies nothing to the target: today's parse stunned the target, the row does not, and the note says the caster is Stunned", async () => {
    const b = cast("Mind Games", "criticalSuccess");
    await b.route({ save: "will" });
    expect(held(b.t)).toEqual([]);
    expect(b.t.actor.increaseCondition).not.toHaveBeenCalled();
    expect(b.whisper.mock.calls[0][0]).toMatch(/caster\) are Stunned 1/);
  });
  it("the whisper for a noted degree is one message per cast, and a second target would get its own line in it (one target here: one line)", async () => {
    const b = cast("Ranage's Circle", "criticalFailure");
    await b.route({ save: "fortitude" });
    expect(b.whisper).toHaveBeenCalledTimes(1);
    expect(b.whisper.mock.calls[0][0].match(/t1: /g)).toHaveLength(1);
    expect(held(b.t)).toEqual([["clumsy", 2], ["restrained", null]]);
  });
  it("every row falls back to the parse path when its pack text changed: nothing is cast, rolled or written", async () => {
    for (const name of Object.keys(EXPECTED)) {
      const doc = packSpellsByName().get(name);
      const b = board({ spellDoc: { ...doc, system: { ...doc.system, description: { value: `${doc.system.description.value}<p>edited</p>` } } }, goblin: true });
      expect(await b.route({ save: EXPECTED[name].save }), name).toEqual({ handled: false });
      expect(b.core.castSpellEntry).not.toHaveBeenCalled();
      expect(b.core.rollSaveWithReactions).not.toHaveBeenCalled();
      expect(b.t.actor.increaseCondition).not.toHaveBeenCalled();
      expect(b.whisper).not.toHaveBeenCalled();
    }
  });
  it("a never-offered spell has no row, so a cast that did reach the route stays on the legacy path (Wilding Word, Mask of Terror)", async () => {
    for (const name of ["Wilding Word", "Mask of Terror", "Temporal Distortion"]) {
      const b = board({ spellDoc: packSpellsByName().get(name), goblin: true });
      expect(await b.route({ save: "will" }), name).toEqual({ handled: false });
    }
  });
  it("Paralyze and Enfeeble still route to their #3900 rows with the same content (unchanged by the 18 new rows)", async () => {
    const p = board({ outcome: "failure", goblin: true });
    expect((await p.route()).handled).toBe(true);
    expect(held(p.t)).toEqual([["paralyzed", null]]);
    const e = board({ spellDoc: packJson("spells/spells/rank-1/enfeeble.json"), outcome: "failure", goblin: true });
    await e.route({ save: "fortitude" });
    expect(held(e.t)).toEqual([["enfeebled", 2]]);
  });
});

// #3924: "save ends" (Confusion's failure, Dominate's failure): the cast writes the turn-end record (#3799), and at the end of the target's turn a success
// ends the effect (the row's reduceRounds is the whole duration) and a critical success ends it too; a failure leaves it.
describe.skipIf(!PACK)("a save-ends row ends on any success (#3924)", () => {
  const MOD = MODULE_ID;
  async function afterCast(name, save) {
    const b = board({ spellDoc: packSpellsByName().get(name), outcome: "failure", goblin: true });
    await b.route({ save });
    const made = records(b.t).find((d) => d.flags?.[MOD]?.ongoing);
    const cond = b.t.actor.itemTypes.condition[0];
    const items = new Map([[cond.id, cond]]);
    const effect = { id: "fx1", type: "effect", name: made.name, system: made.system, flags: { [MOD]: { agentSelfEffect: true, ongoing: structuredClone(made.flags[MOD].ongoing) } } };
    effect.getFlag = (m, k) => effect.flags[m]?.[k];
    effect.setFlag = vi.fn(async (m, k, v) => { effect.flags[m] = { ...effect.flags[m], [k]: structuredClone(v) }; });
    items.set("fx1", effect);
    effect.flags[MOD].ongoing.grantedItemIds = [cond.id];
    const actor = {
      id: "a1", name: "t1", type: "npc", uuid: "Scene.s1.Token.tk1.Actor.a1", isToken: true,
      items: { get: (id) => items.get(id) },
      get itemTypes() { return { effect: [...items.values()].filter((i) => i.type === "effect"), condition: [...items.values()].filter((i) => i.type === "condition") }; },
      getCondition: (slug) => [...items.values()].find((i) => i.type === "condition" && i.slug === slug) ?? null,
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) items.delete(id); return ids; }),
    };
    const t = { id: "t1", name: "t1", actor, token: { id: "tk1" }, getFlag: () => undefined };
    const store = { npcAbilityExpiry: structuredClone(b.flags.npcAbilityExpiry).map((e) => ({ ...e, targetId: "t1" })) };
    const combat = { id: "cb", round: 3, turn: 2, combatants: [t], getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = structuredClone(v); }) };
    return { items, effect, store, combat, record: () => effect.flags[MOD].ongoing };
  }
  const deps = (outcome) => ({ isAgentControlled: () => true, rollSave: vi.fn(async () => outcome), post: vi.fn(), whisper: vi.fn(), setImmunity: vi.fn(), worldTime: () => globalThis.game.time.worldTime });
  const endsOn = (outcome) => async () => {
    const w = await afterCast("Confusion", "will");
    expect(w.items.has(w.effect.id)).toBe(true);
    expect(w.record()).toMatchObject({ turnEndReduceSeconds: 60, expiresAt: NOW + 60 });
    await runTurnEnd(w.combat, "t1", deps(outcome));
    expect(w.items.has("fx1"), "the carrier effect is gone").toBe(false);
    expect(w.items.has("t1-confused"), "Confused is gone").toBe(false);
    expect(w.store.npcAbilityExpiry).toEqual([]);
  };
  it("Confusion: a success at the end of its turn ends the confusion", endsOn("success"));
  it("Confusion: a critical success at the end of its turn ends the confusion", endsOn("criticalSuccess"));
  it("Confusion: a failure or a critical failure leaves it", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const w = await afterCast("Confusion", "will");
      await runTurnEnd(w.combat, "t1", deps(outcome));
      expect(w.items.has("t1-confused"), outcome).toBe(true);
      expect(w.items.has("fx1"), outcome).toBe(true);
    }
  });
  it("Dominate: a success ends the control (reduceRounds is the whole 24 hours) and a critical success ends it", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const w = await afterCast("Dominate", "will");
      expect(w.record()).toMatchObject({ turnEndReduceSeconds: 86400, expiresAt: NOW + 86400 });
      await runTurnEnd(w.combat, "t1", deps(outcome));
      expect(w.items.has("t1-controlled"), outcome).toBe(false);
      expect(w.items.has("fx1"), outcome).toBe(false);
    }
  });
});

describe.skipIf(!PACK)("everything else stays on the unchanged legacy path (#3900)", () => {
  const untouched = (b) => {
    expect(b.core.castSpellEntry).not.toHaveBeenCalled();
    expect(b.core.rollSaveWithReactions).not.toHaveBeenCalled();
    expect(b.t.actor.increaseCondition).not.toHaveBeenCalled();
    expect(b.t.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(b.flags.npcAbilityExpiry).toBeUndefined();
    expect(b.post).not.toHaveBeenCalled();
    expect(b.whisper).not.toHaveBeenCalled();
  };
  it("a spell with no row (Befuddle)", async () => {
    const b = board({ spellDoc: packJson("spells/spells/rank-1/befuddle.json") });
    expect(await b.route()).toEqual({ handled: false });
    untouched(b);
  });
  it("a row that is not a single-target row (Sleep is a burst)", async () => {
    const b = board({ spellDoc: packJson("spells/spells/rank-1/sleep.json") });
    expect(ROWS().find((r) => r.name === "Sleep").area.kind).toBe("burst");
    expect(await b.route()).toEqual({ handled: false });
    untouched(b);
  });
  it("a candidate save that differs from the row's", async () => {
    const b = board();
    expect(await b.route({ save: "fortitude" })).toEqual({ handled: false });
    untouched(b);
  });
  it("a spell whose text changed since review (name matches, hash does not)", async () => {
    const doc = mageSpell("Paralyze");
    const b = board({ spellDoc: { ...doc, system: { ...doc.system, description: { value: `${doc.system.description.value}<p>edited</p>` } } } });
    expect(await b.route()).toEqual({ handled: false });
    untouched(b);
  });
  it("the table not loaded yet", async () => {
    setSpellDegreeTable(null);
    expect(getSpellDegreeTable()).toEqual([]);
    const b = board();
    expect(await b.route()).toEqual({ handled: false });
    untouched(b);
  });
  it("a target with no such save, or an entry/spell that is not on the caster", async () => {
    const b = board();
    b.t.actor.saves = {};
    expect(await b.route()).toEqual({ handled: false });
    const c = board();
    expect(await castDebuffViaDegreeRow(c.core, c.mage, c.t, "nope", c.entry.id, { save: "will" })).toEqual({ handled: false });
    expect(await castDebuffViaDegreeRow(c.core, c.mage, c.t, c.spell.id, "nope", { save: "will" })).toEqual({ handled: false });
    untouched(c);
  });
});

describe("castSpellDegreeRow's cast options (#3900)", () => {
  const row = () => ROWS().find((r) => r.name === "Paralyze");
  const rig = () => {
    const entry = { id: "e", statistic: { dc: { value: 24 } }, spells: { contents: [{ id: "s", name: "Paralyze", system: { traits: { value: [] } } }] } };
    const caster = { id: "h", name: "H", actor: { spellcasting: { contents: [entry] } }, combat: { id: "c" } };
    const core = { castSpellEntry: vi.fn(async () => {}), rollSaveWithReactions: vi.fn(async () => "criticalSuccess"), applyDegree: vi.fn(async () => "none"), getImmunityUntil: () => 0 };
    return { entry, caster, core, t: target("t1") };
  };
  it("a hazard cast (no castOptions) still casts with { createMessage: true } and nothing else", async () => {
    const r = rig();
    await castSpellDegreeRow(r.core, r.caster, [r.t], { entryId: "e", spellId: "s" }, row(), {});
    expect(r.core.castSpellEntry.mock.calls[0][3]).toEqual({ createMessage: true });
  });
  it("castOptions are merged into the cast", async () => {
    const r = rig();
    await castSpellDegreeRow(r.core, r.caster, [r.t], { entryId: "e", spellId: "s" }, row(), { castOptions: { target: { document: r.t.token } } });
    expect(r.core.castSpellEntry.mock.calls[0][3]).toEqual({ createMessage: true, target: { document: r.t.token } });
  });
});

describe("the wiring in dungeon-combat.mjs (#3900)", () => {
  const src = readCombatSource();
  const lines = src.split("\n");
  it("one import and one early return, right after the entry/spell null check and before any save or dialog toggle", () => {
    expect(lines.filter((l) => /castDebuffViaDegreeRow/.test(l))).toEqual([
      'import { castDebuffViaDegreeRow } from "./cast-debuff-degree-route.mjs"; // #3900',
      "  const routed = await castDebuffViaDegreeRow(SPELL_DEGREE_CORE, combatant, target, spellId, entryId, { save }); // #3900: a spell with a reviewed row casts through it",
    ]);
    expect(lines.filter((l) => l === "  if (routed.handled) return routed.outcome;")).toHaveLength(1);
    const start = src.indexOf("async function castDebuffSpellAndApplyCondition(");
    const body = src.slice(start, src.indexOf("\n}\n", start));
    const iNull = body.indexOf("if (!entry || !spell) return null;");
    const iRoute = body.indexOf("const routed = await castDebuffViaDegreeRow(");
    const iReturn = body.indexOf("if (routed.handled) return routed.outcome;");
    const iToggle = body.indexOf("game.user.update");
    const iSave = body.indexOf("rollSaveWithReactions(");
    expect(iNull).toBeGreaterThan(-1);
    expect(iRoute).toBeGreaterThan(iNull);
    expect(iReturn).toBeGreaterThan(iRoute);
    expect(iToggle).toBeGreaterThan(iReturn);
    expect(iSave).toBeGreaterThan(iReturn);
  });
  it("SPELL_DEGREE_CORE keeps its members (#3988: markHeld and heldMarker join the four)", () => {
    expect(Object.keys(SPELL_DEGREE_CORE).sort()).toEqual(["applyDegree", "castSpellEntry", "getImmunityUntil", "heldMarker", "markHeld", "rollSaveWithReactions"]);
  });
});
