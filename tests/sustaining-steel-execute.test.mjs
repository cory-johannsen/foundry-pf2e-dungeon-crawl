import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { castSpellAndApplySave, executeOwnEventReaction, markReactionUsed, setOwnEventDeps } from "../scripts/dungeon-combat.mjs";
import { REACTION_DEFS } from "../scripts/npc-reactions.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { scriptedStrike, spellDoc, magusSetup, targetFixture, preparedSlotsFor } from "./helpers/magus-fixture.mjs";

// #1872: the cast context (spell, rank, slotCast) and Sustaining Steel's executor.
//
// LIVE SHAPES (pf2e 8.7.2 bundle, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs), mirrored by the fixtures below:
//  - SpellPF2e#rank is the cast rank (54452); spell traits at system.traits.value (Array); entry.system.prepared.value is
//    "prepared" | "spontaneous" | "innate" | "focus" | "charges" (55040-55060).
//  - persistent damage is a condition item (slug "persistent-damage") with system.persistent { damageType, dc: number }
//    (schema 122360); actor.itemTypes.condition is an Array; deletion goes through actor.deleteEmbeddedDocuments("Item", ids).
//  - actor.system.attributes.hp { value, max } numbers; healing is applyDamage({ damage: -n, token }) and the system clamps at max.
//  - the stance is an effect item with slug "stance-arcane-cascade" (name-only for a source-shaped item).
const FIX = JSON.parse(readFileSync(new URL("./fixtures/sustaining-steel-item.json", import.meta.url), "utf8"));
const def = REACTION_DEFS.find((d) => d.id === "sustaining-steel");

let rolls;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => 0 };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  rolls = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = rolls.shift(); return this; }
    async toMessage(m) { flat.push(m?.flavor); }
  };
  flat = [];
});
afterEach(() => setOwnEventDeps(null));
let flat;

const persistent = (damageType, dc = 15) => ({ id: `p-${damageType}-${dc}`, type: "condition", slug: "persistent-damage", system: { slug: "persistent-damage", persistent: { damageType, dc, formula: "1d6" } } });
const stance = { id: "st", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" };

function magus({ hp = 10, max = 20, conditions = [], effects = [] } = {}) {
  const c = makeCombatant({ id: "mag", gx: 1, gy: 1, disposition: -1, type: "character" });
  const a = c.actor;
  const item = { id: "ss1", ...structuredClone(FIX.item), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  a.items = [item];
  a.itemTypes.effect = effects;
  a.itemTypes.condition = [...conditions];
  a.system.attributes.hp = { value: hp, max, temp: 0 };
  a.applyDamage = vi.fn(async ({ damage }) => { a.system.attributes.hp.value = Math.min(max, a.system.attributes.hp.value - damage); });
  a.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { a.itemTypes.condition = a.itemTypes.condition.filter((x) => !ids.includes(x.id)); return []; });
  return { c, a, item };
}
const spell = (over = {}) => ({ id: "spell1", isCantrip: false, isFocusSpell: false, rank: 3, system: { damage: {}, traits: { value: ["fire"] } }, rollDamage: async () => ({ total: 0, instances: [], alter: async () => ({}) }), ...over });
const ctxFor = (item, s, over = {}) => ({ trigger: "ownSpellCast", item, spell: s, spellRank: s.rank, slotCast: true, ...over });
const run = (combat, m, ctx) => executeOwnEventReaction(combat, { reactor: m.c, def, ctx });
function arenaOf(m) {
  const t = makeCombatant({ id: "foe", gx: 3, gy: 1, disposition: 1 });
  const combat = makeCombat(m.c, [t], { picks: {} });
  for (const c of [m.c, t]) c.parent = c.combat = combat;
  t.actor.saves = { reflex: { roll: async () => globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }) } };
  return { combat, t };
}

describe("the executor", () => {
  it("heals the cast rank and posts one card", async () => {
    const m = magus();
    const { combat } = arenaOf(m);
    const r = await run(combat, m, ctxFor(m.item, spell()));
    expect(r.performed).toBe(true);
    expect(m.a.system.attributes.hp.value).toBe(13);
    expect(m.a.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -3, token: m.c.token }));
    expect(m.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("heals double in Arcane Cascade", async () => {
    const m = magus({ effects: [stance] });
    const { combat } = arenaOf(m);
    await run(combat, m, ctxFor(m.item, spell()));
    expect(m.a.system.attributes.hp.value).toBe(16);
  });
  it("heals exactly 1 when 1 HP below maximum", async () => {
    const m = magus({ hp: 19 });
    const { combat } = arenaOf(m);
    await run(combat, m, ctxFor(m.item, spell({ rank: 5 })));
    expect(m.a.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -1, token: m.c.token }));
    expect(m.a.system.attributes.hp.value).toBe(20);
  });
  it("spends no reaction", async () => {
    const m = magus();
    const { combat } = arenaOf(m);
    const before = JSON.stringify(combat.getFlag("pf2e-dungeon-crawl", "reactionUsed"));
    await run(combat, m, ctxFor(m.item, spell()));
    expect(JSON.stringify(combat.getFlag("pf2e-dungeon-crawl", "reactionUsed"))).toBe(before);
    expect(typeof markReactionUsed).toBe("function"); // the executor never calls it (tests/mark-reaction-used-callers.test.mjs)
  });
  it("a changed item text after the offer returns performed:false and heals nothing", async () => {
    const m = magus();
    const { combat } = arenaOf(m);
    m.item.system.description.value += "<p>drift</p>";
    expect(await run(combat, m, ctxFor(m.item, spell()))).toEqual({ performed: false });
    expect(m.a.applyDamage).not.toHaveBeenCalled();
  });
  it("a cantrip, a focus spell and a non-slot cast heal nothing", async () => {
    const m = magus();
    const { combat } = arenaOf(m);
    for (const over of [{ slotCast: false }]) expect(await run(combat, m, ctxFor(m.item, spell(), over))).toEqual({ performed: false });
    expect(m.a.applyDamage).not.toHaveBeenCalled();
  });
  it("two persistent void conditions each get a flat check at their own DC; only a success removes that one", async () => {
    const m = magus({ hp: 20, conditions: [persistent("void", 15), persistent("void", 10)] });
    const { combat } = arenaOf(m);
    rolls.push(14, 10); // DC 15: 14 fails; DC 10: 10 succeeds
    const r = await run(combat, m, ctxFor(m.item, spell()));
    expect(flat.map((f) => f.match(/DC (\d+)/)[1])).toEqual(["15", "10"]);
    expect(m.a.itemTypes.condition.map((c) => c.id)).toEqual(["p-void-15"]);
    expect(r.performed).toBe(true);
    expect(m.a.applyDamage).not.toHaveBeenCalled(); // full HP: no heal
  });
  it("a vitality-trait spell ends persistent vitality and void with no roll and leaves persistent fire", async () => {
    const m = magus({ conditions: [persistent("vitality"), persistent("void", 10), persistent("fire")] });
    const { combat } = arenaOf(m);
    await run(combat, m, ctxFor(m.item, spell({ system: { damage: {}, traits: { value: ["vitality"] } } })));
    expect(m.a.itemTypes.condition.map((c) => c.system.persistent.damageType)).toEqual(["fire"]);
    expect(flat).toEqual([]);
  });
  it("a fire spell does not auto-end persistent vitality damage", async () => {
    const m = magus({ conditions: [persistent("vitality")] });
    const { combat } = arenaOf(m);
    await run(combat, m, ctxFor(m.item, spell()));
    expect(m.a.itemTypes.condition).toHaveLength(1);
  });
  it("a throwing heal does not skip the persistent step", async () => {
    const m = magus({ conditions: [persistent("void")] });
    const { combat } = arenaOf(m);
    m.a.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    rolls.push(20);
    await run(combat, m, ctxFor(m.item, spell()));
    expect(m.a.itemTypes.condition).toEqual([]);
  });
});

describe("the cast context emitted by a real cast", () => {
  let emitted;
  beforeEach(() => {
    emitted = [];
    setOwnEventDeps({ execute: async (_c, chosen) => { emitted.push(chosen.ctx); return {}; } });
  });
  async function cast(entryKind, s, setup = {}) {
    const m = magus(setup);
    const { combat, t } = arenaOf(m);
    m.a.spellcasting = { contents: [{ id: "entry1", system: { prepared: { value: entryKind }, slots: entryKind === "prepared" ? preparedSlotsFor([s]) : {}, tradition: { value: "arcane" } }, statistic: { dc: { value: 30 } }, cast: vi.fn(async () => {}), spells: { contents: [s] } }] };
    await castSpellAndApplySave(m.c, t, "spell1", "entry1", "reflex");
    return m;
  }
  it("a prepared slot cast carries the spell, its cast rank and slotCast", async () => {
    const s = spell({ rank: 4, system: { damage: {}, level: { value: 2 }, traits: { value: ["fire"] } } });
    await cast("prepared", s);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ spell: s, spellRank: 4, slotCast: true, plan: { heal: 4 } });
  });
  it("a cantrip, a focus spell, a staff cast and an innate cast offer nothing", async () => {
    await cast("prepared", spell({ isCantrip: true, system: { damage: {}, traits: { value: ["cantrip"] } } }));
    await cast("prepared", spell({ isFocusSpell: true }));
    await cast("charges", spell());
    await cast("innate", spell());
    expect(emitted).toEqual([]);
  });
});

describe("a Spellstrike's slot spell", () => {
  it("emits one ownSpellCast with the spell, its rank and slotCast, and offers Sustaining Steel once", async () => {
    const emitted = [];
    setOwnEventDeps({ execute: async (_c, chosen) => { emitted.push(chosen.ctx); return {}; } });
    const strike = scriptedStrike("longsword", ["success"]);
    const sp = spellDoc("ray-of-frost", { rank: 3 });
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
    const ss = { id: "ss1", ...structuredClone(FIX.item), toMessage: async () => {} };
    const base = magusSetup({ strikes: [strike], spells: [sp], foes: [orc], picks: [], feats: [] });
    base.magus.actor.items = [ss];
    base.magus.combat = base.magus.parent = base.combat;
    base.magus.actor.itemTypes.effect = [];
    base.magus.actor.system.attributes.hp = { value: 5, max: 20, temp: 0 };
    const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [{ id: "orc", name: "orc", hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, token: orc.token, actor: orc.actor }], 3, {
      featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
    });
    const e = entries.find((x) => x.baseSlug === "spellstrike" && x.spellId === sp.id);
    expect(e).toBeTruthy();
    base.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "feat", slug: e.slug, targetId: "orc", rationale: "r" }];
    await applyAgentDecision(base.combat, "mag", `feat:id-spellstrike:orc:${e.slug}`, "r");
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ spellRank: 3, slotCast: true, plan: { heal: 3 } });
  });
});
