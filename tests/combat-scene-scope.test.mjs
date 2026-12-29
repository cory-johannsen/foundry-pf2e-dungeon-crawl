// #4145: a hook that fires for an ACTOR (updateActor, createItem of a condition) must only resolve (and so delete) the combat of the actor's OWN scene.
// `findModuleCombatForActor(actorId)` returned the first module combat in the world that holds the actor id; a base actor (a creature the generator spawns on
// every scene, or a party character) sits in the combats of several scenes, so an actor change during one scene's generation could resolve another scene's combat.
// Live shape: Combat documents keyed by `scene`, combatants with actorId/tokenId, an unlinked token's `actor` is a synthetic actor sharing the base id.
import { describe, it, expect, beforeEach } from "vitest";
import { findModuleCombatForActor } from "../scripts/combat-leaves-2.mjs";

const MODULE = "pf2e-dungeon-crawl";
const mkCombat = (id, sceneId, members) => ({ id, scene: { id: sceneId }, getFlag: (_m, k) => (k === "encounterId" ? "enc" : undefined), combatants: members.map((m) => ({ id: `${id}-${m.token}`, actorId: m.actorId, tokenId: m.token, actor: m.actor })) });
const mkActor = (id, tokenId = null, sceneId = null) => ({ id, token: tokenId ? { id: tokenId, parent: { id: sceneId } } : null });
let world;
beforeEach(() => {
  world = { combats: [] };
  world.combats.find = Array.prototype.find;
  globalThis.game = { combats: Object.assign(world.combats, { contents: world.combats }), combat: null };
});

describe("#4145: the combat an actor hook resolves", () => {
  it("an unlinked token's synthetic actor resolves its own scene's combat, not an earlier scene's combat of the same base actor", () => {
    const a1 = mkActor("goblin", "tA", "sceneA");
    const b1 = mkActor("goblin", "tB", "sceneB");
    const combatA = mkCombat("cA", "sceneA", [{ actorId: "goblin", token: "tA", actor: a1 }]);
    const combatB = mkCombat("cB", "sceneB", [{ actorId: "goblin", token: "tB", actor: b1 }]);
    world.combats.push(combatA, combatB);
    expect(findModuleCombatForActor(b1)).toBe(combatB);
    expect(findModuleCombatForActor(a1)).toBe(combatA);
  });
  it("a party character in the combats of two scenes: the active combat's scene wins; with neither active nothing is resolved", () => {
    const pc = mkActor("pc");
    const combatA = mkCombat("cA", "sceneA", [{ actorId: "pc", token: "pA", actor: pc }]);
    const combatB = mkCombat("cB", "sceneB", [{ actorId: "pc", token: "pB", actor: pc }]);
    world.combats.push(combatA, combatB);
    expect(findModuleCombatForActor(pc)).toBeNull();
    game.combat = combatB;
    expect(findModuleCombatForActor(pc)).toBe(combatB);
  });
  it("an actor in exactly one module combat still finds it (a downed party character resolves its fight, #580)", () => {
    const pc = mkActor("pc");
    const combatA = mkCombat("cA", "sceneA", [{ actorId: "pc", token: "pA", actor: pc }]);
    world.combats.push(combatA);
    expect(findModuleCombatForActor(pc)).toBe(combatA);
    expect(findModuleCombatForActor(mkActor("nobody"))).toBeNull();
  });
});

// Guard: the module deletes a Combat document in exactly one place (resolveCombat, on the combat it was handed), and never deletes through a world-wide combat collection.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
describe("#4145: what deletes a combat", () => {
  const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
  const files = readdirSync(SCRIPTS, { recursive: true }).filter((f) => String(f).endsWith(".mjs"));
  const src = (f) => readFileSync(join(SCRIPTS, f), "utf8");
  it("only resolveCombat calls `combat.delete()` and nothing deletes Combat documents through game.combats or a 'Combat' document class", () => {
    const callers = files.filter((f) => /^\s*(await\s+)?combat\.delete\(\)/m.test(src(f)));
    expect(callers).toEqual(["combat-base-reactions.mjs"]);
    for (const f of files) {
      const text = src(f);
      expect(/game\.combats\??\.(contents\.)?(forEach|map)\([^)]*delete|game\.combats\??\.(delete|deleteDocuments)\(/.test(text), `${f}: deletes through game.combats`).toBe(false);
      expect(/Combat\.deleteDocuments|deleteDocuments\(\s*["']Combat["']|deleteEmbeddedDocuments\(\s*["']Combat["']/.test(text), `${f}: deletes Combat documents in bulk`).toBe(false);
      expect(/endCombat\(|combats?\.forEach\([^)]*delete/.test(text), `${f}: ends/deletes every combat`).toBe(false);
    }
  });
  it("resolveCombat's delete is on the combat it was passed, and is reached only through autoResolveIfDecided / resolveSlotCombat", () => {
    const base = src("combat-base-reactions.mjs");
    expect(base).toMatch(/async function resolveCombatInner\(combat, outcome, api, encScene\)/);
    const callers = files.filter((f) => /\bresolveCombat\(/.test(src(f)) && !/function resolveCombat/.test(src(f))).sort();
    expect(callers).toEqual(["combat-ability-reactions.mjs"]);
  });
});
