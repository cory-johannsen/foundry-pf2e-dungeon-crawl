import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateHazardReactionTable } from "../scripts/hazard-reactions.mjs";
import { loadAfflictionTable } from "../scripts/afflictions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { fireActionFinished, onActionMessage, bindBarrageButton, isActionUseMessage, actionWasPerformed, triggerHazardStrike, barrageSources, installHazardActionTrigger } from "../scripts/hazard-action-trigger.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #3446 Task 2: Continuous Barrage fires at a creature that finishes an action in the gallery's room. The hazard is the REAL pack item, in the LIVE shape
// (type "hazard", items a Collection, flags behind getFlag, a Strike in system.actions); tokens sit inside / outside a module room tile.
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const TABLE = validateHazardReactionTable(load("data/hazard-reactions.json")).entries;
const AFFLICTIONS = loadAfflictionTable(load("data/npc-afflictions.json"), { hashOf: descriptionHash });
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const HAZARD_FLAG = "hazardCombatant";

function gallery({ flags = {}, hp = 56, mutate } = {}) {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  mutate?.(items);
  const store = { ...flags };
  const dart = items.find((i) => i.name === "Poisoned Dart");
  return {
    id: "act-gallery", name: pack.name, type: "hazard", items,
    system: { ...structuredClone(pack.system), attributes: { ...structuredClone(pack.system.attributes), hp: { value: hp, max: 56 } }, actions: [{ type: "strike", ready: true, item: dart, variants: [{ roll: vi.fn() }] }] },
    getFlag: (_m, k) => store[k],
  };
}
const SIZE = 100;
const tokenAt = (id, x, y) => ({ id, x, y, width: 1, height: 1 });
const room = { x: 0, y: 0, width: 1000, height: 500, flags: { "pf2e-dungeon-crawl": { dungeonRoomBuilt: "r1" } } };
function creature(id, x, y, { type = "npc", name = id } = {}) {
  const actor = { id: `a-${id}`, name, type, system: { attributes: { immunities: [] } } };
  return { id: `c-${id}`, tokenId: id, actorId: actor.id, name, actor, token: { ...tokenAt(id, x, y), name, actor, getFlag: () => undefined }, isDefeated: false, flags: {}, getFlag: () => undefined };
}
function hazardCombatant(actor, { joined = true } = {}) {
  return { id: "c-gallery", tokenId: "t-gallery", actorId: actor.id, name: actor.name, actor, token: { ...tokenAt("t-gallery", 800, 100), actor }, isDefeated: false, flags: { "pf2e-dungeon-crawl": { [HAZARD_FLAG]: true } }, getFlag: (_m, k) => (k === HAZARD_FLAG ? true : undefined), joined };
}
function world({ actor = gallery(), others = [], joined = true } = {}) {
  const h = hazardCombatant(actor);
  const combatants = [...(joined ? [h] : []), ...others];
  return { actor, h, combat: { id: "cmb", scene: { id: "scene", grid: { size: SIZE }, tiles: [room], tokens: new FakeCollection() }, combatants } };
}
const baseDeps = (over = {}) => ({ isGM: () => true, table: TABLE, announce: vi.fn(), whisper: vi.fn(), triggerTrap: vi.fn(async () => "failure"), ...over });

describe("#3446 fireActionFinished", () => {
  it("a creature in the gallery finishing an action draws exactly one dart, at that creature, through the strike service", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin] });
    const deps = baseDeps();
    const out = await fireActionFinished(w.combat, goblin, deps);
    expect(out.fired).toEqual(["Poisoned Dart Gallery"]);
    expect(deps.triggerTrap).toHaveBeenCalledTimes(1);
    const [hazardActor, target, d] = deps.triggerTrap.mock.calls[0];
    expect(hazardActor).toBe(w.actor);
    expect(target.actor).toBe(goblin.actor);
    expect(d.hazardToken).toBe(w.h.token);
    expect(d.scene).toBe(w.combat.scene);
    expect(Object.keys(d)).not.toContain("map"); // the dart carries no multiple attack penalty (pack: subjectToMAP false)
    expect(pack.items.find((i) => i.name === "Poisoned Dart").system.subjectToMAP).toBe(false);
  });

  it("a creature OUTSIDE the gallery's room draws none", async () => {
    const outside = creature("t-out", 1500, 200);
    const w = world({ others: [outside] });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, outside, deps)).fired).toEqual([]);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });

  it("a disabled gallery, a destroyed gallery and a gallery not joined to the combat draw none", async () => {
    for (const w of [world({ actor: gallery({ flags: { trapDisabled: true } }), others: [creature("t-g", 200, 200)] }), world({ actor: gallery({ hp: 0 }), others: [creature("t-g", 200, 200)] }), world({ joined: false, others: [creature("t-g", 200, 200)] })]) {
      const deps = baseDeps();
      expect((await fireActionFinished(w.combat, w.combat.combatants.find((c) => c.id === "c-t-g"), deps)).fired).toEqual([]);
      expect(deps.triggerTrap).not.toHaveBeenCalled();
    }
  });

  it("the hazard's own action never triggers it, and a creature with no token is skipped", async () => {
    const w = world({ others: [creature("t-gob", 200, 200)] });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, w.h, deps)).fired).toEqual([]);
    expect((await fireActionFinished(w.combat, { id: "x", actor: { type: "npc" } }, deps)).fired).toEqual([]);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });

  it("does not loop: a trigger that finishes another action while the dart resolves does not fire a second dart", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin] });
    let nested = null;
    let calls = 0; // the mock nests once only, so a missing guard fails cleanly (two darts) instead of recursing
    const deps = baseDeps({ triggerTrap: vi.fn(async () => { if (++calls === 1) nested = await fireActionFinished(w.combat, goblin, deps); return "failure"; }) });
    await fireActionFinished(w.combat, goblin, deps);
    expect(nested.fired).toEqual([]);
    expect(deps.triggerTrap).toHaveBeenCalledTimes(1);
    expect((await fireActionFinished(w.combat, goblin, deps)).fired).toHaveLength(1); // the guard is released afterwards
  });

  it("a changed text disables the entry (nothing fires) and whispers the drift", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ actor: gallery({ mutate: (items) => { items.find((i) => i.name === "Continuous Barrage").system.description.value += " changed"; } }), others: [goblin] });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, goblin, deps)).fired).toEqual([]);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
    expect(deps.whisper).toHaveBeenCalledTimes(1);
  });

  it("an action that was not performed fires nothing; a non-GM client fires nothing; a throw is swallowed", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin] });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, goblin, { ...deps, executionResult: { performed: false } })).fired).toEqual([]);
    expect((await fireActionFinished(w.combat, goblin, { ...deps, executionResult: { skipped: "x" } })).fired).toEqual([]);
    expect((await fireActionFinished(w.combat, goblin, { ...deps, isGM: () => false })).fired).toEqual([]);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
    const boom = baseDeps({ triggerTrap: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(fireActionFinished(w.combat, goblin, boom)).resolves.toEqual({ fired: [] });
    expect((await fireActionFinished(w.combat, goblin, { ...deps, executionResult: { text: "Strides" } })).fired).toHaveLength(1);
  });

  it("actionWasPerformed: a Strike or Stride result (no performed key) counts; skipped, performed:false and nothing do not", () => {
    expect(actionWasPerformed({ performed: true })).toBe(true);
    expect(actionWasPerformed({ outcome: "success" })).toBe(true);
    expect([actionWasPerformed({ performed: false }), actionWasPerformed({ skipped: "out of reach" }), actionWasPerformed(null), actionWasPerformed(undefined)]).toEqual([false, false, false, false]);
  });
});

describe("#3446 a player character's action: a GM button, never an automatic dart", () => {
  const pc = () => creature("t-pc", 300, 200, { type: "character", name: "Valeros" });
  const msg = (type, extra = {}) => ({ speaker: { scene: "scene", token: "t-pc" }, flags: { pf2e: { context: { type }, ...extra } } });
  function setup(pcCombatant = pc()) {
    const w = world({ others: [pcCombatant] });
    const tokens = new FakeCollection();
    tokens.set("t-pc", { ...pcCombatant.token, id: "t-pc", actor: pcCombatant.actor });
    w.combat.scene.tokens = tokens;
    const post = vi.fn();
    const deps = baseDeps({ post, getScene: () => w.combat.scene, isPartyActor: (a) => a.type === "character", moduleCombatOn: () => w.combat });
    return { w, post, deps };
  }

  it("classifies action-use messages (attack roll, spell cast, skill check, action card) yes and damage and save rolls no", () => {
    for (const t of ["attack-roll", "spell-attack-roll", "spell-cast", "skill-check", "action"]) expect(isActionUseMessage(msg(t)), t).toBe(true);
    for (const t of ["damage-roll", "saving-throw", "flat-check"]) expect(isActionUseMessage(msg(t)), t).toBe(false);
    expect(isActionUseMessage({ flags: { pf2e: { origin: { type: "spell" } } } })).toBe(true);
    expect(isActionUseMessage({ flags: {} })).toBe(false);
  });

  it("an action message whispers the one-click button and fires nothing", async () => {
    const { post, deps } = setup();
    await onActionMessage(msg("attack-roll"), deps);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/<button[^>]*data-pf2edc-barrage/);
    expect(post.mock.calls[0][0]).toMatch(/Valeros/);
    expect(post.mock.calls[0][1]["pf2e-dungeon-crawl"].barrageCard).toMatchObject({ sceneId: "scene", tokenId: "t-pc", used: false });
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });

  it("a damage roll or a save roll whispers nothing", async () => {
    const { post, deps } = setup();
    await onActionMessage(msg("damage-roll"), deps);
    await onActionMessage(msg("saving-throw"), deps);
    expect(post).not.toHaveBeenCalled();
  });

  it("no whisper for a PC outside the gallery, for a non-party creature, for the player's own client, or with no combat", async () => {
    const out = setup(creature("t-pc", 1500, 200, { type: "character", name: "Valeros" }));
    await onActionMessage(msg("attack-roll"), out.deps);
    const npc = setup(creature("t-pc", 300, 200, { type: "npc" }));
    await onActionMessage(msg("attack-roll"), npc.deps);
    const player = setup();
    await onActionMessage(msg("attack-roll"), { ...player.deps, isGM: () => false });
    const none = setup();
    await onActionMessage(msg("attack-roll"), { ...none.deps, moduleCombatOn: () => null });
    for (const s of [out, npc, player, none]) expect(s.post).not.toHaveBeenCalled();
  });

  it("clicking the button fires the dart once and marks the card used; a used card or a player's client gets a disabled button", async () => {
    const { w, deps } = setup();
    const button = { disabled: false, listeners: {}, addEventListener(e, fn) { this.listeners[e] = fn; } };
    const html = [{ querySelector: () => button }];
    const message = { flags: { "pf2e-dungeon-crawl": { barrageCard: { sceneId: "scene", tokenId: "t-pc", used: false } } }, setFlag: vi.fn() };
    bindBarrageButton(message, html, deps);
    expect(button.disabled).toBe(false);
    await button.listeners.click({ preventDefault() {} });
    expect(deps.triggerTrap).toHaveBeenCalledTimes(1);
    expect(deps.triggerTrap.mock.calls[0][1].actor).toBe(w.combat.combatants[1].actor);
    expect(message.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "barrageCard", expect.objectContaining({ used: true }));
    const used = { disabled: false, addEventListener: vi.fn() };
    bindBarrageButton({ flags: { "pf2e-dungeon-crawl": { barrageCard: { sceneId: "scene", tokenId: "t-pc", used: true } } } }, [{ querySelector: () => used }], deps);
    expect(used.disabled).toBe(true);
    const mine = { disabled: false, addEventListener: vi.fn() };
    bindBarrageButton(message, [{ querySelector: () => mine }], { ...deps, isGM: () => false });
    expect(mine.disabled).toBe(true);
    expect(mine.addEventListener).not.toHaveBeenCalled();
  });

  it("installHazardActionTrigger registers the two chat hooks", () => {
    const on = vi.fn();
    installHazardActionTrigger({ Hooks: { on } });
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createChatMessage", "renderChatMessageHTML"]);
  });
});

describe("#3446 Flesset Poison starts on a hit (a hazard Strike's attackEffects reach the afflictions table only through triggerHazardStrike)", () => {
  function victim() {
    const items = [];
    const actor = {
      id: "a-v", name: "Valeros", type: "character", uuid: "Actor.v", items, system: { attributes: { immunities: [] } },
      get itemTypes() { return { effect: items.filter((i) => i.type === "effect") }; },
      createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const e = { id: `e${items.length}`, name: d.name, type: "effect", flags: structuredClone(d.flags), system: structuredClone(d.system), update: vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) { if (k === "name") e.name = v; else if (k.startsWith("flags.")) { const [, m, key] = k.split("."); e.flags[m] ??= {}; e.flags[m][key] = structuredClone(v); } } }) }; items.push(e); return e; })),
      deleteEmbeddedDocuments: vi.fn(),
    };
    return { id: "c-v", tokenId: "t-v", actorId: actor.id, name: "Valeros", actor, token: { id: "t-v", ...tokenAt("t-v", 300, 200) } };
  }
  const afflictionDeps = (degree) => ({
    table: AFFLICTIONS, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => degree), applyCondition: vi.fn(async () => true), removeCondition: vi.fn(),
    applyDamage: vi.fn(), post: vi.fn(), whisper: vi.fn(),
  });
  async function hit(outcome, degree) {
    const hazard = gallery();
    const v = victim();
    const afflictions = afflictionDeps(degree);
    const whisper = vi.fn();
    const out = await triggerHazardStrike(hazard, { actor: v.actor, token: v.token }, { combat: { combatants: [v] }, hazardToken: tokenAt("t-gallery", 800, 100) }, { triggerTrap: async () => outcome, afflictions: async () => afflictions, whisper });
    return { out, afflictions, whisper, v };
  }

  it("a hit and a FAILED Fortitude save (DC 22) starts stage 1: Clumsy 1 and 1d6 poison", async () => {
    const { out, afflictions, v } = await hit("success", "failure");
    expect(out).toBe("success");
    expect(afflictions.rollSave).toHaveBeenCalledTimes(1);
    expect(afflictions.rollSave.mock.calls[0][1]).toMatchObject({ slug: "flesset-poison", save: { type: "fortitude", dc: 22 } });
    expect(afflictions.applyCondition.mock.calls.map((c) => c[1])).toEqual([{ slug: "clumsy", value: 1, durationSeconds: null }]);
    expect(afflictions.applyDamage.mock.calls.map((c) => c[1])).toEqual([{ formula: "1d6", type: "poison" }]);
    expect(v.actor.items[0].name).toBe("Flesset Poison (Stage 1)");
  });

  it("a critical failure starts at stage 2 (Clumsy 2, 2d6)", async () => {
    const { afflictions } = await hit("criticalSuccess", "criticalFailure");
    expect(afflictions.applyCondition.mock.calls.map((c) => c[1].value)).toEqual([2]);
    expect(afflictions.applyDamage.mock.calls.map((c) => c[1].formula)).toEqual(["2d6"]);
  });

  it("a passed save resists it; a miss and a missing outcome start nothing", async () => {
    const ok = await hit("success", "success");
    expect(ok.afflictions.applyCondition).not.toHaveBeenCalled();
    for (const o of ["failure", "criticalFailure", null]) {
      const m = await hit(o, "failure");
      expect(m.afflictions.rollSave).not.toHaveBeenCalled();
    }
  });

  it("with no afflictions core wired, or the victim not in the combat, the GM is told to apply it by hand", async () => {
    const hazard = gallery();
    const v = victim();
    const whisper = vi.fn();
    await triggerHazardStrike(hazard, { actor: v.actor, token: v.token }, { combat: { combatants: [v] } }, { triggerTrap: async () => "success", whisper });
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toMatch(/flesset-poison/);
    const whisper2 = vi.fn();
    await triggerHazardStrike(hazard, { actor: v.actor, token: v.token }, { combat: { combatants: [] } }, { triggerTrap: async () => "success", afflictions: async () => afflictionDeps("failure"), whisper: whisper2 });
    expect(whisper2).toHaveBeenCalledTimes(1);
  });

  it("end to end: Continuous Barrage's hit starts Flesset Poison on the creature", async () => {
    const v = victim();
    const w = world({ others: [{ ...v, flags: {}, isDefeated: false, token: { ...v.token, actor: v.actor } }] });
    const afflictions = afflictionDeps("failure");
    const deps = baseDeps({ triggerTrap: async () => "success", afflictions: async () => afflictions });
    const out = await fireActionFinished(w.combat, w.combat.combatants[1], deps);
    expect(out.fired).toHaveLength(1);
    expect(afflictions.applyCondition).toHaveBeenCalledTimes(1);
  });

  it("barrageSources lists the entry and the hazard combatant for a creature in the room", () => {
    const g = creature("t-g", 200, 200);
    const w = world({ others: [g] });
    expect(barrageSources(w.combat, g, { table: TABLE }).map((s) => s.entry.key)).toEqual(["continuous-barrage"]);
  });
});

// The seams stay wired: one wrapped call line in the frozen combat-leaves-2.mjs (#2388), the install and the afflictions core in module.mjs, the routine's darts through the same wrapper.
describe("#3446 wiring", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("recordAgentAction fires it after the record, wrapped so a failure never reaches the turn; dungeon-combat.mjs only hands over its afflictions deps", () => {
    const s = src("combat-leaves-2.mjs");
    expect(s).toMatch(/import \{ fireActionFinished \} from "\.\/hazard-action-trigger\.mjs";/);
    expect(s).toMatch(/await renderAgentTurnCard\(combat, combatant\.id, round\);\n  try \{ await fireActionFinished\(combat, combatant, \{ executionResult, candidate \}\); \} catch \{/);
    expect(src("dungeon-combat.mjs")).toMatch(/export const HAZARD_AFFLICTION_CORE = Object\.freeze\(\{ afflictions: afflictionDeps \}\);/);
  });
  it("module.mjs installs the chat hooks and hands the afflictions deps over; the routine's trigger goes through triggerHazardStrike", () => {
    const s = src("module.mjs");
    expect(s).toMatch(/setHazardAfflictionCore\(HAZARD_AFFLICTION_CORE\.afflictions\);/);
    expect(s).toMatch(/\ninstallHazardActionTrigger\(\);/);
    expect(src("hazard-turn-runtime.mjs")).toMatch(/triggerHazardStrike\(hazardActor, target, d\)/);
  });
  it("the module never imports dungeon-combat.mjs and imports no name twice", () => {
    const s = src("hazard-action-trigger.mjs");
    expect(s).not.toMatch(/^import .*dungeon-combat/m);
    const names = [...s.matchAll(/^import \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim()));
    expect(new Set(names).size).toBe(names.length);
  });
});
