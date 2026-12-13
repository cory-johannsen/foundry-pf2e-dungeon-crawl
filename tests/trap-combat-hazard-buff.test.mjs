// #1966: a strike trap that fires inside a Catchy Slogan window rolls with the effect's +1 status bonus; after the sweep it does not.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { triggerTrap } from "../scripts/trap-combat.mjs";
import { applyHazardBuff, hazardBuffSource, sweepExpiredHazardBuffs } from "../scripts/hazard-buffs.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const EFFECT = {
  _id: "wFpKEx9KSjoVg9xq", name: "Effect: Catchy Slogan", type: "effect",
  system: { duration: { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 }, rules: [{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }], start: { initiative: null, value: 0 } },
};

/**
 * A hazard actor that mimics pf2e 8.7.2's HazardPF2e: `system.actions` is re-derived from the actor's effects each time
 * it is read (pf2e re-runs prepareDerivedData when an effect is created or deleted), so a FlatModifier on `attack` /
 * `damage` shows up in the Strike statistic's modifiers exactly while the effect is on the actor.
 */
function hazard() {
  const effects = [];
  const rolled = { attack: [], damage: [] };
  const bonus = (domain) => effects.flatMap((e) => e.system.rules).filter((r) => r.key === "FlatModifier" && r.selector.includes(domain)).reduce((n, r) => n + r.value, 0);
  const actor = {
    id: "h1", type: "hazard", name: "Spear Trap", items: [], itemTypes: { effect: effects },
    getFlag: () => undefined,
    get system() {
      return { actions: [{
        type: "strike", ready: true,
        variants: [{ roll: vi.fn(async () => { rolled.attack.push(bonus("attack")); }) }],
        damage: vi.fn(async () => { rolled.damage.push(bonus("damage")); return { total: 7 }; }),
        critical: vi.fn(async () => { rolled.damage.push(bonus("damage")); return { total: 14 }; }),
      }] };
    },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const doc = { ...d, id: `e${effects.length}`, delete: vi.fn(async () => effects.splice(effects.indexOf(doc), 1)) }; effects.push(doc); return doc; })),
  };
  return { actor, effects, rolled };
}

beforeEach(() => {
  globalThis.game = {
    user: { update: vi.fn(async () => {}), flags: {} },
    messages: { contents: [{ flags: { pf2e: { context: { outcome: "success" } } } }] },
    time: { worldTime: 1000 },
  };
});

const victim = () => ({ actor: { applyDamage: vi.fn(async () => {}) }, token: { id: "t" } });

describe("a trap firing inside the Catchy Slogan window (#1966)", () => {
  it("rolls its attack and damage with the +1 status bonus", async () => {
    const h = hazard();
    await applyHazardBuff(h.actor, hazardBuffSource(EFFECT, { worldTime: 1000 }));
    await triggerTrap(h.actor, victim());
    expect(h.rolled).toEqual({ attack: [1], damage: [1] });
  });

  it("a trap with no effect rolls without it", async () => {
    const h = hazard();
    await triggerTrap(h.actor, victim());
    expect(h.rolled).toEqual({ attack: [0], damage: [0] });
  });

  it("the same trap after the 6 seconds and the sweep rolls without the bonus, whether or not it fired meanwhile", async () => {
    const h = hazard();
    await applyHazardBuff(h.actor, hazardBuffSource(EFFECT, { worldTime: 1000 }));
    const scene = { tokens: [{ id: "tok", x: 0, y: 0, width: 1, height: 1, actor: h.actor }] };
    expect(await sweepExpiredHazardBuffs(scene, 1005)).toBe(0);
    expect(await sweepExpiredHazardBuffs(scene, 1006)).toBe(1);
    expect(h.effects).toHaveLength(0);
    await triggerTrap(h.actor, victim());
    expect(h.rolled).toEqual({ attack: [0], damage: [0] });
  });

  it("the effect it carries is the pack's, flagged with this module's hazardBuff clock", async () => {
    const h = hazard();
    await applyHazardBuff(h.actor, hazardBuffSource(EFFECT, { worldTime: 1000 }));
    expect(h.effects[0].flags[MODULE_ID].hazardBuff.expiresAtWorldTime).toBe(1006);
  });
});
