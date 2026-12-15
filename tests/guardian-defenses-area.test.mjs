import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withBondedGuardians, playerAreaNote, onRegionCreated } from "../scripts/guardian-defenses.mjs";
import { computeAreaPlacements, computeConePlacements } from "../scripts/combat-leaves.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { Collection, makeStatActor } from "./helpers/pf2e-statistics.mjs";
import { installFoundry, makeToken, GUARDIAN_BOND } from "./helpers/guardian-world.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable } from "../scripts/npc-fire-abilities.mjs";
import { TABLE, fontItem, selfWorld, saveFoe } from "./helpers/totum-font-fixture.mjs";

// #2360: "Area effects apply to both the guardian and the host, as normal." The hidden guardian is dropped from targeting
// (#2011), so a module-resolved area adds it back when its bonded host is in the area set: at the placement seam every
// candidate builder reads (computeAreaPlacements / computeConePlacements) and at the executors that re-filter the
// detectable opponents. The guardian then rolls its OWN save as any target. A player-placed spell Region over the host
// whispers the GM once.

/** A board: an attacker, a host foe with a hidden bonded guardian combatant, and optional bystanders; live shapes. */
function board({ hostAt = 2, guardianState = "bonded", extraFoes = [], guardianDefeated = false, asArray = false } = {}) {
  const attacker = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1 });
  const host = makeCombatant({ id: "host", gx: hostAt, gy: 1, disposition: 1 });
  const guardian = makeCombatant({ id: "guard", gx: hostAt, gy: 1, disposition: 1 });
  const bystanders = extraFoes.map(([id, gx]) => makeCombatant({ id, gx, gy: 1, disposition: 1 }));
  const members = [attacker, host, guardian, ...bystanders];
  const flagsOf = (c, flags) => { c.actor.getFlag = (m, k) => (m === MODULE_ID ? flags[k] : undefined); };
  for (const c of members) { c.token.id = `t-${c.id}`; c.tokenId = c.token.id; c.token.hidden = false; c.token.actor = c.actor; flagsOf(c, {}); }
  guardian.token.hidden = guardianState === "bonded";
  flagsOf(guardian, { bond: GUARDIAN_BOND("t-host", guardianState) });
  guardian.isDefeated = guardianDefeated;
  for (const c of [host, guardian, ...bystanders]) {
    c.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) } };
    c.actor.applyDamage = vi.fn(async () => {});
  }
  const combat = makeCombat(attacker, [host, guardian, ...bystanders], { picks: [], actionsRemaining: 3 });
  combat.turns = members;
  if (asArray) combat.combatants = members;
  else combat.combatants = new Collection(members.map((c) => [c.id, c]));
  combat.scene.tokens = new Collection(members.map((c) => [c.token.id, c.token]));
  for (const c of members) c.token.parent = combat.scene;
  combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` })));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  return { combat, attacker, host, guardian, bystanders, members };
}
const everything = () => { globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } }; };
const nothing = () => { globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => false } }) } }; };
const idsOf = (list) => list.map((e) => e.id);

beforeEach(() => { installGlobals(); installFoundry(); globalThis.game.messages = { contents: [] }; });
afterEach(() => vi.restoreAllMocks());

describe("withBondedGuardians", () => {
  it.each([["Collection", false], ["Array", true]])("adds the hidden bonded guardian once when its host is in the set (combat.combatants as a %s)", (_n, asArray) => {
    const w = board({ asArray });
    const out = withBondedGuardians([w.host], w.combat);
    expect(idsOf(out)).toEqual(["host", "guard"]);
    expect(out[1]).toBe(w.guardian);
    expect(idsOf(withBondedGuardians(out, w.combat))).toEqual(["host", "guard"]);
  });
  it("keeps the input order and does not touch an input that has no host", () => {
    const w = board({ extraFoes: [["b", 3]] });
    expect(idsOf(withBondedGuardians([w.bystanders[0], w.host], w.combat))).toEqual(["b", "host", "guard"]);
    const same = [w.bystanders[0]];
    expect(withBondedGuardians(same, w.combat)).toBe(same);
  });
  it("adds nothing for a free guardian, a defeated one, or a guardian whose host is not in the set", () => {
    const free = board({ guardianState: "free" });
    expect(idsOf(withBondedGuardians([free.host], free.combat))).toEqual(["host"]);
    const dead = board({ guardianDefeated: true });
    expect(idsOf(withBondedGuardians([dead.host], dead.combat))).toEqual(["host"]);
    const w = board({ extraFoes: [["b", 3]] });
    expect(idsOf(withBondedGuardians([w.bystanders[0]], w.combat))).toEqual(["b"]);
  });
  it("{ id, name } entries (the placement shape) get an { id, name } guardian entry through asEntry", () => {
    const w = board();
    const out = withBondedGuardians([{ id: "host", name: "host" }], w.combat, { asEntry: (c) => ({ id: c.id, name: c.name }) });
    expect(out).toEqual([{ id: "host", name: "host" }, { id: "guard", name: "guard" }]);
  });
  it("never throws on a missing combat, scene or targets", () => {
    expect(withBondedGuardians(null, null)).toBeNull();
    expect(withBondedGuardians([], { combatants: [] })).toEqual([]);
    expect(withBondedGuardians([{ id: "x" }], { combatants: [{ id: "x" }], scene: null })).toEqual([{ id: "x" }]);
  });
});

describe("the placement seam every area candidate builder reads (computeAreaPlacements / computeConePlacements)", () => {
  const centers = (w) => [{ centerType: "self", centerId: w.attacker.id, originToken: w.attacker.token }];
  it("a burst that catches the host also catches its guardian (opponent pool excludes the hidden guardian, as detectableOpponents does)", async () => {
    const w = board(); everything();
    const [p] = await computeAreaPlacements(w.combat, centers(w), [w.host], [], 20);
    expect(idsOf(p.affected)).toEqual(["host", "guard"]);
    expect(p.affected[1]).toEqual({ id: "guard", name: "guard" });
  });
  it("a burst that misses the host does not bring the guardian", async () => {
    const w = board(); nothing();
    const [p] = await computeAreaPlacements(w.combat, centers(w), [w.host], [], 20);
    expect(p.affected).toEqual([]);
  });
  it("a guardian already in the pool is not duplicated; an ally host brings its guardian into affectedAllies", async () => {
    const w = board(); everything();
    const [p] = await computeAreaPlacements(w.combat, centers(w), [w.host, w.guardian], [], 20);
    expect(idsOf(p.affected)).toEqual(["host", "guard"]);
    const [q] = await computeAreaPlacements(w.combat, centers(w), [], [w.host], 20);
    expect(idsOf(q.affectedAllies)).toEqual(["host", "guard"]);
  });
  it("a cone over an ALLY host brings its guardian into affectedAllies", async () => {
    const w = board(); everything();
    const [p] = await computeConePlacements(w.combat, w.attacker.token, [w.host], 30, [w.host]);
    expect(idsOf(p.affectedAllies)).toEqual(["host", "guard"]);
  });
  it("a cone aimed at the host catches the guardian as well, and only with the host", async () => {
    const w = board(); everything();
    const [p] = await computeConePlacements(w.combat, w.attacker.token, [w.host], 30);
    expect(idsOf(p.affected)).toEqual(["host", "guard"]);
    nothing();
    const [q] = await computeConePlacements(w.combat, w.attacker.token, [w.host], 30);
    expect(q.affected).toEqual([]);
  });
});

// The real candidate path (getPendingAgentTurn -> breath candidate) and the real executor dispatch (applyAgentDecision).
const REAL = JSON.parse(readFileSync(new URL("./fixtures/pyroclastic-breath-real.json", import.meta.url), "utf8")).items;
/** A DamageRoll fake of the live shape (`instances` one per comma-joined term with `type` / `total`; alter() scales them), as in dungeon-combat-breath-two-types.test.mjs. */
class DamageRoll {
  constructor(formula, instances = null) {
    this.formula = formula;
    this.instances = instances ?? formula.split(/,(?![^(]*\))/).map((part) => {
      const m = /^\((\d+)d(\d+)\)\[(\w+)\]$/.exec(part.trim());
      return m ? { type: m[3], total: Number(m[1]) * Number(m[2]) } : { type: "untyped", total: 0 };
    });
  }
  get total() { return this.instances.reduce((n, i) => n + i.total, 0); }
  async evaluate() { return this; }
  async alter(mult) { return new DamageRoll(this.formula, this.instances.map((i) => ({ ...i, total: Math.floor(i.total * mult) }))); }
}
const breathItem = () => ({
  ...structuredClone(REAL.find((r) => r.actor === "Magma Dragon (Adult)").item), id: "b1", slug: null,
  toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
});
function breathBoard(opts) {
  const w = board(opts);
  const items = [breathItem()];
  w.attacker.actor.itemTypes.action = items;
  w.attacker.actor.system.actions = [];
  w.attacker.actor.items = items;
  w.attacker.actor.items.get = (id) => items.find((i) => i.id === id);
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  return w;
}
const breath = async (combat) => (await getPendingAgentTurn(combat)).candidates.find((c) => c.id.startsWith("breathWeapon:"));

describe("the breath weapon through the real candidate path and executor", () => {
  it("the offered candidate names the guardian, and the guardian rolls its own Reflex save and takes the damage like the host", async () => {
    const w = breathBoard(); everything();
    const candidate = await breath(w.combat);
    expect(candidate, "a breath candidate").toBeTruthy();
    expect(candidate.affectedIds).toEqual(["host", "guard"]);
    await applyAgentDecision(w.combat, "npc", candidate.id, "r");
    expect(w.host.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.host.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("with the host out of the area neither is hit (the placement catches nobody, so there is no candidate)", async () => {
    const w = breathBoard(); nothing();
    expect(await breath(w.combat)).toBeUndefined();
    expect(w.guardian.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("a free guardian is a creature of its own: the bond rule adds nothing for it", async () => {
    const w = breathBoard({ guardianState: "free" });
    expect(withBondedGuardians([w.host], w.combat).map((c) => c.id)).toEqual(["host"]);
  });
});

describe("a player-placed spell Region over the host", () => {
  const regionOf = (scene, { inside = true, type = "spell", name = "Fireball" } = {}) => ({
    id: "r1", parent: scene, flags: { pf2e: { origin: { type, name, traits: ["fire"] } } },
    testPoint: vi.fn(() => inside),
  });
  const boardWithScene = () => { const w = board(); return w; };

  it("playerAreaNote names the guardian whose host's token centre the Region contains, and is null otherwise", () => {
    const w = boardWithScene();
    const note = playerAreaNote(regionOf(w.combat.scene), w.combat.scene);
    expect(note).toMatch(/guard/);
    expect(note).toMatch(/host/);
    expect(note).toMatch(/by hand/);
    const r = regionOf(w.combat.scene);
    playerAreaNote(r, w.combat.scene);
    expect(r.testPoint).toHaveBeenCalledWith({ x: 2 * G + G / 2, y: 1 * G + G / 2, elevation: 0 });
    expect(playerAreaNote(regionOf(w.combat.scene, { inside: false }), w.combat.scene)).toBeNull();
    expect(playerAreaNote(regionOf(w.combat.scene, { type: "effect" }), w.combat.scene)).toBeNull();
    const free = board({ guardianState: "free" });
    expect(playerAreaNote(regionOf(free.combat.scene), free.combat.scene)).toBeNull();
  });
  it("onRegionCreated whispers the GM once for a Region a player created", async () => {
    const w = boardWithScene();
    const whispers = installFoundry({ scenes: [w.combat.scene] });
    globalThis.game.users.get = (id) => ({ id, isGM: id === "gm1" });
    await onRegionCreated(regionOf(w.combat.scene), {}, "player1");
    expect(whispers).toHaveLength(1);
    expect(whispers[0].whisper).toEqual(["gm1"]);
    expect(whispers[0].content).toMatch(/guard/);
  });
  it("and not for a Region the GM created (the module's own casts), nor on a non-GM client, nor with the host outside", async () => {
    const w = boardWithScene();
    let whispers = installFoundry({ scenes: [w.combat.scene] });
    await onRegionCreated(regionOf(w.combat.scene), {}, "gm1");
    expect(whispers).toHaveLength(0);
    whispers = installFoundry({ scenes: [w.combat.scene], activeGm: false });
    await onRegionCreated(regionOf(w.combat.scene), {}, "player1");
    expect(whispers).toHaveLength(0);
    whispers = installFoundry({ scenes: [w.combat.scene] });
    await onRegionCreated(regionOf(w.combat.scene, { inside: false }), {}, "player1");
    expect(whispers).toHaveLength(0);
    await expect(onRegionCreated(null, {}, "player1")).resolves.toBeUndefined();
  });
});

// Briar's Hold (the real item, a table-driven NPC area: "Each creature within 20 feet must succeed at a save") offers and
// executes through the detectable-opponent scan that drops the hidden guardian; the seam adds it back.
describe("Briar's Hold, an NPC area ability with its own target scan (computeNpcSelfEntries / executeNpcSelfCandidate)", () => {
  const WOOD = ["elemental-attunement:wood"];
  beforeEach(() => {
    setFireTable(TABLE);
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    globalThis.game.time = { worldTime: 5000 };
    globalThis.CONFIG.PF2E = { actionTraits: { incapacitation: "Incapacitation", wood: "Wood" }, effectTraits: {} };
  });
  afterEach(() => setFireTable(null));
  const world = ({ hostAt = 2, state = "bonded" } = {}) => {
    const host = saveFoe("host", hostAt, 1, { outcome: "failure" });
    const guardian = saveFoe("guard", hostAt, 1, { outcome: "failure" });
    const w = selfWorld({ items: [fontItem("Briar's Hold", "bh1")], foes: [host, guardian], options: WOOD });
    const flagsOf = (c, flags) => { c.actor.getFlag = (m, k) => (m === MODULE_ID ? flags[k] : undefined); };
    for (const c of [host, guardian]) { c.token.id = `t-${c.id}`; c.tokenId = c.token.id; c.token.hidden = false; c.token.actor = c.actor; flagsOf(c, {}); c.token.parent = w.combat.scene; }
    guardian.token.hidden = state === "bonded";
    flagsOf(guardian, { bond: GUARDIAN_BOND("t-host", state) });
    w.combat.scene.tokens = new Collection([host, guardian].map((c) => [c.token.id, c.token]));
    return { ...w, host, guardian };
  };
  const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.mover, 3)).filter((e) => e.family === "areaSaveCondition");

  it("the host in the 20 ft area brings its hidden guardian, which rolls its own Fortitude save and takes the condition", async () => {
    const w = world();
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(["host", "guard"]);
    await executeNpcSelfCandidate(w.combat, w.mover, { type: "npcSelf", family: "areaSaveCondition", itemId: "bh1", targetId: null, affectedIds: entry.affectedIds });
    expect(w.host.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.increaseCondition.mock.calls.map((c) => c[0])).toEqual(["slowed"]);
  });
  it("the host beyond 20 feet leaves both out (no entry at all)", async () => {
    expect(await offered(world({ hostAt: 8 }))).toEqual([]);
  });
  it("a free (visible) guardian is an ordinary creature: offered by its own position, not twice", async () => {
    const w = world({ state: "free" });
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(["host", "guard"]);
  });
});

// A real area NPC save ability (descriptor.shape.areaType "emanation": the text of #915's Terrifying Display fixture) through the
// real candidate path and executeNpcAbilityCandidate: the host in the affected set brings its hidden guardian, which rolls its own Will save.
describe("an NPC save ability with an area descriptor (executeNpcAbilityCandidate)", () => {
  const EMANATION = '<p>Creatures within @Template[emanation|distance:50]{50 feet} must attempt a @Check[will|dc:27] save.</p><hr /><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p><p><strong>Critical Failure</strong> The creature is frightened 2.</p>';
  function world() {
    const w = board();
    const item = {
      id: "i1", name: "Terrifying Display", slug: null, type: "action", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
      system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: EMANATION } },
    };
    w.attacker.actor.itemTypes.action = [item];
    w.attacker.actor.items = Object.assign([item], { get: (id) => (id === "i1" ? item : undefined) });
    for (const c of [w.host, w.guardian]) {
      c.actor.saves = { will: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return { degreeOfSuccess: 1 }; }) } };
      c.actor.increaseCondition = vi.fn(async () => ({ setFlag: vi.fn(async () => {}) }));
      c.actor.getCondition = () => null;
    }
    everything();
    return w;
  }
  it("the guardian rolls its own Will save beside its host", async () => {
    const w = world();
    w.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "npcAbility", slug: "terrifying-display", targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(w.combat)).candidates.find((c) => c.type === "npcAbility");
    expect(candidate, "an area npcAbility candidate").toBeTruthy();
    expect(candidate.affectedIds).toEqual(["host", "guard"]);
    const r = await applyAgentDecision(w.combat, "npc", candidate.id, "r");
    expect(r).not.toBeNull();
    expect(w.host.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
});
