import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { installCaster } from "./helpers/reaction-wiring-stubs.mjs";
import { Collection } from "./helpers/pf2e-statistics.mjs";
import { GUARDIAN_BOND } from "./helpers/guardian-world.mjs";

// #2360: the AI's real area casts (getPendingAgentTurn -> applyAgentDecision -> castAreaSpellAndApplySaves /
// castTierScalingAreaSpellAndApplySaves) with REAL pf2e 8.7.2 pack spells: a host in the burst brings its hidden bonded
// guardian, which rolls its own save and takes the damage; a host outside does not. The board follows
// dungeon-combat-spell-region.test.mjs (live-shaped Regions and templates).
const data = checkPf2eDataDir();
const sluggify = (s) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function realFireball() {
  requirePf2eDataDir();
  const json = JSON.parse(readFileSync(`${data.packsDir}/spells/spells/rank-3/fireball.json`, "utf8"));
  return spellOf(json.name, structuredClone(json.system), 3);
}
function forceRain() {
  requirePf2eDataDir();
  const json = JSON.parse(readFileSync(`${data.packsDir}/spells/spells/rank-4/force-rain.json`, "utf8"));
  return spellOf(json.name, structuredClone(json.system), 4);
}
function incendiaryAura() {
  requirePf2eDataDir();
  const json = JSON.parse(readFileSync(`${data.packsDir}/spells/focus/incendiary-aura.json`, "utf8"));
  const desc = "<p>If you use 1 action to cast the spell, you create a 10 feet emanation and each creature takes 1d6 fire damage.</p><p>If you use 2 actions to cast the spell, you create a 20 feet emanation and each creature takes 2d6 fire damage.</p>";
  const overlay = { time: { value: "1 to 3" }, defense: { save: { statistic: "reflex", basic: true } }, damage: { d1: { formula: "1d6", type: "fire", kinds: ["damage"] } }, description: { value: desc } };
  return spellOf(json.name, { ...structuredClone(json.system), ...overlay }, 2);
}
function spellOf(name, system, rank) {
  const slug = sluggify(name);
  return {
    id: "sp1", name, slug, type: "spell", system,
    rollDamage: vi.fn(async () => ({ total: 10, alter: async (m) => ({ total: 10 * m }) })),
    getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [`origin:item:slug:${slug}`], castRank: rank, variant: null }),
  };
}

function installScene(scene) {
  const contents = [];
  scene.regions = Object.assign(contents, { contents, get: (id) => contents.find((r) => r.id === id) });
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
    return docs.map((d) => {
      const shape = d.shapes[0];
      const r = shape.radius ?? 0;
      const reg = {
        id: `reg${contents.length + 1}`, name: d.name, flags: structuredClone(d.flags), shapes: d.shapes, behaviors: { size: 0, contents: [] },
        bounds: { x: (shape.x ?? 0) - r, y: (shape.y ?? 0) - r, width: 2 * r, height: 2 * r },
        testPoint: ({ x, y }) => Math.hypot(x - (shape.x ?? 0), y - (shape.y ?? 0)) <= r,
        getFlag: (m, k) => d.flags?.[m]?.[k],
      };
      contents.push(reg);
      return reg;
    });
  });
}

/** An AI caster, a host foe `hostGx` squares away and the host's hidden bonded guardian combatant on the same square. */
function board(spell, { hostGx = 3, bystanders: bystanderGxs = [] } = {}) {
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 24 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "npc", actions: [makeStrike(makeWeapon({ id: "w", slug: "claw" }))] });
  attacker.actor.spellcasting = { contents: [entry] };
  attacker.actor.level = 9;
  attacker.actor.getActiveTokens = () => [{}];
  const foe = (id) => {
    const c = makeCombatant({ id, gx: hostGx, gy: 1, disposition: 1 });
    const save = () => ({ roll: vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) });
    Object.assign(c.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
    c.actor.saves = { reflex: save(), fortitude: save(), will: save() };
    c.actor.applyDamage = vi.fn(async () => {});
    c.toggleDefeated = vi.fn(async () => {});
    c.token.id = `t-${id}`; c.tokenId = c.token.id; c.token.actor = c.actor; c.token.hidden = false;
    const flags = {};
    c.actor.getFlag = (m, k) => (m === MODULE_ID ? flags[k] : undefined);
    c.setBond = (v) => { flags.bond = v; };
    return c;
  };
  const host = foe("host");
  const guardian = foe("guard");
  guardian.setBond(GUARDIAN_BOND("t-host"));
  guardian.token.hidden = true;
  const bystanders = bystanderGxs.map((gx, i) => { const b = foe(`by${i}`); b.token.x = gx * G; b.token.y = G; return b; });
  const members = [attacker, host, guardian, ...bystanders];
  const combat = makeCombat(attacker, members.slice(1), { picks: [] });
  combat.turns = members;
  combat.combatants = new Collection(members.map((c) => [c.id, c]));
  for (const c of members) { c.parent = combat; c.combat = combat; c.token.parent = combat.scene; }
  combat.scene.tokens = new Collection(members.map((c) => [c.token.id, c.token]));
  combat.scene.grid = { size: G, distance: 5 };
  combat.scene.height = 5 * G;
  installScene(combat.scene);
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.scenes = { viewed: combat.scene };
  return { attacker, host, guardian, bystanders, combat, entry };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  installCaster({ dc: 24, level: 2 });
});
afterEach(() => vi.restoreAllMocks());

describe.skipIf(data.missing)("an AI area spell over a bonded host reaches its guardian too (#2360)", () => {
  it("Fireball (a castArea candidate): the candidate names the guardian and the guardian rolls its own Reflex save and takes the damage", async () => {
    const w = board(realFireball());
    const pending = await getPendingAgentTurn(w.combat);
    const candidate = pending.candidates.find((c) => c.type === "castArea");
    expect(candidate, "a castArea candidate").toBeTruthy();
    expect(candidate.affectedIds).toEqual(["host", "guard"]);
    await applyAgentDecision(w.combat, "atk", candidate.id, "r");
    expect(w.host.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.applyDamage).toHaveBeenCalled();
  });
  it("Fireball with the host OUTSIDE the burst: only the bystanders in it are targets, and the guardian rolls nothing", async () => {
    const w = board(realFireball(), { hostGx: 20, bystanders: [2, 2, 2] });
    const pending = await getPendingAgentTurn(w.combat);
    const candidate = pending.candidates.find((c) => c.type === "castArea");
    expect(candidate.affectedIds).toEqual(["by0", "by1", "by2"]);
    await applyAgentDecision(w.combat, "atk", candidate.id, "r");
    for (const b of w.bystanders) expect(b.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.host.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(w.guardian.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("Incendiary Aura's 2-action tier (a castAreaTier candidate) takes the guardian along with the host", async () => {
    const w = board(incendiaryAura(), { hostGx: 1 });
    const pending = await getPendingAgentTurn(w.combat);
    const two = pending.candidates.find((c) => c.type === "castAreaTier" && c.cost === 2);
    expect(two, "a 2-action tier candidate").toBeTruthy();
    expect(two.affectedIds).toEqual(["host", "guard"]);
    await applyAgentDecision(w.combat, "atk", two.id, "r");
    expect(w.guardian.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.host.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("Force Rain (real pack spell, a square area: the Chebyshev placement branch and the castAutoHitAreaTier executor) takes the guardian along with the host", async () => {
    const w = board(forceRain(), { hostGx: 1 });
    const pending = await getPendingAgentTurn(w.combat);
    const tiers = pending.candidates.filter((c) => c.type === "castAutoHitAreaTier");
    expect(tiers.length, "an auto-hit tier candidate is offered").toBeGreaterThan(0);
    const two = tiers.find((c) => c.affectedIds.includes("host"));
    expect(two.affectedIds).toEqual(["host", "guard"]);
    await applyAgentDecision(w.combat, "atk", two.id, "r");
    expect(w.guardian.actor.applyDamage).toHaveBeenCalled();
    expect(w.host.actor.applyDamage).toHaveBeenCalled();
  });
});
