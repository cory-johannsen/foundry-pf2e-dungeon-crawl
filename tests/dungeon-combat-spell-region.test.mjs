import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, castAreaSpellAndApplySaves, castTierScalingAreaSpellAndApplySaves } from "../scripts/dungeon-combat.mjs";
import { spellFireRegionSources } from "../scripts/fire-sources.mjs";
import { findMagicalDarknessAreasAt } from "../scripts/magical-darkness.mjs";
import { SPELL_REGION_FLAG } from "../scripts/spell-region.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { installCaster } from "./helpers/reaction-wiring-stubs.mjs";

// #2115: the AI's real cast path (getPendingAgentTurn -> applyAgentDecision -> castAreaSpellAndApplySaves /
// castTierScalingAreaSpellAndApplySaves) with real pf2e 8.7.2 pack spells places the Region, and the existing readers
// (spellFireRegionSources, findMagicalDarknessAreasAt) read it unchanged. Region fixtures take the live shape: the
// scene's `regions` is a collection with `.contents`/`.get`, each Region has `bounds` and `testPoint` methods, the
// origin flags are those of pf2e's placeRegionFromItem (checked read-only against Foundry 14.371 / pf2e 8.7.2).
const data = checkPf2eDataDir();
const sluggify = (s) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const PACK = {
  Darklight: "spells/focus/darklight.json",
  "Ash Cloud": "spells/spells/rank-2/ash-cloud.json",
  "Incendiary Fog": "spells/spells/rank-5/incendiary-fog.json",
  "Searing Rain": "spells/spells/rank-5/searing-rain.json",
  Fireball: "spells/spells/rank-3/fireball.json",
  Wildfire: "spells/focus/wildfire.json",
  Dehydrate: "spells/spells/rank-1/dehydrate.json",
  "Incendiary Aura": "spells/focus/incendiary-aura.json",
};

function realSpell(name, overlay = null, rank = 2) {
  requirePf2eDataDir();
  const json = JSON.parse(readFileSync(`${data.packsDir}/${PACK[name]}`, "utf8"));
  const system = { ...structuredClone(json.system), ...(overlay ?? {}) };
  const slug = sluggify(json.name);
  return {
    id: "sp1", name: json.name, slug, type: "spell", system,
    rollDamage: vi.fn(async () => ({ total: 10, alter: async (m) => ({ total: 10 * m }) })),
    getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [`origin:item:slug:${slug}`], castRank: rank, variant: null }),
  };
}

/** The scene's Region collection as the document holds it, with createEmbeddedDocuments storing live-shaped Regions. */
function installRegions(scene, { reject = false } = {}) {
  const contents = [];
  // A Foundry Collection has .contents, .get and the array-style filter/find/some; an Array carrying the first two has all of them.
  scene.regions = Object.assign(contents, { contents, get: (id) => contents.find((r) => r.id === id) });
  // The candidate builder lays hidden MeasuredTemplates (computeAreaPlacements) and reads canvas.templates for their shapes.
  const templates = new Map();
  globalThis.canvas = { templates: { get: (id) => templates.get(id) } };
  scene.deleteEmbeddedDocuments = vi.fn(async () => []);
  scene.createEmbeddedDocuments = vi.fn(async (name, docs) => {
    if (name === "MeasuredTemplate") {
      return docs.map((t, i) => {
        const id = `mt${templates.size}-${i}`;
        const radius = (t.distance / 5) * G;
        templates.set(id, { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= radius } });
        return { id };
      });
    }
    if (reject) throw new Error("permission denied");
    return docs.map((d) => {
      const shape = d.shapes[0];
      const r = shape.radius ?? 0;
      const reg = {
        id: `reg${contents.length + 1}`, name: d.name, flags: structuredClone(d.flags), shapes: d.shapes, behaviors: { size: 0, contents: [] },
        bounds: { x: (shape.x ?? shape.base?.x * G) - r, y: (shape.y ?? shape.base?.y * G) - r, width: 2 * r, height: 2 * r },
        testPoint: ({ x, y }) => Math.hypot(x - (shape.x ?? 0), y - (shape.y ?? 0)) <= r,
        getFlag: (m, k) => d.flags?.[m]?.[k],
      };
      contents.push(reg);
      return reg;
    });
  });
  return contents;
}

/** An AI caster with `spell` on a prepared-free innate entry, and one opponent `foeGx` squares away. */
function board(spell, { foeGx = 3, reject = false, isGM = true } = {}) {
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 24 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "npc", actions: [makeStrike(makeWeapon({ id: "w", slug: "claw" }))] });
  attacker.actor.spellcasting = { contents: [entry] };
  attacker.actor.level = 9;
  attacker.actor.getActiveTokens = () => [{}];
  const foe = makeCombatant({ id: "opp", gx: foeGx, gy: 1, disposition: 1 });
  const save = (outcome = "failure") => ({ roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); } });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foe.actor.saves = { reflex: save(), fortitude: save(), will: save() };
  foe.actor.applyDamage = vi.fn(async () => {});
  foe.toggleDefeated = vi.fn(async () => {});
  const combat = makeCombat(attacker, [foe], { picks: [] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  attacker.combat = combat;
  foe.combat = combat;
  combat.scene.grid = { size: G, distance: 5 };
  combat.scene.height = 5 * G;
  const regions = installRegions(combat.scene, { reject });
  globalThis.game.users = { activeGM: { isSelf: isGM } };
  globalThis.game.scenes = { viewed: combat.scene };
  return { attacker, foe, combat, entry, regions, scene: combat.scene };
}

/** The createEmbeddedDocuments calls that place a Region (the candidate builder's MeasuredTemplate calls are not). */
const regionCalls = (w) => w.scene.createEmbeddedDocuments.mock.calls.filter((c) => c[0] === "Region");

async function aiCasts(w, kind = "castArea") {
  const pending = await getPendingAgentTurn(w.combat);
  const candidate = pending.candidates.find((c) => c.type === kind);
  expect(candidate, `a ${kind} candidate is offered`).toBeTruthy();
  const result = await applyAgentDecision(w.combat, "atk", candidate.id, "r");
  return { candidate, result };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  installCaster({ dc: 24, level: 2 });
});
afterEach(() => vi.restoreAllMocks());

describe.skipIf(data.missing)("an AI area cast places a Region through the real path (#2115)", () => {
  it("Darklight (real pack item, burst 20 ft, 1 minute, darkness): one Region at the opponent, read by findMagicalDarknessAreasAt with rank and DC", async () => {
    const w = board(realSpell("Darklight"));
    const { candidate } = await aiCasts(w);
    expect(candidate).toMatchObject({ id: "castArea:darklight:opponent:opp", save: "fortitude", centerType: "opponent", centerId: "opp" });
    expect(w.entry.cast).toHaveBeenCalledOnce();
    expect(w.foe.actor.applyDamage).toHaveBeenCalled(); // the spell's own damage still lands
    expect(regionCalls(w)).toHaveLength(1);
    const [region] = w.regions;
    expect(region.shapes[0]).toMatchObject({ type: "circle", x: 3 * G + G / 2, y: 1 * G + G / 2, radius: 400 });
    expect(region.flags.pf2e.origin).toMatchObject({ name: "Darklight", slug: "darklight", type: "spell", castRank: 2, actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1" });
    expect(region.flags.pf2e.origin.traits).toContain("darkness");
    expect(region.flags.pf2e.areaShape).toBe("burst");
    expect(region.flags[MODULE_ID][SPELL_REGION_FLAG]).toMatchObject({ endsWithCombat: true, expiresAtWorldTime: 1060 });
    expect(findMagicalDarknessAreasAt(w.scene, { x: 3 * G + 60, y: 1 * G + 60 })).toEqual([expect.objectContaining({ id: "reg1", name: "Darklight", rank: 2, dc: 24 })]);
  });

  it.each([["Ash Cloud"], ["Incendiary Fog"], ["Searing Rain"]])("%s (real pack item, fire): one Region that spellFireRegionSources reads as a lit magical spellFire source, rank and DC resolved", async (name) => {
    const w = board(realSpell(name, null, 3));
    await aiCasts(w);
    expect(regionCalls(w)).toHaveLength(1);
    const sources = spellFireRegionSources(w.scene);
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ kind: "spellFire", regionId: "reg1", magical: true, lit: true, spellRank: 3, casterDc: 24 });
  });

  it("an emanation (Incendiary Aura's real area, duration and traits, made castable by a save and a damage row) is placed at the caster's own token", async () => {
    const overlay = { time: { value: "2" }, defense: { save: { statistic: "reflex", basic: true } }, damage: { d1: { formula: "2d6", type: "fire", kinds: ["damage"] } } };
    const w = board(realSpell("Incendiary Aura", overlay), { foeGx: 1 });
    await aiCasts(w);
    expect(w.regions.length).toBe(1);
    expect(w.regions[0].shapes[0]).toMatchObject({ type: "emanation", radius: 200, base: { type: "token", x: 0, y: 1 * G, width: 1, height: 1 } });
    expect(w.regions[0].flags.pf2e.areaShape).toBe("emanation");
  });

  it("an instant area (Fireball), a sustained one (Wildfire) and one whose area is instantaneous (Dehydrate) cast and place nothing", async () => {
    for (const name of ["Fireball", "Wildfire", "Dehydrate"]) {
      const w = board(realSpell(name));
      await aiCasts(w);
      expect(w.entry.cast, name).toHaveBeenCalledOnce();
      expect(w.foe.actor.applyDamage, name).toHaveBeenCalled();
      expect(regionCalls(w), name).toHaveLength(0);
      expect(w.regions.length, name).toBe(0);
    }
  });

  it("a Region that cannot be created never stops the spell: the damage is applied, the outcomes returned and one warning logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = board(realSpell("Darklight"), { reject: true });
    await aiCasts(w);
    expect(w.entry.cast).toHaveBeenCalledOnce();
    expect(w.foe.actor.applyDamage).toHaveBeenCalled();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("#2115"))).toHaveLength(1);
  });

  it("the executor called twice for the same cast places one Region; a client that is not the active GM places none", async () => {
    const w = board(realSpell("Darklight"));
    const targets = [w.foe];
    const centre = { centerType: "opponent", centerId: "opp" };
    await castAreaSpellAndApplySaves(w.attacker, targets, "sp1", "e1", "fortitude", centre);
    await castAreaSpellAndApplySaves(w.attacker, targets, "sp1", "e1", "fortitude", centre);
    expect(w.regions.length).toBe(1);
    expect(regionCalls(w)).toHaveLength(1);
    const notGm = board(realSpell("Darklight"), { isGM: false });
    await castAreaSpellAndApplySaves(notGm.attacker, [notGm.foe], "sp1", "e1", "fortitude", centre);
    expect(notGm.regions.length).toBe(0);
  });

  it("the tier-scaling executor places the Region at the chosen tier's radius, not the item's area (Incendiary Aura's real fields with a 1 to 3 action tier text)", async () => {
    const desc = "<p>If you use 1 action to cast the spell, you create a 10 feet emanation and each creature takes 1d6 fire damage.</p><p>If you use 2 actions to cast the spell, you create a 20 feet emanation and each creature takes 2d6 fire damage.</p>";
    const overlay = { time: { value: "1 to 3" }, defense: { save: { statistic: "reflex", basic: true } }, damage: { d1: { formula: "1d6", type: "fire", kinds: ["damage"] } }, description: { value: desc } };
    const w = board(realSpell("Incendiary Aura", overlay), { foeGx: 1 });
    const pending = await getPendingAgentTurn(w.combat);
    const two = pending.candidates.find((c) => c.type === "castAreaTier" && c.cost === 2);
    expect(two, "a 2-action tier candidate is offered").toBeTruthy();
    await applyAgentDecision(w.combat, "atk", two.id, "r");
    expect(w.regions.length).toBe(1);
    expect(w.regions[0].shapes[0]).toMatchObject({ type: "emanation", radius: 400 });
    // and the exported wrapper called directly for the 1-action tier of the same cast key space places at 200
    const w1 = board(realSpell("Incendiary Aura", overlay), { foeGx: 1 });
    await castTierScalingAreaSpellAndApplySaves(w1.attacker, [w1.foe], "sp1", "e1", "reflex", 1, { centerType: "self", centerId: null });
    expect(w1.regions[0].shapes[0]).toMatchObject({ radius: 200 });
  });
});
