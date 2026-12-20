// #2240: Arcane Shroud through the real paths: executeSelfEffectFeat (entering the stance), clearAntagonizeOnHostileAction and
// handleAntagonizeHostileMessage (a hostile action), and the registered hooks (the stance effect removed, a turn boundary).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { clearAntagonizeOnHostileAction, handleAntagonizeHostileMessage } from "../scripts/dungeon-combat.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { registerArcaneShroudHooks, ARCANE_SHROUD_SPELLS } from "../scripts/arcane-shroud.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/arcane-shroud-real.json", import.meta.url), "utf8"));
const MOD = "pf2e-dungeon-crawl";
const STANCE_UUID = "Compendium.pf2e.feat-effects.Item.stance-arcane-cascade";
const FEAT_TEXT = REAL.feat.system.description;

let items;
let actor;
let combatant;
function world({ level = 14, flag = ["false-vitality", "invisibility", "resist-energy"], featPresent = true } = {}) {
  items = [];
  const feats = featPresent ? [{
    id: "f1", slug: "arcane-shroud", type: "feat", name: "Arcane Shroud", system: { description: FEAT_TEXT, actionType: { value: "passive" }, actions: { value: null }, rules: [] },
    getFlag: (m, k) => (m === MOD && k === "arcaneShroudChoices" ? flag : undefined),
  }] : [];
  const stanceItem = { id: "sI", uuid: "Actor.a1.Item.sI", slug: "arcane-cascade", name: "Arcane Cascade", type: "action", system: { traits: { value: ["stance"] }, selfEffect: { uuid: STANCE_UUID }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
  actor = {
    id: "a1", uuid: "Actor.a1", system: { details: { level: { value: level } } },
    itemTypes: { feat: feats, action: [stanceItem], get effect() { return items.filter((i) => i.type === "effect"); } },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) items.push({ ...d, id: `n${items.length}`, type: "effect", slug: d.system?.slug ?? d.slug }); return docs; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = items.findIndex((x) => x.id === id); if (i >= 0) items.splice(i, 1); } }),
  };
  combatant = { id: "c1", name: "Magus", actor, initiative: 20, token: { uuid: "Scene.s.Token.t1" } };
  return stanceItem;
}
// #3134: the REAL stance effect (its ChoiceSet carries the damage type; Arcane Cascade is on the reviewed choice list), picked as force.
const CASCADE = JSON.parse(readFileSync(new URL("./fixtures/arcane-cascade-real.json", import.meta.url), "utf8"));
const stanceEffectDoc = { name: "Stance: Arcane Cascade", toObject: () => ({ name: "Stance: Arcane Cascade", type: "effect", flags: {}, system: { ...structuredClone(CASCADE.effect.system), slug: "stance-arcane-cascade", traits: { value: [] } } }) };
const FORCE = { ruleIndex: 0, value: "force", label: "Force" };
const spellDoc = (slug) => ({ name: REAL.effects[slug].name, toObject: () => structuredClone({ ...REAL.effects[slug], flags: {} }) });
const shrouds = () => items.filter((i) => i.flags?.[MOD]?.arcaneShroud === true);

beforeEach(() => {
  globalThis.CONFIG = { PF2E: { effectTraits: { stance: "Stance" } } };
  globalThis.foundry = { utils: { mergeObject: (a, b) => { const m = (o, p) => { for (const [k, v] of Object.entries(p)) { if (v && typeof v === "object" && !Array.isArray(v) && o[k] && typeof o[k] === "object") m(o[k], v); else o[k] = v; } return o; }; return m(a, b); }, escapeHTML: (v) => v } };
  globalThis.game = { time: { worldTime: 1000 }, users: { activeGM: { isSelf: true } }, user: { isGM: true }, combats: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.fromUuid = vi.fn(async (uuid) => {
    if (uuid === STANCE_UUID) return stanceEffectDoc;
    const hit = Object.entries(ARCANE_SHROUD_SPELLS).find(([, s]) => s.uuid === uuid);
    return hit ? spellDoc(hit[0]) : null;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); delete globalThis.fromUuid; });

describe("entering Arcane Cascade (#2240)", () => {
  it("creates the stance effect then exactly one Shroud effect, and reports the aftereffect", async () => {
    const st = world();
    const out = await executeSelfEffectFeat(combatant, { itemId: st.id, kind: "selfEffect", choice: FORCE });
    expect(out.performed).toBe(true);
    expect(items.some((i) => i.name === "Stance: Arcane Cascade")).toBe(true);
    expect(shrouds().map((i) => i.flags[MOD].arcaneShroudSpell)).toEqual(["false-vitality"]);
    expect(shrouds()[0].system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
    expect(shrouds()[0].flags[MOD].agentSelfEffect).toBe(true);
    expect(out.aftereffect).toMatch(/False Vitality/);
  });
  it("level 18 gives False Vitality at rank 4", async () => {
    const st = world({ level: 18 });
    await executeSelfEffectFeat(combatant, { itemId: st.id, kind: "selfEffect", choice: FORCE });
    expect(shrouds()[0].system.level.value).toBe(4);
  });
  it("without the feat, or with no flagged choices, only the stance is applied", async () => {
    let st = world({ featPresent: false });
    expect((await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE })).performed).toBe(true);
    expect(shrouds()).toHaveLength(0);
    st = world({ flag: null }); // (undefined would take the default)
    const out = await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE });
    expect(out.performed).toBe(true);
    expect(shrouds()).toHaveLength(0);
  });
  it("another stance never triggers it", async () => {
    const st = world();
    st.slug = "rage"; st.system.selfEffect.uuid = STANCE_UUID;
    await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE });
    expect(shrouds()).toHaveLength(0);
  });
  it("a failing Shroud creation is logged and the stance still stands", async () => {
    const st = world();
    const create = actor.createEmbeddedDocuments;
    actor.createEmbeddedDocuments = vi.fn(async (t, docs) => { if (docs[0]?.flags?.[MOD]?.arcaneShroud) throw new Error("denied"); return create(t, docs); });
    const out = await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE });
    expect(out.performed).toBe(true);
    expect(items.some((i) => i.name === "Stance: Arcane Cascade")).toBe(true);
    expect(shrouds()).toHaveLength(0);
  });
  it("entering twice does not stack two Shroud effects", async () => {
    const st = world();
    await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE });
    await executeSelfEffectFeat(combatant, { itemId: st.id, choice: FORCE });
    expect(shrouds()).toHaveLength(1);
  });
});

describe("a hostile action ends Invisibility only (#2240)", () => {
  const invisible = () => ({ id: "inv", type: "effect", name: "x", flags: { [MOD]: { arcaneShroud: true, arcaneShroudInvisibility: true } } });
  const other = () => ({ id: "fv", type: "effect", name: "y", flags: { [MOD]: { arcaneShroud: true, arcaneShroudSpell: "false-vitality" } } });
  it("clearAntagonizeOnHostileAction (the AI decision path) removes the Invisibility effect and keeps the others", async () => {
    world(); items.push(invisible(), other());
    await clearAntagonizeOnHostileAction({ combatants: [] }, combatant, ["foe"]);
    expect(items.map((i) => i.id)).toEqual(["fv"]);
  });
  it("handleAntagonizeHostileMessage (a rolled attack) does the same", async () => {
    world(); items.push(invisible(), other());
    const foe = { id: "foe", tokenId: "tFoe", actor: { itemTypes: { effect: [] } } };
    combatant.tokenId = "t1";
    const combat = { id: "k", combatants: [combatant, foe], getFlag: () => undefined };
    globalThis.game.combats = { contents: [combat] };
    await handleAntagonizeHostileMessage({ speaker: { token: "t1" }, flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tFoe" }, options: [] } } } });
    expect(items.map((i) => i.id)).toEqual(["fv"]);
  });
});

describe("the hooks (#2240)", () => {
  function hooks() {
    const reg = {};
    const H = { on: (name, fn) => { (reg[name] ??= []).push(fn); } };
    registerArcaneShroudHooks(H, { isActiveGM: () => true });
    return reg;
  }
  const shroud = (id) => ({ id, type: "effect", name: "x", flags: { [MOD]: { arcaneShroud: true } } });
  it("removing the stance effect ends the Shroud effects at once", async () => {
    world(); items.push(shroud("s1"));
    const reg = hooks();
    expect(reg.deleteItem).toHaveLength(1);
    await reg.deleteItem[0]({ type: "effect", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", parent: actor, actor });
    expect(items).toHaveLength(0);
  });
  it("deleting another effect leaves them; the Shroud effect's own deletion is not a loop", async () => {
    world(); items.push(shroud("s1"));
    const reg = hooks();
    await reg.deleteItem[0]({ type: "effect", slug: "something-else", name: "Other", parent: actor, actor });
    await reg.deleteItem[0]({ type: "effect", slug: null, name: "x", flags: { [MOD]: { arcaneShroud: true } }, parent: actor, actor });
    expect(items).toHaveLength(1);
  });
  it("a turn boundary sweeps every combatant: a gone stance ends them, a present stance keeps them", async () => {
    world(); items.push(shroud("s1"));
    const reg = hooks();
    await reg.updateCombat[0]({ combatants: [combatant] }, { turn: 1 });
    expect(items).toHaveLength(0); // no stance effect on the actor
    items.push({ id: "st", type: "effect", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", flags: {} }, shroud("s2"));
    await reg.updateCombat[0]({ combatants: [combatant] }, { round: 2 });
    expect(items.map((i) => i.id)).toEqual(["st", "s2"]);
  });
  it("an updateCombat that is not a turn or round change does nothing", async () => {
    world(); items.push(shroud("s1"));
    await hooks().updateCombat[0]({ combatants: [combatant] }, { flags: {} });
    expect(items).toHaveLength(1);
  });
  it("only the active GM acts", async () => {
    world(); items.push(shroud("s1"));
    const reg = {};
    registerArcaneShroudHooks({ on: (n, f) => { (reg[n] ??= []).push(f); } }, { isActiveGM: () => false });
    await reg.deleteItem[0]({ type: "effect", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", parent: actor, actor });
    await reg.updateCombat[0]({ combatants: [combatant] }, { turn: 1 });
    expect(items).toHaveLength(1);
  });
});
