import { describe, it, expect, vi } from "vitest";
import {
  ambushTagFor,
  ambushRoomContext,
  resolveAmbushReactions,
  findStealthInitiativeNpcs,
  applyAnchoriteInitiativeBonus,
  grantAnchoriteQuickened,
  executeWarningHowl,
  applyInitiativeReactions,
  isHowlImmune,
  withRoomTerrain,
  needsWebFeature,
  buildWebFeatureActorData,
  webFeatureTokenFlags,
} from "../scripts/npc-ambush.mjs";
import { REACTION_DEFS } from "../scripts/npc-reactions.mjs";

const MOD = "pf2e-dungeon-crawl";
const react = (name, extra = {}) => ({ name, type: "action", system: { actionType: { value: "reaction" }, ...extra } });
const actorWith = (...names) => ({ items: names.map((n) => react(n)) });
const tokenWith = (id, x, y, ambush) => ({
  id, x, y, width: 1, height: 1,
  getFlag: (m, k) => (m === MOD && k === "ambush" ? ambush : undefined),
  unsetFlag: vi.fn().mockResolvedValue(undefined),
});

describe("ambushTagFor (#1026)", () => {
  it("tags a web lurker only when the room supplies a web token", () => {
    const a = actorWith("Spring upon Prey");
    expect(ambushTagFor(a, { webFeatureTokenId: "w1" })).toEqual({ kind: "web", webTokenId: "w1" });
    expect(ambushTagFor(a, {})).toBeNull();
  });
  it("tags a bog mummy only in mud/peat", () => {
    const a = actorWith("Rise Up");
    expect(ambushTagFor(a, { terrain: "mud" })).toEqual({ kind: "buried" });
    expect(ambushTagFor(a, { terrain: "peat" })).toEqual({ kind: "buried" });
    expect(ambushTagFor(a, { terrain: "stone" })).toBeNull();
  });
  it("tags a hound topiary unconditionally and ignores NPCs without a reviewed item", () => {
    expect(ambushTagFor(actorWith("Warning Howl"), {})).toEqual({ kind: "stealthInitiative" });
    expect(ambushTagFor(actorWith("Claw"), { terrain: "mud", webFeatureTokenId: "w" })).toBeNull();
    expect(ambushTagFor({ items: [] }, {})).toBeNull();
  });
  it("ambushRoomContext finds a flagged web token inside the area", () => {
    const tokens = [
      { id: "a", x: 0, y: 0, flags: {} },
      { id: "web", x: 200, y: 200, flags: { [MOD]: { webFeature: true } } },
      { id: "far", x: 900, y: 900, flags: { [MOD]: { webFeature: true } } },
    ];
    const ctx = ambushRoomContext({ tokens, area: { x: 100, y: 100, width: 400, height: 400 }, extraFlags: { [MOD]: { terrain: "mud" } } });
    expect(ctx).toEqual({ webFeatureTokenId: "web", terrain: "mud" });
    expect(ambushRoomContext({ tokens: [] })).toEqual({ webFeatureTokenId: null, terrain: null });
  });
});

describe("resolveAmbushReactions (#1026)", () => {
  const partyIds = new Set(["pc"]);
  const mk = (tag, npcPos = [0, 0]) => {
    const token = tokenWith("t1", ...npcPos, tag);
    const npc = { id: "n1", name: "Web Lurker", actor: { id: "npcA" }, token };
    const pcTok = { id: "p", x: 100, y: 0, width: 1, height: 1 };
    const pc = { id: "c2", name: "PC", actor: { id: "pc" }, token: pcTok };
    const webTok = { id: "web1", x: 100, y: 0, width: 1, height: 1 };
    const combat = { scene: { grid: { size: 100 }, tokens: [webTok] }, combatants: [npc, pc] };
    combat.scene.tokens.get = (id) => webTok.id === id ? webTok : undefined;
    return { npc, pc, combat, token };
  };

  it("moves a web NPC toward the party token on the web, then clears the tag", async () => {
    const { combat, token, npc, pc } = mk({ kind: "web", webTokenId: "web1" });
    const move = vi.fn().mockResolvedValue("moved");
    const chat = vi.fn();
    const fired = await resolveAmbushReactions(combat, { partyIds, move, chat });
    expect(move).toHaveBeenCalledWith(combat, npc, pc, "web");
    expect(chat).toHaveBeenCalled();
    expect(token.unsetFlag).toHaveBeenCalledWith(MOD, "ambush");
    expect(fired).toEqual([{ combatantId: "n1", kind: "web" }]);
  });
  it("does nothing when no party token is on the trigger square, but still clears the tag", async () => {
    const { combat, token } = mk({ kind: "web", webTokenId: "web1" });
    combat.combatants[1].token.x = 700;
    const move = vi.fn();
    await resolveAmbushReactions(combat, { partyIds, move });
    expect(move).not.toHaveBeenCalled();
    expect(token.unsetFlag).toHaveBeenCalled();
  });
  it("a buried NPC fires when a party token stands on its own square", async () => {
    const { combat } = mk({ kind: "buried" }, [100, 0]);
    const move = vi.fn().mockResolvedValue("moved");
    await resolveAmbushReactions(combat, { partyIds, move });
    expect(move).toHaveBeenCalledTimes(1);
  });
  it("a missing trigger token never throws and is a normal start", async () => {
    const { combat } = mk({ kind: "web", webTokenId: "gone" });
    const move = vi.fn();
    await expect(resolveAmbushReactions(combat, { partyIds, move })).resolves.toEqual([]);
    expect(move).not.toHaveBeenCalled();
  });
  it("a failing move is swallowed and the tag still cleared", async () => {
    const { combat, token } = mk({ kind: "web", webTokenId: "web1" });
    const move = vi.fn().mockRejectedValue(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(resolveAmbushReactions(combat, { partyIds, move })).resolves.toEqual([]);
    expect(token.unsetFlag).toHaveBeenCalled();
    err.mockRestore();
  });
  it("untagged NPCs are never touched", async () => {
    const { combat } = mk(undefined);
    const move = vi.fn();
    await resolveAmbushReactions(combat, { partyIds, move });
    expect(move).not.toHaveBeenCalled();
  });
});

describe("All This Has Happened Before (#1026)", () => {
  const anchorite = (uses) => {
    const update = vi.fn().mockResolvedValue(undefined);
    const item = react("All This Has Happened Before", { frequency: { value: uses, max: 1, per: "day" } });
    item.update = update;
    return { combatant: { id: "a1", actor: { items: [item] } }, update };
  };
  it("spends the daily use and grants +4", async () => {
    const { combatant, update } = anchorite(1);
    expect(await applyAnchoriteInitiativeBonus(combatant)).toEqual({ applied: true, bonus: 4 });
    expect(update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });
  it("is not applied when exhausted or absent", async () => {
    expect((await applyAnchoriteInitiativeBonus(anchorite(0).combatant)).applied).toBe(false);
    expect((await applyAnchoriteInitiativeBonus({ actor: { items: [] } })).applied).toBe(false);
  });
  it("Quickened goes only to an anchorite that ends up first in turns", async () => {
    const flags = { anchoriteBonus: ["a1", "a2"] };
    const create1 = vi.fn();
    const create2 = vi.fn();
    const c1 = { id: "a1", name: "A1", actor: { createEmbeddedDocuments: create1 } };
    const c2 = { id: "a2", name: "A2", actor: { createEmbeddedDocuments: create2 } };
    const combat = {
      turns: [c1, c2],
      combatants: [c1, c2],
      getFlag: (m, k) => flags[k],
      unsetFlag: vi.fn().mockResolvedValue(undefined),
    };
    const granted = await grantAnchoriteQuickened(combat, { chat: vi.fn() });
    expect(granted).toEqual(["a1"]);
    expect(create1).toHaveBeenCalledTimes(1);
    expect(create1.mock.calls[0][1][0].flags[MOD].agentSelfEffect).toBe(true);
    expect(create2).not.toHaveBeenCalled();
    expect(combat.unsetFlag).toHaveBeenCalledWith(MOD, "anchoriteBonus");
  });
  it("applyInitiativeReactions adds +4 to the rolled initiative and records it; no-ops for others", async () => {
    const { combatant } = anchorite(1);
    combatant.initiative = 12;
    const other = { id: "g", actor: { id: "g", items: [] }, initiative: 9 };
    const combat = {
      setInitiative: vi.fn().mockResolvedValue(undefined),
      setFlag: vi.fn().mockResolvedValue(undefined),
      getFlag: () => undefined,
    };
    const res = await applyInitiativeReactions(combat, [combatant, other], { partyIds: new Set(), stealthNpcs: [] });
    expect(combat.setInitiative).toHaveBeenCalledTimes(1);
    expect(combat.setInitiative).toHaveBeenCalledWith("a1", 16);
    expect(combat.setFlag).toHaveBeenCalledWith(MOD, "anchoriteBonus", ["a1"]);
    expect(res.anchorites).toEqual(["a1"]);
  });
  it("a party member is never an anchorite reactor here", async () => {
    const { combatant } = anchorite(1);
    combatant.actor.id = "pc";
    const combat = { setInitiative: vi.fn(), setFlag: vi.fn(), getFlag: () => undefined };
    await applyInitiativeReactions(combat, [combatant], { partyIds: new Set(["pc"]), stealthNpcs: [] });
    expect(combat.setInitiative).not.toHaveBeenCalled();
  });
});

describe("Warning Howl (#1026)", () => {
  const creature = (id, immune = null) => ({
    id, name: id, token: { id }, actor: { id },
    _imm: immune,
  });
  const baseDeps = (over = {}) => {
    const store = new Map();
    return {
      creatures: [],
      distanceFeet: (a, b) => (b.id === "far" ? 60 : 10),
      rollWill: vi.fn().mockResolvedValue("failure"),
      applyCondition: vi.fn().mockResolvedValue(true),
      getImmunity: (c) => store.get(c.id) ?? c._imm,
      setImmunity: vi.fn(async (c, v) => store.set(c.id, v)),
      now: 1000,
      combatId: "cb",
      chat: vi.fn(),
      ...over,
    };
  };
  const howler = { id: "h", name: "Hound", token: { id: "h" } };

  it("frightens failers within 30 ft, records immunity, skips far and the howler", async () => {
    const deps = baseDeps({ creatures: [howler, creature("a"), creature("far")] });
    const res = await executeWarningHowl(howler, deps);
    expect(deps.rollWill).toHaveBeenCalledTimes(1);
    expect(deps.applyCondition).toHaveBeenCalledWith({ id: "a" }, { slug: "frightened", value: 1 });
    expect(deps.setImmunity).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), { until: 4600 });
    expect(res).toEqual({ frightened: 1, rolled: 1, skipped: 0 });
  });
  it("a successful save is not frightened but is still immune afterwards", async () => {
    const deps = baseDeps({ creatures: [creature("a")], rollWill: vi.fn().mockResolvedValue("success") });
    const res = await executeWarningHowl(howler, deps);
    expect(res.frightened).toBe(0);
    expect(deps.setImmunity).toHaveBeenCalled();
  });
  it("skips an already-immune creature and howls twice only once", async () => {
    const a = creature("a", { until: 2000 });
    const deps = baseDeps({ creatures: [a] });
    const res = await executeWarningHowl(howler, deps);
    expect(deps.rollWill).not.toHaveBeenCalled();
    expect(res.skipped).toBe(1);
    const b = creature("b");
    const deps2 = baseDeps({ creatures: [b] });
    await executeWarningHowl(howler, deps2);
    await executeWarningHowl(howler, deps2);
    expect(deps2.rollWill).toHaveBeenCalledTimes(1);
  });
  it("without a game clock the immunity lasts the combat", async () => {
    expect(isHowlImmune({ combatId: "cb" }, { now: undefined, combatId: "cb" })).toBe(true);
    expect(isHowlImmune({ combatId: "x" }, { now: undefined, combatId: "cb" })).toBe(false);
    expect(isHowlImmune({ until: 5 }, { now: 6, combatId: "cb" })).toBe(false);
    expect(isHowlImmune(null, { now: 1 })).toBe(false);
  });
  it("tagged hounds roll Stealth initiative, howl, and lose their tag; others are untouched", async () => {
    const tok = tokenWith("t", 0, 0, { kind: "stealthInitiative" });
    const hound = { id: "h1", name: "Hound", actor: { id: "hA", items: [react("Warning Howl")] }, token: tok };
    const plain = { id: "p1", actor: { id: "pA", items: [] }, token: tokenWith("t2", 0, 0, undefined) };
    expect(findStealthInitiativeNpcs([hound, plain], new Set())).toEqual([hound]);
    const combat = { setMultipleInitiatives: vi.fn().mockResolvedValue(undefined) };
    const howlDeps = baseDeps({ creatures: [] });
    await applyInitiativeReactions(combat, [hound, plain], {
      partyIds: new Set(), stealthNpcs: [hound],
      rollStealth: vi.fn().mockResolvedValue({ total: 17 }),
      howlDeps: () => howlDeps,
    });
    expect(combat.setMultipleInitiatives).toHaveBeenCalledWith([{ id: "h1", value: 17, statistic: "stealth" }]);
    expect(howlDeps.chat).toHaveBeenCalled();
    expect(tok.unsetFlag).toHaveBeenCalledWith(MOD, "ambush");
  });
});

describe("fixture matches (#1026)", () => {
  it.each(["All This Has Happened Before", "Warning Howl", "Spring upon Prey", "Rise Up"])(
    "a real item named %s matches its registry row",
    (name) => {
      expect(REACTION_DEFS.find((d) => d.match.test(name))).toBeTruthy();
    },
  );
});

describe("producer helpers (#1393)", () => {
  it("withRoomTerrain merges mud, keeps explicit terrain and other flags", () => {
    expect(withRoomTerrain(null, "mud")).toEqual({ [MOD]: { terrain: "mud" } });
    expect(withRoomTerrain(null, null)).toBeNull();
    const peat = { [MOD]: { terrain: "peat" } };
    expect(withRoomTerrain(peat, "mud")).toBe(peat);
    const flags = { [MOD]: { dungeonSlot: 3 }, other: { a: 1 } };
    expect(withRoomTerrain(flags, "mud")).toEqual({ [MOD]: { dungeonSlot: 3, terrain: "mud" }, other: { a: 1 } });
    expect(flags[MOD].terrain).toBeUndefined();
    expect(withRoomTerrain(flags, null)).toBe(flags);
  });
  it("needsWebFeature needs the reviewed reaction item", () => {
    expect(needsWebFeature(actorWith("Spring upon Prey"))).toBe(true);
    expect(needsWebFeature({ name: "Web Lurker", items: [] })).toBe(false);
    expect(needsWebFeature({ items: [{ name: "Spring upon Prey", type: "action", system: { actionType: { value: "passive" } } }] })).toBe(false);
  });
  it("buildWebFeatureActorData is a flagged loot actor", () => {
    const d = buildWebFeatureActorData();
    expect(d.type).toBe("loot");
    expect(d.name).toBe("Web");
    expect(d.img).toBe("icons/svg/net.svg");
    expect(d.prototypeToken.texture.src).toBe("icons/svg/net.svg");
    expect(d.flags[MOD].webFeature).toBe(true);
    expect(d.system?.attributes?.hp).toBeUndefined();
  });
  it("webFeatureTokenFlags keeps encounter flags", () => {
    expect(webFeatureTokenFlags({ [MOD]: { dungeonSlot: 2 } })).toEqual({ [MOD]: { dungeonSlot: 2, webFeature: true } });
    expect(webFeatureTokenFlags(null)).toEqual({ [MOD]: { webFeature: true } });
  });
});
