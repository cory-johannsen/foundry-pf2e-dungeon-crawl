import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  REMORSELESS_LASH, isRemorselessLash, readLashMap, lashTriggers, recordRemorselessLash, handleStrikeForRemorselessLash,
  lashEntryExpired, sweepRemorselessLash,
} from "../scripts/remorseless-lash.mjs";

// #2312-style: #2591 Remorseless Lash (hobgoblin ancestry feat, pf2e 8.7.2): a melee weapon Strike that hits a Frightened enemy stops its
// frightened value dropping below 1 until the start of the Lash user's next turn. Fixture: the real feat from the pack.
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/remorseless-lash-real.json", import.meta.url), "utf8"));
const feat = () => ({ slug: "remorseless-lash", name: "Remorseless Lash", system: structuredClone(REAL.system) });

// Live card shape: flags.pf2e.context { type, outcome, options (includes "item:melee"), target.token (a token uuid) }, speaker.token.
const card = (over = {}) => ({
  speaker: { token: "lashTok" },
  flags: { pf2e: { context: { type: "attack-roll", outcome: "success", options: ["item:melee", "item:type:weapon"], target: { token: "Scene.s1.Token.foeTok" }, ...over } } },
});

describe("the pin", () => {
  it("is the real text; a one-word change is not it", () => {
    expect(REMORSELESS_LASH.slug).toBe("remorseless-lash");
    expect(isRemorselessLash(feat())).toBe(true);
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("morale", "mood");
    expect(isRemorselessLash(drifted)).toBe(false);
    expect(isRemorselessLash({ slug: "antagonize", system: feat().system })).toBe(false);
    expect(isRemorselessLash(null)).toBe(false);
  });
});

describe("readLashMap", () => {
  it("the plain object under the module flag, else {}", () => {
    expect(readLashMap({ flags: { [MODULE]: { remorselessLash: { c1: { sinceRound: 1 } } } } })).toEqual({ c1: { sinceRound: 1 } });
    expect(readLashMap({ flags: {} })).toEqual({});
    expect(readLashMap({ flags: { [MODULE]: { remorselessLash: [1] } } })).toEqual({});
    expect(readLashMap(null)).toEqual({});
  });
});

describe("lashTriggers", () => {
  const ok = { hasFeat: true, targetFrightened: true, hostile: true };
  const trig = (context, over = {}) => lashTriggers(context, { ...ok, ...over });
  const ctx = card().flags.pf2e.context;
  it("true for a hit or critical hit with a melee weapon Strike on a frightened enemy", () => {
    expect(trig(ctx)).toBe(true);
    expect(trig({ ...ctx, outcome: "criticalSuccess" })).toBe(true);
  });
  it("false for a miss, a ranged or spell attack, an ally, a calm target or no feat", () => {
    expect(trig({ ...ctx, outcome: "failure" })).toBe(false);
    expect(trig({ ...ctx, outcome: "criticalFailure" })).toBe(false);
    expect(trig({ ...ctx, options: ["item:ranged"] })).toBe(false);
    expect(trig({ ...ctx, options: ["item:melee", "item:type:spell"] })).toBe(false);
    expect(trig({ ...ctx, type: "spell-attack-roll" })).toBe(false);
    expect(trig(ctx, { hostile: false })).toBe(false);
    expect(trig(ctx, { targetFrightened: false })).toBe(false);
    expect(trig(ctx, { hasFeat: false })).toBe(false);
    expect(trig(null)).toBe(false);
  });
});

describe("recordRemorselessLash", () => {
  const target = () => {
    const flags = {};
    return { id: "foe", name: "Foe", actor: { flags: { [MODULE]: {} }, setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }), _flags: flags } };
  };
  const lash = { id: "lashC", name: "Griffith", actor: { uuid: "Actor.lash" } };
  const combat = { round: 3, turn: 1 };
  it("writes the entry keyed by the Lash user's combatant id and a repeat overwrites it", async () => {
    const t = target();
    const whisper = vi.fn(async () => {});
    expect(await recordRemorselessLash(combat, lash, t, { whisper })).toBe(true);
    expect(t.actor.setFlag).toHaveBeenCalledWith(MODULE, "remorselessLash.lashC", { lashUuid: "Actor.lash", sinceRound: 3, sinceTurn: 1 });
    await recordRemorselessLash({ round: 4, turn: 2 }, lash, t, { whisper });
    expect(t.actor._flags["remorselessLash.lashC"]).toMatchObject({ sinceRound: 4, sinceTurn: 2 });
    expect(whisper).toHaveBeenCalled();
  });
  it("a failed write is reported, never thrown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = target();
    t.actor.setFlag.mockRejectedValueOnce(new Error("no"));
    const whisper = vi.fn(async () => {});
    expect(await recordRemorselessLash(combat, lash, t, { whisper })).toBe(false);
    expect(whisper.mock.calls[0][0]).toContain("by hand");
  });
});

describe("handleStrikeForRemorselessLash", () => {
  const lashC = { id: "lashC", name: "Griffith", tokenId: "lashTok", actor: { uuid: "Actor.lash", itemTypes: { feat: [feat()] } } };
  const foe = (frightened = true) => ({ id: "foe", name: "Foe", tokenId: "foeTok", actor: { getCondition: (s) => (s === "frightened" && frightened ? { value: 2 } : null), setFlag: vi.fn(async () => {}), flags: {} } });
  const mk = (f = foe(), over = {}) => {
    const combat = { round: 2, turn: 0, combatants: [lashC, f] };
    const record = vi.fn(async () => true);
    return { combat, f, record, deps: { isActiveGm: () => true, findCombatant: (id) => (id === "lashTok" ? { combat, combatant: lashC } : null), tokenIdOf: (u) => u.split(".").pop(), areHostile: () => true, record, ...over } };
  };
  it("records a floor for a hit on a frightened hostile and nothing otherwise", async () => {
    const a = mk();
    await handleStrikeForRemorselessLash(card(), a.deps);
    expect(a.record).toHaveBeenCalledWith(a.combat, lashC, a.f);
    for (const [message, setup] of [
      [card({ outcome: "failure" }), mk()],
      [card({ options: ["item:ranged"] }), mk()],
      [card(), mk(foe(false))],
      [card(), mk(foe(), { areHostile: () => false })],
      [card({ target: null }), mk()],
      [card(), mk(foe(), { isActiveGm: () => false })],
    ]) {
      await handleStrikeForRemorselessLash(message, setup.deps);
      expect(setup.record).not.toHaveBeenCalled();
    }
  });
  // #3154 (refs #3135): an unlinked actor's Strike (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  describe("speaker with no token (#3154)", () => {
    const withGame = (m) => { globalThis.game = { combats: { contents: [m.combat] } }; };
    const actorBound = (m) => { lashC.actor.id = "lash-actor"; withGame(m); };
    afterEach(() => { delete globalThis.game; delete lashC.actor.id; });
    it.each([[{ scene: "s1", actor: "lash-actor", token: null, alias: "Griffith" }], [{ actor: "lash-actor" }]])("unlinked actor %j records the floor", async (speaker) => {
      const a = mk();
      actorBound(a);
      await handleStrikeForRemorselessLash({ ...card(), speaker }, a.deps);
      expect(a.record).toHaveBeenCalledWith(a.combat, lashC, a.f);
    });
    it("the linked-token shape is unchanged; an unknown token, two holders of the actor, an empty speaker and a null actor record nothing", async () => {
      const a = mk();
      actorBound(a);
      await handleStrikeForRemorselessLash({ ...card(), speaker: { scene: "s1", actor: "lash-actor", token: "lashTok" } }, a.deps);
      expect(a.record).toHaveBeenCalledTimes(1);
      for (const [speaker, twin] of [[{ actor: "lash-actor", token: "other" }, false], [{ actor: "lash-actor" }, true], [{}, false], [{ actor: null, token: null }, false]]) {
        const b = mk();
        actorBound(b);
        if (twin) b.combat.combatants.push({ id: "l2", tokenId: "lashTok2", actor: { id: "lash-actor" } });
        await handleStrikeForRemorselessLash({ ...card(), speaker }, b.deps);
        expect(b.record).not.toHaveBeenCalled();
      }
    });
  });
  it("needs the feat, with the real text; a drifted feat records nothing and whispers the GM once", async () => {
    const noFeat = mk();
    lashC.actor.itemTypes.feat = [];
    await handleStrikeForRemorselessLash(card(), noFeat.deps);
    expect(noFeat.record).not.toHaveBeenCalled();
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("morale", "mood");
    lashC.actor.itemTypes.feat = [drifted];
    const d = mk();
    const note = vi.fn(async () => {});
    await handleStrikeForRemorselessLash(card(), { ...d.deps, driftNote: note });
    await handleStrikeForRemorselessLash(card(), { ...d.deps, driftNote: note });
    expect(d.record).not.toHaveBeenCalled();
    expect(note).toHaveBeenCalledTimes(1);
    lashC.actor.itemTypes.feat = [feat()];
  });
  it("never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleStrikeForRemorselessLash(card(), { isActiveGm: () => true, findCombatant: () => { throw new Error("x"); } })).resolves.toBeUndefined();
  });
});

describe("lashEntryExpired / sweepRemorselessLash", () => {
  const entry = (r, t) => ({ lashUuid: "A", sinceRound: r, sinceTurn: t });
  it("expires only when the Lash user's own turn is a later position than the one it was written at", () => {
    // written on the Lash user's own turn (round 2, turn 3): not expired on that same turn, expired at its next turn (round 3, turn 3)
    expect(lashEntryExpired(entry(2, 3), { round: 2, turn: 3, currentId: "lash", lashId: "lash" })).toBe(false);
    expect(lashEntryExpired(entry(2, 3), { round: 3, turn: 3, currentId: "lash", lashId: "lash" })).toBe(true);
    // written on another creature's turn (round 2, turn 1) before the Lash user's turn 3: expires at that turn
    expect(lashEntryExpired(entry(2, 1), { round: 2, turn: 3, currentId: "lash", lashId: "lash" })).toBe(true);
    // others' turns never expire it
    expect(lashEntryExpired(entry(2, 1), { round: 3, turn: 5, currentId: "other", lashId: "lash" })).toBe(false);
  });
  const setup = (map, { frightened = true, defeated = false, lashGone = false, round = 3, turn = 3, currentId = "lash" } = {}) => {
    const unset = vi.fn(async () => {});
    const foe = { id: "foe", name: "Foe", isDefeated: defeated, actor: { flags: { [MODULE]: { remorselessLash: map } }, getCondition: () => (frightened ? { value: 1 } : null), unsetFlag: unset } };
    const lash = { id: "lash", name: "Griffith", isDefeated: false, actor: {} };
    const combat = { round, turn, combatant: { id: currentId }, combatants: lashGone ? [foe] : [foe, lash, { id: "lash2", name: "Other", isDefeated: false, actor: {} }] };
    const whisper = vi.fn(async () => {});
    return { combat, foe, unset, whisper, deps: { isActiveGm: () => true, whisper, combatantById: (c, id) => c.combatants.find((x) => x.id === id) ?? null } };
  };
  it("removes the entry at the Lash user's next turn and whispers the reason", async () => {
    const s = setup({ lash: entry(2, 3) });
    await sweepRemorselessLash(s.combat, s.deps);
    expect(s.unset).toHaveBeenCalledWith(MODULE, "remorselessLash");
    expect(s.whisper).toHaveBeenCalled();
  });
  it("keeps it through other creatures' turns, and removes it when the target is defeated or calm, or the Lash user is gone", async () => {
    const keep = setup({ lash: entry(2, 3) }, { currentId: "other" });
    await sweepRemorselessLash(keep.combat, keep.deps);
    expect(keep.unset).not.toHaveBeenCalled();
    for (const opts of [{ defeated: true }, { frightened: false }, { lashGone: true, currentId: "other" }]) {
      const s = setup({ lash: entry(2, 3) }, { currentId: "other", ...opts });
      await sweepRemorselessLash(s.combat, s.deps);
      expect(s.unset).toHaveBeenCalledTimes(1);
    }
  });
  it("removes only its own key when several entries exist, never an Antagonize entry, and only on the active GM client", async () => {
    const s = setup({ lash: entry(2, 3), lash2: entry(2, 3) });
    await sweepRemorselessLash(s.combat, s.deps);
    expect(s.unset).toHaveBeenCalledWith(MODULE, "remorselessLash.lash");
    const off = setup({ lash: entry(2, 3) });
    await sweepRemorselessLash(off.combat, { ...off.deps, isActiveGm: () => false });
    expect(off.unset).not.toHaveBeenCalled();
  });
});

describe("module wiring", () => {
  it("module.mjs registers the chat hook and runs the sweep at turn change", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('from "./remorseless-lash-hooks.mjs"');
    expect(src).toMatch(/Hooks\.on\("createChatMessage",\s*\(message\)\s*=>\s*onLashStrikeMessage\(message\)\)/);
    expect(src).toContain("await sweepLashFloors(combat)");
  });
});
