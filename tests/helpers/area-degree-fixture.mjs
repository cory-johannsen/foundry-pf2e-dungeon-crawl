// #2846 (live fix): Zogototaru's Thrash through the REAL turn builder. The actor and item come from the REAL pf2e 8.7.2 pack file
// (tools/lib/pf2e-data-dir.mjs: a missing or wrong-version checkout fails loudly). The pack's Zogototaru is a `hazard` actor (a complex
// hazard), NOT an `npc`; the plain shape below keeps an `npc` actor to prove the gate is not hazard-only.
//
// Live shapes: `combat.combatants` is a Foundry Collection (a Map iterating its values); an action item's `slug` is set on a prepared item
// (null in the pack) and `item.traits` is a Set next to `system.traits.value` (an Array); `actor.items` is a Collection and
// `actor.itemTypes.action` an Array; a hazard's `system.attributes.hp` is an object with `value`/`max`.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID, G } from "./feat-execution-fixture.mjs";
import { Collection } from "./consume-soul-fixture.mjs";

export { turnState, MODULE_ID, G };

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
export const ZOGOTOTARU = JSON.parse(readFileSync(`${check.packsDir}/sky-kings-tomb-bestiary/book-3-heavy-is-the-crown/zogototaru.json`, "utf8"));
export const THRASH_HASH = "07c98cd5592cb7";
export const packItem = (name) => structuredClone(ZOGOTOTARU.items.find((i) => i.name === name));

const DEGREE_NAMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** A scene whose created cone templates are real shapes: 90 degrees, `distance` feet (5 ft = one cell). */
function installScene(combat) {
  const templates = new Map();
  Object.assign(combat.scene, {
    id: "s",
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => { const id = `t${templates.size + i}`; templates.set(id, d); return { id }; })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  });
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.canvas = {
    templates: { get: (id) => {
      const d = templates.get(id);
      if (!d) return undefined;
      const reach = (d.distance / 5) * G;
      return { shape: { contains: (dx, dy) => {
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const delta = Math.abs(((angle - d.direction + 540) % 360) - 180);
        return Math.hypot(dx, dy) <= reach && delta <= d.angle / 2;
      } } };
    } },
  };
}

/**
 * Zogototaru (`zog`, agent, acting, at gx 0 gy 1) and creatures at `foes: [{ id, gx, gy = 1, type }]`, `allies` likewise (disposition -1).
 * `actorType`: "hazard" (the pack's real type, default) or "npc". `live` switches to the live shapes. `degrees`: foe id -> degreeOfSuccess (0..3).
 */
export function thrashSetup({ live = false, actorType = "hazard", actions = 3, foes = [{ id: "e1", gx: 2 }, { id: "e2", gx: 3 }], allies = [], picks = [], item: itemOver, extraActions = [] } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  const state = { degrees: {}, damage: [] };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 20; return this; }
    async toMessage() {}
  }];

  const item = { ...packItem("Thrash"), id: "thrash", uuid: "Actor.zog.Item.thrash", slug: null };
  if (live) { item.slug = "thrash"; item.traits = new Set(item.system.traits.value); }
  if (itemOver) itemOver(item);
  item.update = vi.fn(async () => {});
  item.toMessage = vi.fn(async () => {});
  const roar = { ...packItem("Roar"), id: "roar", uuid: "Actor.zog.Item.roar", slug: live ? "roar" : null };

  const extras = extraActions.map((a, i) => ({ ...a, id: `extra${i}`, uuid: `Actor.zog.Item.extra${i}`, slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }));
  const zog = makeCombatant({ id: "zog", gx: 0, gy: 1, disposition: -1, type: actorType, action: [item, roar, ...extras] });
  zog.name = "Zogototaru";
  zog.initiative = 20;
  zog.actor.name = "Zogototaru";
  zog.actor.items = live ? new Collection([item, roar, ...extras]) : [item, roar, ...extras];
  zog.actor.system.attributes = { hp: { value: 300, max: 300, temp: 0 } };
  zog.actor.system.details = { level: { value: 17 } };

  const mk = (f, disposition, type) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition, type });
    c.initiative = 5;
    c.name = f.id;
    const a = c.actor;
    a.name = f.id;
    a.system.attributes = { hp: { value: 100, max: 100, temp: 0 }, weaknesses: [], resistances: [], immunities: [] };
    if (live) a.traits = new Set();
    const conds = new Map();
    a.getCondition = (slug) => conds.get(slug) ?? null;
    a.increaseCondition = vi.fn(async (slug, { value = 1 } = {}) => { const cc = conds.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; cc.value += value; conds.set(slug, cc); return cc; });
    a.toggleStatusEffect = vi.fn(async (slug, { active } = {}) => { if (active) conds.set(slug, { slug, value: null, system: {} }); });
    a.applyDamage = vi.fn(async ({ damage }) => { state.damage.push({ id: f.id, formula: damage.formula }); });
    a.update = vi.fn(async () => {});
    a.getRollData = () => ({});
    a.saves = { reflex: { dc: { value: 20 }, roll: vi.fn(async () => {
      const outcome = DEGREE_NAMES[state.degrees[f.id] ?? 2];
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: state.degrees[f.id] ?? 2 };
    }) } };
    return c;
  };
  const foeCs = foes.map((f) => mk(f, 1, f.type ?? "character"));
  const allyCs = allies.map((f) => mk(f, -1, f.type ?? "npc"));
  const combat = makeCombat(zog, [...foeCs, ...allyCs], { picks, actionsRemaining: actions, width: 30 });
  const everyone = [zog, ...foeCs, ...allyCs];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  installScene(combat);
  return { combat, zog, item, foes: foeCs, allies: allyCs, state, who: (id) => everyone.find((c) => c.id === id) };
}

/** Persists `pick` and returns the pending turn (the real builder). */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}
export const thrashPick = (targetId = "e1") => ({ type: "npcSelf", slug: "thrash", targetId, rationale: "thrash" });

/** A real pack action item by actor file (relative to the packs dir) and item name. */
export const realAction = (rel, name) => structuredClone(JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === name));
