import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { castSpellDegreeRow, writeTurnEndRecord } from "../scripts/spell-degree-cast.mjs";
import { runTurnEnd } from "../scripts/ongoing-schedule.mjs";
import { ENDED_BY_CORE } from "../scripts/dungeon-combat.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { isModuleRolling } from "../scripts/module-roll-marker.mjs";

// #3685: castSpellDegreeRow casts a reviewed spell through the proxy caster's entry and applies each target's own degree row through the REAL
// applyNpcAbilityDegree (ENDED_BY_CORE.applyDegree) and the real immunity reader. Live shapes: a condition on an actor is an ITEM (`slug`, a numeric
// `value`; the pack's own shape nests them in `system`), combat.turns is the turn order, the expiry list is the combat flag `npcAbilityExpiry`,
// saves are statistics on `actor.saves`. The rows are the shipped table's.
const TABLE = () => JSON.parse(readFileSync(new URL("../data/spell-degree-rows.json", import.meta.url), "utf8")).entries;
const ROW = (name) => TABLE().find((e) => e.name === name);
const MODULE_ID = "pf2e-dungeon-crawl";
const ROUND = 3;
const TURN = 2;
const NOW = 1000;
const quiet = () => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); };

function creature(id, { conditions = [], saves = ["will", "fortitude", "reflex"], increaseThrows = false } = {}) {
  const items = conditions.map((c, i) => ({ id: `${id}-c${i}`, type: "condition", slug: c.slug, value: c.value ?? null, system: { slug: c.slug, value: { value: c.value ?? null } } }));
  const actor = {
    id: `a-${id}`, name: id, type: "npc", uuid: `Actor.a-${id}`, itemTypes: { condition: items, effect: [] },
    getCondition: (slug) => items.find((i) => i.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value } = {}) => {
      if (increaseThrows) throw new Error("immune");
      const had = items.find((i) => i.slug === slug);
      if (had) { had.value = (had.value ?? 0) + (value ?? 1); return had; }
      const made = { id: `${id}-${slug}`, type: "condition", slug, value: value ?? null, system: { slug, value: { value: value ?? null } } };
      items.push(made);
      return made;
    }),
    // live: pf2e puts a created effect on the actor (itemTypes.effect), which the module's linked-effect funnel checks
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => { const made = { id: `${id}-fx${i}`, ...d }; if (d.type === "effect") actor.itemTypes.effect.push(made); return made; })),
    saves: Object.fromEntries(saves.map((s) => [s, { slug: s }])),
  };
  return { id, name: id, actor, token: { id: `tok-${id}`, x: 0, y: 0, width: 1, height: 1 }, isDefeated: false, getFlag: () => undefined };
}

function board(creatures, { outcomes = {}, rolls = null } = {}) {
  const flags = {};
  const hazard = { id: "hz", name: "Wheel Of Misery", actor: { id: "a-hz", name: "Wheel Of Misery", type: "hazard", uuid: "Actor.a-hz", img: "wheel.webp" }, token: { id: "tok-hz" }, isDefeated: false, getFlag: () => undefined };
  const list = [hazard, ...creatures];
  const combat = { id: "cb", round: ROUND, turn: TURN, scene: { id: "sc", grid: { size: 100, distance: 5 } }, combatants: list, turns: list, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  hazard.combat = combat;
  const entry = { id: "entry1", tradition: "arcane", statistic: { dc: { value: 24 }, check: { mod: 14 } }, spells: { contents: [] } };
  const spellItem = { id: "spell1", name: "Spell", rank: 3, system: { traits: { value: ["incapacitation"] } } };
  entry.spells.contents.push(spellItem);
  const proxyActor = { name: "Wheel Of Misery", spellcasting: { contents: [entry] } };
  const caster = new Proxy(hazard, { get: (t, k) => (k === "actor" ? proxyActor : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  const core = {
    castSpellEntry: vi.fn(async () => {}),
    rollSaveWithReactions: vi.fn(async (_combat, _caster, target) => (rolls ? rolls(target) : outcomes[target.id] ?? "failure")),
    applyDegree: ENDED_BY_CORE.applyDegree,
    getImmunityUntil: getNpcAbilityImmunityUntil,
  };
  const out = { post: vi.fn(), whisper: vi.fn(), hazard, combat, caster, core, flags, entry, spellItem, handle: { entryId: "entry1", spellId: "spell1" } };
  out.cast = (name, targets, opts = {}) => {
    spellItem.name = name;
    return castSpellDegreeRow(core, caster, targets, out.handle, ROW(name), { hazard, post: out.post, whisper: out.whisper, ...opts });
  };
  return out;
}

let savedGame;
beforeEach(() => {
  savedGame = globalThis.game;
  globalThis.game = { time: { worldTime: NOW }, user: { isGM: true } };
  quiet();
});
afterEach(() => { globalThis.game = savedGame; vi.restoreAllMocks(); });

const expiryOf = (b) => b.flags.npcAbilityExpiry ?? [];
const held = (c) => c.actor.itemTypes.condition.map((i) => [i.slug, i.value]);

// pf2e 8.7.2, each spell at the rank the Wheel casts it (3). Durations: a round is 6 s, a minute 60 s; round numbers count from the hazard's own turn.
const CASES = [
  // [spell, degree, conditions held after, expiry entries (conditionSlug, untilRoundTurn|null, expiresAtWorldTime|null), penalty effect rules]
  ["Sleep", "criticalSuccess", [], [], null],
  ["Sleep", "success", [], [], [{ key: "FlatModifier", selector: "perception", type: "status", value: -1 }]],
  ["Sleep", "failure", [["unconscious", null]], [["unconscious", { round: ROUND + 10, turn: TURN }, NOW + 60]], null],
  ["Sleep", "criticalFailure", [["unconscious", null]], [["unconscious", { round: ROUND + 600, turn: TURN }, NOW + 3600]], null],
  ["Paralyze", "criticalSuccess", [], [], null],
  ["Paralyze", "success", [["stunned", 1]], [], null],
  ["Paralyze", "failure", [["paralyzed", null]], [["paralyzed", { round: ROUND + 1, turn: TURN }, NOW + 6]], null],
  ["Paralyze", "criticalFailure", [["paralyzed", null]], [["paralyzed", { round: ROUND + 4, turn: TURN }, NOW + 24]], null],
  ["Blindness", "criticalSuccess", [], [], null],
  ["Blindness", "success", [["blinded", null]], [["blinded", { round: ROUND + 1, turn: 1 }, null]], null], // the target (turn index 1) is behind the hazard's turn 2: its next turn starts next round
  ["Blindness", "failure", [["blinded", null]], [["blinded", { round: ROUND + 10, turn: TURN }, NOW + 60]], null],
  ["Blindness", "criticalFailure", [["blinded", null]], [], null], // permanent: no expiry
  ["Enfeeble", "criticalSuccess", [], [], null],
  ["Enfeeble", "success", [["enfeebled", 1]], [["enfeebled", { round: ROUND + 1, turn: TURN }, null]], null], // until the start of the hazard's own next turn
  ["Enfeeble", "failure", [["enfeebled", 2]], [["enfeebled", { round: ROUND + 10, turn: TURN }, NOW + 60]], null],
  ["Enfeeble", "criticalFailure", [["enfeebled", 3]], [["enfeebled", { round: ROUND + 10, turn: TURN }, NOW + 60]], null],
];

describe("each reviewed spell at each degree applies exactly the row's conditions, durations and expiry (#3685)", () => {
  for (const [spell, degree, conditions, expiry, penalty] of CASES) {
    it(`${spell}, ${degree}`, async () => {
      const t = creature("t1");
      const b = board([t], { outcomes: { t1: degree } });
      const out = await b.cast(spell, [t]);
      expect(out.results).toHaveLength(1);
      expect(out.results[0]).toMatchObject({ targetId: "t1", outcome: degree });
      expect(held(t)).toEqual(conditions);
      expect(expiryOf(b).map((e) => [e.conditionSlug, e.expiry?.untilRoundTurn ?? null, e.expiresAtWorldTime])).toEqual(expiry);
      expect(expiryOf(b).every((e) => e.targetId === "t1" && e.source === spell)).toBe(true);
      const made = t.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).filter((d) => !d.flags?.[MODULE_ID]?.ongoing); // #3799: the turn-end record effect is checked in its own describe
      if (penalty) {
        expect(made).toHaveLength(1);
        expect(made[0].name).toBe(`${spell} (penalty)`);
        expect(made[0].system.rules).toEqual(penalty);
      } else expect(made).toHaveLength(0);
    });
  }
});

describe("the cast itself (#3685)", () => {
  it("casts once through the proxy's entry before any save, rolls the spell DC from the entry, and rolls each target's own save with the spell", async () => {
    const [a, c] = [creature("a"), creature("c")];
    const b = board([a, c], { outcomes: { a: "failure", c: "success" } });
    const order = [];
    b.core.castSpellEntry.mockImplementation(async () => { order.push("cast"); });
    b.core.rollSaveWithReactions.mockImplementation(async (_cb, _cs, t) => { order.push(`save:${t.id}`); return t.id === "a" ? "failure" : "success"; });
    await b.cast("Sleep", [a, c]);
    expect(order).toEqual(["cast", "save:a", "save:c"]);
    expect(b.core.castSpellEntry).toHaveBeenCalledTimes(1);
    const [who, entry, spell, opts] = b.core.castSpellEntry.mock.calls[0];
    expect(who).toBe(b.caster);
    expect(entry).toBe(b.entry);
    expect(spell).toBe(b.spellItem);
    expect(opts).toEqual({ createMessage: true });
    const [combat, caster, target, save, dc, options] = b.core.rollSaveWithReactions.mock.calls[0];
    expect([combat, caster, target.id, save, dc]).toEqual([b.combat, b.caster, "a", "will", 24]);
    expect(options.spell).toBe(b.spellItem);
  });
  it("rolls the save the spell's row names: Will for Sleep and Paralyze, Fortitude for Blindness and Enfeeble", async () => {
    for (const [spell, save] of [["Sleep", "will"], ["Paralyze", "will"], ["Blindness", "fortitude"], ["Enfeeble", "fortitude"]]) {
      const t = creature("t1");
      const b = board([t]);
      await b.cast(spell, [t]);
      expect(b.core.rollSaveWithReactions.mock.calls[0][3], spell).toBe(save);
    }
  });
  it("each creature rolls its own save and gets its own degree: a failure and a success in one burst differ", async () => {
    const [a, c] = [creature("a"), creature("c")];
    const b = board([a, c], { outcomes: { a: "failure", c: "success" } });
    const out = await b.cast("Sleep", [a, c]);
    expect(out.results.map((r) => [r.targetId, r.outcome])).toEqual([["a", "failure"], ["c", "success"]]);
    expect(held(a)).toEqual([["unconscious", null]]);
    expect(held(c)).toEqual([]);
    expect(c.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1); // c's perception penalty
  });
  it("the proxy's unpersisted actor never receives a condition: the hazard is the combatant the degree is attributed to", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "failure" } });
    const core = { ...b.core, applyDegree: vi.fn(b.core.applyDegree) };
    await castSpellDegreeRow(core, b.caster, [t], b.handle, ROW("Paralyze"), { hazard: b.hazard, post: b.post, whisper: b.whisper });
    const [combat, who, item, target, degree, opts] = core.applyDegree.mock.calls[0];
    expect(combat).toBe(b.combat);
    expect(who).toBe(b.hazard);
    expect(item).toMatchObject({ id: "hazard-routine:wheel-of-misery:paralyze", name: "Paralyze" });
    expect(item.system.traits.value).toEqual(["incapacitation"]);
    expect(target).toBe(t);
    expect(degree.conditions).toEqual([{ slug: "paralyzed", value: null, durationSeconds: 6 }]);
    expect(opts).toEqual({ dc: 24 });
  });
  it("runs inside the module-roll marker, and the check dialogs are off while it runs and restored after", async () => {
    const t = creature("t1");
    const b = board([t]);
    const update = vi.fn(async () => {});
    globalThis.game = { time: { worldTime: NOW }, user: { flags: { pf2e: { settings: { showCheckDialogs: true, showDamageDialogs: true } } }, update } };
    let rolling = null;
    b.core.castSpellEntry.mockImplementation(async () => { rolling = isModuleRolling(); });
    expect(isModuleRolling()).toBe(false);
    await b.cast("Enfeeble", [t]);
    expect(rolling).toBe(true);
    expect(isModuleRolling()).toBe(false);
    expect(update.mock.calls.map((c) => c[0])).toEqual([
      { "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false },
      { "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true },
    ]);
  });
  it("the dialogs are restored when the cast throws, and the throw reaches the caller", async () => {
    const t = creature("t1");
    const b = board([t]);
    const update = vi.fn(async () => {});
    globalThis.game = { time: { worldTime: NOW }, user: { flags: { pf2e: { settings: { showCheckDialogs: true, showDamageDialogs: false } } }, update } };
    b.core.castSpellEntry.mockRejectedValue(new Error("boom"));
    await expect(b.cast("Enfeeble", [t])).rejects.toThrow("boom");
    expect(update).toHaveBeenLastCalledWith({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": false });
    expect(isModuleRolling()).toBe(false);
  });
  it("a missing entry or spell resolves null with nothing cast", async () => {
    const t = creature("t1");
    const b = board([t]);
    expect(await castSpellDegreeRow(b.core, b.caster, [t], { entryId: "nope", spellId: "spell1" }, ROW("Sleep"), { hazard: b.hazard })).toBeNull();
    expect(await castSpellDegreeRow(b.core, b.caster, [t], { entryId: "entry1", spellId: "nope" }, ROW("Sleep"), { hazard: b.hazard })).toBeNull();
    expect(b.core.castSpellEntry).not.toHaveBeenCalled();
  });
});

describe("one target never stops the others (#3685)", () => {
  it("a target whose apply throws is reported and the next target still gets its degree", async () => {
    const [bad, ok] = [creature("bad", { increaseThrows: true }), creature("ok")];
    const b = board([bad, ok], { outcomes: { bad: "failure", ok: "failure" } });
    const out = await b.cast("Paralyze", [bad, ok]);
    expect(out.results).toHaveLength(2);
    expect(out.results[0].applied).toMatch(/paralyzed FAILED -- apply by hand/);
    expect(held(ok)).toEqual([["paralyzed", null]]);
  });
  it("a degree applier that itself throws is reported as a note and the burst goes on", async () => {
    const [x, y] = [creature("x"), creature("y")];
    const b = board([x, y]);
    let n = 0;
    b.core.applyDegree = vi.fn(async () => { if (n++ === 0) throw new Error("kaput"); return "applied"; });
    const out = await b.cast("Sleep", [x, y]);
    expect(out.notes.join("|")).toMatch(/x.*kaput/);
    expect(out.results.map((r) => r.targetId)).toEqual(["y"]);
  });
  it("a target with no readable save (the roller resolves null) is noted and skipped, the rest roll", async () => {
    const [x, y] = [creature("x", { saves: [] }), creature("y")];
    const b = board([x, y], { rolls: (t) => (t.id === "x" ? null : "failure") });
    const out = await b.cast("Sleep", [x, y]);
    expect(out.notes.join("|")).toMatch(/x.*no save/);
    expect(out.results.map((r) => r.targetId)).toEqual(["y"]);
    expect(held(y)).toEqual([["unconscious", null]]);
  });
  it("a save roller that throws is noted for that target only", async () => {
    const [x, y] = [creature("x"), creature("y")];
    const b = board([x, y], { rolls: (t) => { if (t.id === "x") throw new Error("no roll"); return "failure"; } });
    const out = await b.cast("Sleep", [x, y]);
    expect(out.notes.join("|")).toMatch(/x.*no roll/);
    expect(held(y)).toEqual([["unconscious", null]]);
  });
  it("no targets still casts and resolves with no results", async () => {
    const b = board([]);
    const out = await b.cast("Sleep", []);
    expect(out.results).toEqual([]);
    expect(b.core.castSpellEntry).toHaveBeenCalledTimes(1);
  });
});

describe("a condition already held, or one the creature resists (#3685)", () => {
  it("a creature already at least that condition is reported and gets no second copy or expiry (live item shape and pack shape)", async () => {
    const live = creature("live", { conditions: [{ slug: "enfeebled", value: 3 }] });
    const packShaped = creature("pack", { conditions: [{ slug: "enfeebled", value: 2 }] });
    packShaped.actor.itemTypes.condition[0] = { id: "pack-c0", type: "condition", system: { slug: "enfeebled", value: { value: 2 } }, slug: "enfeebled", value: 2 };
    const b = board([live, packShaped], { outcomes: { live: "failure", pack: "failure" } });
    const out = await b.cast("Enfeeble", [live, packShaped]);
    expect(out.results[0].applied).toMatch(/enfeebled 2 \(already at least that\)/);
    expect(out.results[1].applied).toMatch(/enfeebled 2 \(already at least that\)/);
    expect(held(live)).toEqual([["enfeebled", 3]]);
    expect(held(packShaped)).toEqual([["enfeebled", 2]]);
    expect(expiryOf(b)).toEqual([]);
  });
  it("a lower held value is raised to the row's value", async () => {
    const t = creature("t1", { conditions: [{ slug: "enfeebled", value: 1 }] });
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    await b.cast("Enfeeble", [t]);
    expect(held(t)).toEqual([["enfeebled", 3]]);
  });
  it("a creature that cannot take the condition (the add throws) is reported, never thrown", async () => {
    const t = creature("t1", { increaseThrows: true });
    const b = board([t], { outcomes: { t1: "failure" } });
    const out = await b.cast("Blindness", [t]);
    expect(out.results[0].applied).toMatch(/blinded FAILED -- apply by hand/);
  });
});

describe("Blindness: the 60-second immunity (#3685)", () => {
  it("the first cast records it for that target, and a second cast inside it rolls no save and applies nothing", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "failure" } });
    await b.cast("Blindness", [t]);
    expect(b.flags.npcAbilityImmunity["hazard-routine:wheel-of-misery:blindness"].t1).toBe(NOW + 60);
    expect(held(t)).toEqual([["blinded", null]]);
    b.core.rollSaveWithReactions.mockClear();
    const apply = vi.fn(b.core.applyDegree);
    b.core.applyDegree = apply;
    globalThis.game.time.worldTime = NOW + 59;
    const out = await b.cast("Blindness", [t]);
    expect(b.core.rollSaveWithReactions).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(out.results).toEqual([]);
    expect(b.post.mock.calls.map((c) => c[0]).join("")).toMatch(/t1.*temporarily immune/);
  });
  it("at 60 seconds it is over: the target saves again", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalSuccess" } });
    await b.cast("Blindness", [t]);
    globalThis.game.time.worldTime = NOW + 60;
    b.core.rollSaveWithReactions.mockClear();
    await b.cast("Blindness", [t]);
    expect(b.core.rollSaveWithReactions).toHaveBeenCalledTimes(1);
  });
  it("a critical success is the text's 'then becomes immune': it records the window and nothing else", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalSuccess" } });
    await b.cast("Blindness", [t]);
    expect(held(t)).toEqual([]);
    expect(b.flags.npcAbilityImmunity["hazard-routine:wheel-of-misery:blindness"].t1).toBe(NOW + 60);
  });
  it("only that target is immune: another creature in the same cast still saves", async () => {
    const [x, y] = [creature("x"), creature("y")];
    const b = board([x, y], { outcomes: { x: "failure", y: "failure" } });
    await b.cast("Blindness", [x]);
    b.core.rollSaveWithReactions.mockClear();
    await b.cast("Blindness", [x, y]);
    expect(b.core.rollSaveWithReactions.mock.calls.map((c) => c[2].id)).toEqual(["y"]);
  });
  it("the window belongs to Blindness: an Enfeeble cast on the blinded creature is not blocked", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "failure" } });
    await b.cast("Blindness", [t]);
    const out = await b.cast("Enfeeble", [t]);
    expect(out.results).toHaveLength(1);
    expect(held(t)).toEqual([["blinded", null], ["enfeebled", 2]]);
  });
  it("a spell without a window (Sleep) records none", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "failure" } });
    await b.cast("Sleep", [t]);
    expect(b.flags.npcAbilityImmunity).toBeUndefined();
  });
});

describe("Paralyze's recurring save is an ongoing record the module rolls (#3799)", () => {
  const recordMade = (t) => t.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).filter((d) => d.type === "effect");
  it("a critical failure writes one turn-end record on the target: the caster's spell DC at cast time, four rounds out, 6 seconds a save, the granted condition", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    const out = await b.cast("Paralyze", [t]);
    const made = recordMade(t);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ type: "effect", name: "Paralyze (turn-end save)" });
    expect(made[0].flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(made[0].flags[MODULE_ID].ongoing).toEqual({
      key: "spell-degree|paralyze", sourceAbility: "Paralyze", sourceCombatantId: "hz", sourceActorId: "a-hz",
      save: { stat: "will", dc: 24 }, grants: [{ slug: "paralyzed", value: null }], expiresAt: NOW + 24, nextSaveAt: null, decay: null,
      maxValue: null, extendRounds: 0, immuneUntil: null, traits: ["incapacitation"], outcome: "criticalFailure", grantedItemIds: ["t1-paralyzed"],
      turnEndSave: true, turnEndReduceSeconds: 6,
    });
    expect(held(t)).toEqual([["paralyzed", null]]);
    expect(b.whisper).not.toHaveBeenCalled(); // the gmNote is gone: the record carries the rule
    expect(out.notes).toEqual([]);
  });
  it("the DC on the record is the caster's spell DC read at cast time, not the target's or the table's", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    b.entry.statistic.dc.value = 31;
    await b.cast("Paralyze", [t]);
    expect(recordMade(t)[0].flags[MODULE_ID].ongoing.save).toEqual({ stat: "will", dc: 31 });
  });
  it("the record names the real hazard, not the unpersisted proxy caster, as its source", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    await b.cast("Paralyze", [t]);
    const rec = recordMade(t)[0].flags[MODULE_ID].ongoing;
    expect([rec.sourceCombatantId, rec.sourceActorId]).toEqual([b.hazard.id, b.hazard.actor.id]);
  });
  it("one record per target that ends up Paralyzed for 4 rounds, on that target's own actor", async () => {
    const [a, c, d] = [creature("a"), creature("c"), creature("d")];
    const b = board([a, c, d], { outcomes: { a: "criticalFailure", c: "criticalFailure", d: "failure" } });
    await b.cast("Paralyze", [a, c, d]);
    expect([recordMade(a).length, recordMade(c).length, recordMade(d).length]).toEqual([1, 1, 0]);
    expect(recordMade(c)[0].flags[MODULE_ID].ongoing.grantedItemIds).toEqual(["c-paralyzed"]);
  });
  it("a failure, a success and a critical success write no record, and nothing is whispered", async () => {
    for (const degree of ["failure", "success", "criticalSuccess"]) {
      const t = creature("t1");
      const b = board([t], { outcomes: { t1: degree } });
      await b.cast("Paralyze", [t]);
      expect(recordMade(t), degree).toEqual([]);
      expect(b.whisper, degree).not.toHaveBeenCalled();
    }
  });
  it("another spell's critical failure (Sleep, Blindness, Enfeeble) writes no record: only a row with turnEndSave does", async () => {
    for (const spell of ["Sleep", "Blindness", "Enfeeble"]) {
      const t = creature("t1");
      const b = board([t], { outcomes: { t1: "criticalFailure" } });
      await b.cast(spell, [t]);
      expect(recordMade(t), spell).toEqual([]);
    }
  });
  it("a target that did not take the condition (it is immune) gets no record", async () => {
    const t = creature("t1", { increaseThrows: true });
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    await b.cast("Paralyze", [t]);
    expect(recordMade(t)).toEqual([]);
    expect(b.whisper).not.toHaveBeenCalled(); // nothing to shorten, so nothing for the GM to do by hand
  });
  it("a target already Paralyzed (the condition was there) gets no second record", async () => {
    const t = creature("t1", { conditions: [{ slug: "paralyzed" }] });
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    await b.cast("Paralyze", [t]);
    expect(recordMade(t)).toEqual([]);
    expect(b.whisper).not.toHaveBeenCalled();
  });
  it("applyDegree is given the degree without turnEndSave (the vocabulary it reads) and without the gmNote", async () => {
    const t = creature("t1");
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    const spy = vi.spyOn(b.core, "applyDegree");
    await b.cast("Paralyze", [t]);
    expect(Object.keys(spy.mock.calls[0][4]).sort()).toEqual(["conditions", "immuneSeconds", "none", "penalties"]);
  });
  it("a record the actor drops (pf2e resolves no effect) is told to the GM as a hand rule, like a throw", async () => {
    const t = creature("t1");
    t.actor.createEmbeddedDocuments.mockResolvedValue([]);
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    await b.cast("Paralyze", [t]);
    expect(b.whisper.mock.calls.map((c) => c[0]).join("")).toMatch(/could not record this; apply it by hand/);
  });
  it("writeTurnEndRecord: expiresAt follows the LONGEST timed condition taken, an untaken condition grants nothing, and a degree with no turnEndSave writes nothing", async () => {
    const t = creature("t1", { conditions: [{ slug: "stunned", value: 1 }, { slug: "slowed", value: 1 }] });
    const row = { key: "spell-degree|x", name: "X" };
    const degree = { conditions: [{ slug: "stunned", value: 1, durationSeconds: 12 }, { slug: "slowed", value: 1, durationSeconds: 30 }, { slug: "blinded", value: null, durationSeconds: 90 }], turnEndSave: { stat: "fortitude", reduceRounds: 2 } };
    const hazard = { id: "hz", actor: { id: "a-hz", uuid: "Actor.a-hz" } };
    expect(await writeTurnEndRecord(t, { system: { traits: { value: [] } } }, degree, { dc: 20, now: NOW, applied: "stunned 1, slowed 1, blinded (negated)", hazard, row })).toBe(true);
    const rec = t.actor.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE_ID].ongoing;
    expect(rec).toMatchObject({ expiresAt: NOW + 30, turnEndReduceSeconds: 12, save: { stat: "fortitude", dc: 20 }, grants: [{ slug: "stunned", value: 1 }, { slug: "slowed", value: 1 }] });
    expect(rec.grantedItemIds).toEqual(["t1-c0", "t1-c1"]);
    t.actor.createEmbeddedDocuments.mockClear();
    expect(await writeTurnEndRecord(t, {}, { conditions: degree.conditions }, { dc: 20, now: NOW, applied: "stunned 1", hazard, row })).toBe(false);
    expect(t.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("when the record cannot be created the GM is told the rule to apply by hand and the condition stays", async () => {
    const t = creature("t1");
    t.actor.createEmbeddedDocuments.mockRejectedValue(new Error("no effect"));
    const b = board([t], { outcomes: { t1: "criticalFailure" } });
    const out = await b.cast("Paralyze", [t]);
    expect(held(t)).toEqual([["paralyzed", null]]);
    const text = b.whisper.mock.calls.map((c) => c[0]).join("");
    expect(text).toMatch(/new Will DC 24 save/);
    expect(text).toMatch(/reduce the remaining duration by 1 round/);
    expect(out.results).toHaveLength(1);
  });
  it("end to end: the record the cast wrote shortens by one round on a success at the end of the target's turn, and a critical success ends it", async () => {
    for (const [save, expiresAt] of [["success", NOW + 18], ["criticalSuccess", null]]) {
      const t = creature("t1");
      const b = board([t], { outcomes: { t1: "criticalFailure" } });
      await b.cast("Paralyze", [t]);
      const source = recordMade(t)[0];
      const items = new Map(t.actor.itemTypes.condition.map((c) => [c.id, c]));
      const effect = { id: "fx", type: "effect", name: source.name, flags: structuredClone(source.flags) };
      effect.setFlag = async (m, k, v) => { effect.flags[m][k] = structuredClone(v); };
      items.set("fx", effect);
      const actor = { ...t.actor, items: { get: (id) => items.get(id) }, itemTypes: { effect: [effect], condition: [] }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { ids.forEach((id) => items.delete(id)); }) };
      const target = { ...t, actor };
      b.combat.combatants = [target];
      await runTurnEnd(b.combat, "t1", { isAgentControlled: () => true, rollSave: async () => save, post: vi.fn(), whisper: vi.fn(), worldTime: () => NOW });
      if (expiresAt) {
        expect(effect.flags[MODULE_ID].ongoing.expiresAt).toBe(expiresAt);
        expect(b.flags.npcAbilityExpiry.map((e) => e.expiresAtWorldTime)).toEqual([expiresAt]);
        expect(b.flags.npcAbilityExpiry.map((e) => e.expiry.untilRoundTurn.round)).toEqual([ROUND + 3]);
      } else {
        expect(items.size).toBe(0);
        expect(b.flags.npcAbilityExpiry).toEqual([]);
      }
    }
  });
});

describe("the posted lines (#3685)", () => {
  it("one public line per cast names each creature, its degree and what was applied", async () => {
    const [a, c] = [creature("a"), creature("c")];
    const b = board([a, c], { outcomes: { a: "criticalFailure", c: "criticalSuccess" } });
    await b.cast("Enfeeble", [a, c]);
    const html = b.post.mock.calls.map((x) => x[0]).join("");
    expect(html).toMatch(/Enfeeble/);
    expect(html).toMatch(/a: criticalFailure \(enfeebled 3\)/);
    expect(html).toMatch(/c: criticalSuccess \(no effect\)/);
  });
  it("escapes creature names", async () => {
    const t = creature("<b>x</b>");
    const b = board([t]);
    await b.cast("Enfeeble", [t]);
    expect(b.post.mock.calls.map((x) => x[0]).join("")).not.toMatch(/<b>x<\/b>/);
  });
});

describe("module boundaries (#3685)", () => {
  it("spell-degree-cast.mjs never imports the combat core (#2388) and reads no condition off an actor itself", () => {
    const src = readFileSync(new URL("../scripts/spell-degree-cast.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/^import .*dungeon-combat/m);
    expect(src).not.toMatch(/\.hasCondition\(|\.getCondition\(|actor\.conditions/);
  });
});
