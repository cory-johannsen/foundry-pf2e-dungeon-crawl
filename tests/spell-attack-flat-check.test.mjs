// #4081: castAttackSpellAndApplyRoll (the module's spell attack roll, used by the AI) never rolled the flat check a concealed (DC 5) or hidden (DC 11)
// target requires. Pack text (pf2e 8.7.2 conditions): Concealed "must succeed at a flat check (DC 5) when targeting you with an attack, spell, or other
// effect. If the check fails, you aren't affected. Area effects aren't subject to this flat check."; Hidden: "must succeed at a flat check (DC 11) when
// targeting you with an attack, spell, or other effect or it fails to affect you." Same helper and behaviour as the Strike and the single blast
// (lightFlatCheckMisses): the check comes BEFORE the attack roll, a miss spends the action (the cast already happened) and rolls nothing.
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "clear") }));
import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { castAttackSpellAndApplyRoll } from "../scripts/dungeon-combat.mjs";

let flatTotal;
let log;
function install() {
  log = [];
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: async (d) => { log.push(["chat", d.content]); }, getWhisperRecipients: () => [] };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { log.push(["flat"]); this.total = flatTotal; return this; }
    async toMessage() {}
  };
  globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, packs: { get: () => undefined }, settings: { get: () => undefined } };
}
const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
function scene({ outcome = "success", damageType = "cold" } = {}) {
  const applied = [];
  const spell = {
    id: "spell1", name: "Ray of Frost", system: { damage: { d1: { type: damageType } } },
    rollAttack: async () => { log.push(["attack"]); game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [d20(12)] }); },
    rollDamage: async () => { log.push(["damage"]); const r = { total: 5 }; r.alter = async () => r; return r; },
  };
  const entry = { id: "entry1", cast: async () => { log.push(["cast"]); }, spells: { contents: [spell] } };
  // live shape: a Combatant carries its Combat as `combat`, an actor and a token; the spell list is a Collection-like `.contents`
  const combat = { id: "c1", scene: { grid: { size: 100, distance: 5 } } };
  const combatant = { id: "caster", name: "Kineticist", combat, token: { id: "t1" }, actor: { type: "character", spellcasting: { contents: [entry] } } };
  const target = { id: "foe", name: "Shade", token: { id: "t2" }, actor: { attributes: { immunities: [] }, applyDamage: async (a) => { applied.push(a); } } };
  return { combatant, target, applied, spell };
}
const order = () => log.map((l) => l[0]);
beforeEach(() => { install(); flatTotal = 20; visibilityBetween.mockReset(); visibilityBetween.mockReturnValue("clear"); });

describe("a concealed target (DC 5)", () => {
  it("a failed flat check (4) casts, rolls NO attack, deals no damage, and says it was a spell attack", async () => {
    visibilityBetween.mockReturnValue("concealed"); flatTotal = 4;
    const s = scene();
    const out = await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1");
    expect(out).toBe("failure");
    expect(order()).toEqual(["cast", "flat", "chat"]);
    expect(s.applied).toEqual([]);
    expect(visibilityBetween).toHaveBeenCalledWith(s.combatant.combat, s.combatant.token, s.target.token); // the combatant's own combat and the two tokens
    expect(log.at(-1)[1]).toMatch(/spell attack/i);
    expect(log.at(-1)[1]).not.toMatch(/Strike/);
    expect(log.at(-1)[1]).toMatch(/DC 5/);
  });
  it("a passed flat check (5) rolls the attack and applies the damage as before; the check came after the cast and before the attack", async () => {
    visibilityBetween.mockReturnValue("concealed"); flatTotal = 5;
    const s = scene();
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("success");
    expect(order()).toEqual(["cast", "flat", "attack", "damage"]);
    expect(s.applied).toHaveLength(1);
  });
});

describe("a hidden target (DC 11)", () => {
  it("10 fails: no attack, no damage", async () => {
    visibilityBetween.mockReturnValue("hidden"); flatTotal = 10;
    const s = scene();
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("failure");
    expect(order()).toEqual(["cast", "flat", "chat"]);
    expect(log.at(-1)[1]).toMatch(/DC 11/);
    expect(s.applied).toEqual([]);
  });
  it("11 passes", async () => {
    visibilityBetween.mockReturnValue("hidden"); flatTotal = 11;
    const s = scene();
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("success");
    expect(order()).toEqual(["cast", "flat", "attack", "damage"]);
  });
});

describe("a clear target", () => {
  it("rolls no flat check: exactly the old behaviour", async () => {
    flatTotal = 1;
    const s = scene();
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("success");
    expect(order()).toEqual(["cast", "attack", "damage"]);
  });
});

describe("resilience", () => {
  it("a combatant with no combat (the old fixtures' shape) reads the target as clear and rolls the attack", async () => {
    const s = scene();
    delete s.combatant.combat;
    visibilityBetween.mockReturnValue("clear");
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("success");
  });
  it("a flat roll that cannot be made lets the attack proceed (the shared helper's fail-open, whispered to the GM)", async () => {
    visibilityBetween.mockReturnValue("hidden");
    globalThis.Roll = class { constructor() {} async evaluate() { throw new Error("no dice"); } };
    const s = scene();
    expect(await castAttackSpellAndApplyRoll(s.combatant, s.target, "spell1", "entry1")).toBe("success");
  });
});
