import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyChargeExtraDamage } from "../scripts/npc-move-trailing.mjs";
import { setDamageReactionsCore } from "../scripts/damage-reactions.mjs";

// #4236 Tasks 3 and 4: every enemy ability damage path that was `pending-wire-4236` now goes through offerEnemyDamageReactions(combat, attacker, target, args).
// The executors need a whole combat to run, so the per-site pins read the source (like the other wiring pins) and one exported path is driven for real.
const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
const IMPORT = /import\s*\{[^}]*\boffer(EnemyDamageReactions)\b[^}]*\}\s*from\s*"\.\/damage-reactions\.mjs"/;

// file -> the argument heads each offer call is expected to carry (attacker, target) in source order
const WIRED = {
  "combat-npc-abilities.mjs": ["combatant.combat, combatant, target, {", "combat, combatant, victim, {", "combat, combatant, victim, args, undefined",  "combat, combatant, victim, args", "combat, combatant, target, {", "combat, combatant, target, {"],
  "combat-strike-executors.mjs": [
    "by.combat, by.combatant, target,", "combat, combatant, victim,", "combat, combatant, target,", "combat, combatant, target,", "combat, combatant, target,", "combat, combatant, target,",
    "combatant.combat, combatant, target,", "combatant.combat, combatant, target,", "combatant.combat, combatant, target,", "combat, combatant, target,", "combat, combatant, target,", "combat, combatant, victim,",
  ],
  "npc-area-degree-execute.mjs": ["combat, combatant, victim,"],
  "smoke-cone-execute.mjs": ["combat, source, target,"],
  "npc-strike-save-execute.mjs": ["combat, combatant, target,"],
  "npc-move-trailing.mjs": ["deps.by.combat, deps.by.combatant, target,"],
  "spellshape-extra-targets.mjs": ["combatant.combat, combatant, second,"],
  "combat-ability-reactions.mjs": ["by.combat, by.combatant, target,"],
};

describe("the wired damage paths offer enemy damage reactions (#4236)", () => {
  for (const [file, heads] of Object.entries(WIRED)) {
    it(`${file} imports the helper and has ${heads.length} offer call(s) with the attacker and the damaged target`, () => {
      const text = src(file);
      expect(text, "imports offerEnemyDamageReactions from ./damage-reactions.mjs").toMatch(IMPORT);
      const calls = [...text.matchAll(/offerEnemyDamageReactions\(([^\n]*)/g)].map((m) => m[1]).filter((a) => !/^combat, attacker, target, args/.test(a));
      const code = calls.filter((c) => !/^\s*$/.test(c));
      expect(code).toHaveLength(heads.length);
      heads.forEach((h, i) => expect(code[i].startsWith(h), `${file} offer #${i + 1}: ${code[i]}`).toBe(true));
    });
  }

  it("combat-three-ranged-strikes lets NPC reactors answer a creature's volley (allowNpc beside allowPlayers)", () => {
    expect(src("combat-three-ranged-strikes.mjs")).toMatch(/resolveAllyProtection\(combat, combatant, target, \{ allowNpc: true, allowPlayers: true, incomingDamage/);
  });

  it("no site is left pending and the persistent self-damage supplier is classified, not wired", () => {
    for (const f of Object.keys(WIRED)) expect(src(f)).not.toContain("pending-wire-4236");
    expect(src("combat-npc-abilities.mjs")).toMatch(/applyDamage\(\{ damage: roll\.total, token: c\.token \}\); \/\/ dmg-reaction: persistent/);
  });

  it("the two helpers that serve both an offered and a plain caller take the offered branch exactly when handed an attacker (`by`)", () => {
    expect(src("combat-strike-executors.mjs")).toMatch(/if \(by\) await offerEnemyDamageReactions\(by\.combat, by\.combatant, target, args\);[^\n]*\n\s*else await target\.actor\.applyDamage\(args\);/);
    expect(src("combat-ability-reactions.mjs")).toMatch(/if \(by\) await offerEnemyDamageReactions\(by\.combat, by\.combatant, target, \{ damage: roll, token: target\.token \}\);[^\n]*\n\s*else await target\.actor\.applyDamage\(\{ damage: roll, token: target\.token \}\);/);
    expect(src("combat-npc-abilities.mjs")).toMatch(/rollAndApplyDamage\(foe, `\$\{damage\}\[\$\{damageType\}\]`, `\$\{item\.name\}: \$\{name\}`, \{ combat, combatant \}, sharedRoll\)/);
  });
  it("the giant ant sting passes its army as the attacker to the affliction damage supplier", () => {
    expect(src("giant-ant-army.mjs")).toMatch(/afflictions\.applyDamage\(target, \{ formula: entry\.sting\.formula, type: entry\.sting\.type \}, \{ by: \{ combat, combatant: army \} \}\)/);
  });
});

describe("applyChargeExtraDamage: the charge rider goes through the reactions only when it is handed an attacker (#4236)", () => {
  class DamageRoll {
    constructor(f) { this.formula = f; this.total = 7; }
    async evaluate() { return this; }
    async alter() { return this; }
  }
  const mkTarget = () => ({ id: "t", isDefeated: false, token: { id: "tok" }, actor: { applyDamage: vi.fn(async () => {}), traits: new Set(), system: { attributes: {} } } });
  const mkAttacker = () => ({ id: "a" });
  let spy;
  beforeEach(() => {
    spy = { resolveAllyProtection: vi.fn(async () => ({ protector: "p" })), applyDamageWithProtection: vi.fn(async () => "done") };
    setDamageReactionsCore(spy);
  });
  afterEach(() => setDamageReactionsCore(null));

  it("with deps.by: the reactions are resolved for that attacker and the damage goes through them, not around them", async () => {
    const target = mkTarget();
    const combat = { id: "c" };
    const attacker = mkAttacker();
    const line = await applyChargeExtraDamage(target, { formula: "1d6", type: "piercing" }, "success", null, { DamageRoll, by: { combat, combatant: attacker } });
    expect(line).toBe("+7 extra damage");
    expect(spy.resolveAllyProtection).toHaveBeenCalledWith(combat, attacker, target, expect.objectContaining({ allowNpc: true, allowPlayers: true, incomingDamage: 7 }));
    expect(spy.applyDamageWithProtection).toHaveBeenCalledWith(target.actor, expect.objectContaining({ token: target.token, outcome: "success" }), { protector: "p" });
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("without deps.by: plain damage, the reactions are not asked (an extra with no known attacker)", async () => {
    const target = mkTarget();
    await applyChargeExtraDamage(target, { formula: "1d6", type: "piercing" }, "success", null, { DamageRoll });
    expect(spy.resolveAllyProtection).not.toHaveBeenCalled();
    expect(target.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a failing reaction step still applies the damage once", async () => {
    spy.resolveAllyProtection.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const target = mkTarget();
    await applyChargeExtraDamage(target, { formula: "1d6", type: "piercing" }, "success", null, { DamageRoll, by: { combat: { id: "c" }, combatant: mkAttacker() } });
    expect(target.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});
