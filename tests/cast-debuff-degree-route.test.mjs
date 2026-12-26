import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { castDebuffViaDegreeRow } from "../scripts/cast-debuff-degree-route.mjs";
import { setSpellDegreeTable, getSpellDegreeTable, castSpellDegreeRow } from "../scripts/spell-degree-cast.mjs";
import { ENDED_BY_CORE, SPELL_DEGREE_CORE } from "../scripts/dungeon-combat.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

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

function target(id, { saves = ["will", "fortitude", "reflex"] } = {}) {
  const items = [];
  const actor = {
    id: `a-${id}`, name: id, type: "character", uuid: `Actor.a-${id}`, itemTypes: { condition: items, effect: [] },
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
function board({ spellDoc = mageSpell("Paralyze"), outcome = "failure", dc = 20 } = {}) {
  const flags = {};
  const t = target("t1");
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
  const src = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");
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
  it("SPELL_DEGREE_CORE keeps its four members", () => {
    expect(Object.keys(SPELL_DEGREE_CORE).sort()).toEqual(["applyDegree", "castSpellEntry", "getImmunityUntil", "rollSaveWithReactions"]);
  });
});
