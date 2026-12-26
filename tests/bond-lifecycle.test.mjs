import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateBondTable, setBondTable, bondEntryFor, bondCandidates, performBond, performRelease, bondedCandidateFilter, isHiddenBondedGuardian } from "../scripts/bond-lifecycle.mjs";
import { readBond } from "../scripts/bond.mjs";
import { actionItemSlug } from "../scripts/combat-primitives.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2011: Bond with Host / Ward, Peel Away / Fly Free: the executors, the bonded-guardian candidate filter and the
// hidden-target rule, over fixtures of the LIVE shape (a scene.tokens Collection, flags behind getFlag as plain objects,
// token.hidden a boolean, positions in pixels) and then the REAL pipeline (getPendingAgentTurn -> applyAgentDecision)
// with the real pf2e 8.7.2 items from tests/fixtures/bond-lifecycle-slice.json.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/bond-lifecycle-slice.json");
const TABLE = validateBondTable(load("data/npc-bond-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

beforeEach(() => { installGlobals(); globalThis.game.users = { activeGM: { isSelf: true } }; setBondTable(TABLE); });
afterEach(() => setBondTable(null));

function realItem(actorName, itemName, id) {
  const src = SLICE.actors.find((a) => a.name === actorName).items.find((i) => i.name === itemName);
  const item = structuredClone({ name: src.name, type: src.type, system: src.system });
  return { ...item, id: id ?? `item-${src._id}`, uuid: `Actor.${actorName}.Item.${src._id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}
const entryOf = (actorName, itemName) => bondEntryFor(realItem(actorName, itemName), TABLE);

/** Attaches the live flag API (a plain-object flag behind getFlag/setFlag/unsetFlag) to a fixture actor. */
function withFlags(actor, flags = {}) {
  actor.flags = flags;
  actor.getFlag = (m, k) => (m === MODULE ? actor.flags[k] : undefined);
  actor.setFlag = vi.fn(async (m, k, v) => { if (m === MODULE) actor.flags[k] = structuredClone(v); });
  actor.unsetFlag = vi.fn(async (m, k) => { if (m === MODULE) delete actor.flags[k]; });
  return actor;
}

/**
 * The board. `others`: `{ id, gx, gy, disposition?, type?, size?, hidden?, flags?, wall? }`. scene.tokens is a Collection-like
 * (get / contents / iterator), every token has an id, `hidden` and a `parent`.
 */
function board({ guardian = "Chakanaj", items = [], record = null, others = [], guardianAt = [1, 1], width = 12, rect = null, move = true } = {}) {
  const g = makeCombatant({ id: "g", gx: guardianAt[0], gy: guardianAt[1], disposition: -1, action: items });
  withFlags(g.actor, record ? { bond: record } : {});
  g.actor.name = guardian;
  g.actor.items = items;
  const list = [g];
  for (const o of others) {
    const c = makeCombatant({ id: o.id, gx: o.gx, gy: o.gy, disposition: o.disposition ?? -1, type: o.type ?? "npc" });
    withFlags(c.actor, { ...(o.flags ?? {}) });
    if (o.size) Object.assign(c.token, { width: o.size, height: o.size });
    if (o.hidden) c.token.hidden = true;
    list.push(c);
  }
  const combat = makeCombat(g, list.slice(1), { picks: null, actionsRemaining: 3, width });
  combat.turns = list;
  for (const c of list) {
    c.token.id = `t-${c.id}`;
    c.token.hidden ??= false;
    c.token.name = c.name;
    c.tokenId = c.token.id;
    if (!move) delete c.token.move;
  }
  combat.scene.height = 12 * G;
  const byId = new Map(list.map((c) => [c.token.id, c.token]));
  combat.scene.tokens = { get: (id) => byId.get(id) ?? null, contents: list.map((c) => c.token), [Symbol.iterator]: () => byId.values() };
  if (rect) combat.scene.dimensions = { sceneRect: rect };
  for (const c of list) c.token.parent = combat.scene;
  const by = (id) => list.find((c) => c.id === id);
  return { combat, g, list, by, scene: combat.scene };
}
const posOf = (t) => [t.x / G, t.y / G];
const bondItem = (guardian = "Chakanaj") => realItem(guardian, guardian === "Chakanaj" ? "Bond with Host" : "Bond with Ward");
const releaseItem = (guardian = "Chakanaj") => realItem(guardian, guardian === "Chakanaj" ? "Peel Away" : "Fly Free");
const bondEntry = (guardian = "Chakanaj") => entryOf(guardian, guardian === "Chakanaj" ? "Bond with Host" : "Bond with Ward");
const releaseEntry = (guardian = "Chakanaj") => entryOf(guardian, guardian === "Chakanaj" ? "Peel Away" : "Fly Free");
const doBond = (w, hostId = "t-host", deps = {}, guardian = "Chakanaj") => performBond(w.combat, w.g, bondItem(guardian), bondEntry(guardian), hostId, deps);
const doRelease = (w, deps = {}, guardian = "Chakanaj") => performRelease(w.combat, w.g, releaseItem(guardian), releaseEntry(guardian), deps);

describe("performBond", () => {
  it("writes the bonded record, hides the token and puts it on the host's square (token.move displace, the live v14 path)", async () => {
    const w = board({ guardianAt: [1, 1], others: [{ id: "host", gx: 2, gy: 1 }] });
    const out = await doBond(w);
    expect(out).toMatchObject({ performed: true, tone: "success" });
    expect(out.text).toMatch(/host/);
    expect(w.g.actor.setFlag).toHaveBeenCalledWith(MODULE, "bond", { hostTokenId: "t-host", state: "bonded" });
    expect(readBond(w.g.actor, w.scene)).toEqual({ hostTokenId: "t-host", state: "bonded" });
    expect(w.g.token.hidden).toBe(true);
    expect(posOf(w.g.token)).toEqual([2, 1]);
    expect(w.g.token.move).toHaveBeenCalledWith({ x: 2 * G, y: 1 * G, action: "displace" }, { pf2edcScripted: true });
  });
  it("falls back to a marked update when the token has no move() (a token document shape without it)", async () => {
    const w = board({ guardianAt: [1, 1], move: false, others: [{ id: "host", gx: 2, gy: 2 }] });
    expect((await doBond(w)).performed).toBe(true);
    expect(w.g.token.update).toHaveBeenCalledWith({ x: 2 * G, y: 2 * G }, { pf2edcScripted: true });
    expect(posOf(w.g.token)).toEqual([2, 2]);
  });
  it("writes nothing when a bond already exists (bonded or free), the host is not adjacent, a foe, unmarked, defeated or gone", async () => {
    const refused = async (w, hostId = "t-host") => {
      const out = await doBond(w, hostId);
      expect(out).toEqual({ performed: false });
      expect(w.g.actor.setFlag).not.toHaveBeenCalled();
      expect(w.g.token.update).not.toHaveBeenCalled();
      expect(w.g.token.move).not.toHaveBeenCalled();
      expect(w.g.token.hidden).toBe(false);
    };
    for (const state of ["bonded", "free"]) await refused(board({ record: { hostTokenId: "t-host", state }, others: [{ id: "host", gx: 2, gy: 1 }] }));
    await refused(board({ others: [{ id: "host", gx: 5, gy: 1 }] }));
    await refused(board({ others: [{ id: "host", gx: 2, gy: 1, disposition: 1, type: "npc" }] }));
    await refused(board({ others: [{ id: "host", gx: 2, gy: 1, type: "character" }] }));
    await refused(board({ others: [{ id: "host", gx: 2, gy: 1 }] }), "t-nobody");
    const dead = board({ others: [{ id: "host", gx: 2, gy: 1 }] });
    dead.by("host").isDefeated = true;
    await refused(dead);
  });
  it("accepts a player character the GM marked with this guardian's token id, and not one marked for another guardian", async () => {
    const mk = (flag) => board({ guardian: "Tattoo Guardian", others: [{ id: "host", gx: 2, gy: 1, disposition: 1, type: "character", flags: { guardianWard: flag } }] });
    expect(await doBond(mk("t-g"), "t-host", {}, "Tattoo Guardian")).toMatchObject({ performed: true });
    const other = mk("t-someone");
    expect(await doBond(other, "t-host", {}, "Tattoo Guardian")).toEqual({ performed: false });
    expect(other.g.actor.setFlag).not.toHaveBeenCalled();
  });
  it("rolls back the record, the hidden flag and the position when the move throws, and reports not performed", async () => {
    const w = board({ guardianAt: [1, 1], others: [{ id: "host", gx: 2, gy: 1 }] });
    w.g.token.move = vi.fn(async () => { throw new Error("blocked"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await doBond(w);
    expect(out).toEqual({ performed: false });
    expect(w.g.actor.flags.bond).toBeUndefined();
    expect(w.g.token.hidden).toBe(false);
    expect(posOf(w.g.token)).toEqual([1, 1]);
  });
  it("rolls back the record when hiding the token throws (before any move)", async () => {
    const w = board({ others: [{ id: "host", gx: 2, gy: 1 }] });
    w.g.token.update = vi.fn(async () => { throw new Error("no permission"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await doBond(w)).toEqual({ performed: false });
    expect(w.g.actor.flags.bond).toBeUndefined();
    expect(w.g.token.move).not.toHaveBeenCalled();
  });
  it("is refused for an entry that is not a bond entry (a release entry cannot bond)", async () => {
    const w = board({ others: [{ id: "host", gx: 2, gy: 1 }] });
    expect(await performBond(w.combat, w.g, releaseItem(), releaseEntry(), "t-host", {})).toEqual({ performed: false });
    expect(w.g.actor.setFlag).not.toHaveBeenCalled();
  });
});

describe("performRelease", () => {
  const bonded = (extra = {}) => board({ record: { hostTokenId: "t-host", state: "bonded" }, guardianAt: [3, 3], others: [{ id: "host", gx: 3, gy: 3 }], ...extra });
  const hide = (w) => { w.g.token.hidden = true; return w; };

  it("sets the record to free (host kept as the ward), unhides the token on a free square adjacent to the host, not the host's", async () => {
    const w = hide(bonded());
    const out = await doRelease(w);
    expect(out).toMatchObject({ performed: true, tone: "success" });
    expect(w.g.actor.flags.bond).toEqual({ hostTokenId: "t-host", state: "free" });
    expect(w.g.token.hidden).toBe(false);
    const [gx, gy] = posOf(w.g.token);
    expect([gx, gy]).not.toEqual([3, 3]);
    expect(Math.max(Math.abs(gx - 3), Math.abs(gy - 3))).toBe(1);
  });
  it("skips squares occupied by visible tokens, and ignores hidden ones (another bonded guardian sits on its host's square)", async () => {
    const w = bonded({ others: [{ id: "host", gx: 3, gy: 3 }, { id: "a", gx: 2, gy: 2 }, { id: "b", gx: 3, gy: 2 }, { id: "c", gx: 4, gy: 2 }, { id: "d", gx: 2, gy: 3, hidden: true }] });
    hide(w);
    await doRelease(w);
    const taken = ["2,2", "3,2", "4,2"];
    expect(taken).not.toContain(posOf(w.g.token).join(","));
    expect(w.g.token.hidden).toBe(false);
  });
  it("refuses and leaves the guardian bonded and hidden when every adjacent square is occupied", async () => {
    const ring = [[2, 2], [3, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4], [4, 4]].map(([gx, gy], i) => ({ id: `r${i}`, gx, gy }));
    const w = hide(bonded({ others: [{ id: "host", gx: 3, gy: 3 }, ...ring] }));
    expect(await doRelease(w)).toEqual({ performed: false });
    expect(w.g.actor.flags.bond).toEqual({ hostTokenId: "t-host", state: "bonded" });
    expect(w.g.token.hidden).toBe(true);
    expect(posOf(w.g.token)).toEqual([3, 3]);
  });
  it("lands adjacent to a Large (2x2) host on its far side when the near side is full, never inside it", async () => {
    const near = [[2, 2], [3, 2], [4, 2], [2, 3], [2, 4], [3, 4], [4, 4]].map(([gx, gy], i) => ({ id: `n${i}`, gx, gy }));
    const w = hide(board({ record: { hostTokenId: "t-host", state: "bonded" }, guardianAt: [3, 3], others: [{ id: "host", gx: 3, gy: 3, size: 2 }, ...near] }));
    await doRelease(w);
    const [gx, gy] = posOf(w.g.token);
    expect(w.g.token.hidden).toBe(false);
    expect([gx >= 3 && gx <= 4 && gy >= 3 && gy <= 4]).toEqual([false]);
    expect(gx === 5 && gy >= 2 && gy <= 5).toBe(true);
  });
  it("never lands outside the scene rectangle", async () => {
    const w = hide(board({ record: { hostTokenId: "t-host", state: "bonded" }, guardianAt: [0, 0], rect: { x: 0, y: 0, width: 5 * G, height: 5 * G }, others: [{ id: "host", gx: 0, gy: 0 }] }));
    await doRelease(w);
    const [gx, gy] = posOf(w.g.token);
    expect(gx).toBeGreaterThanOrEqual(0);
    expect(gy).toBeGreaterThanOrEqual(0);
    expect(w.g.token.hidden).toBe(false);
  });
  it("does not step through a wall: with the free squares all behind a blocking wall it refuses, and without the wall it lands there", async () => {
    // host at (3,3); every square on its own side of the wall at x=400 is taken, so only the three squares east of it are free
    const west = [[2, 2], [2, 3], [2, 4], [3, 2], [3, 4]].map(([gx, gy], i) => ({ id: `w${i}`, gx, gy }));
    const make = (wall) => {
      const w = hide(bonded({ others: [{ id: "host", gx: 3, gy: 3 }, ...west] }));
      if (wall) w.scene.walls = { contents: [{ move: 20, door: 0, ds: 0, c: [4 * G, 0, 4 * G, 12 * G] }] };
      return w;
    };
    const walled = make(true);
    expect(await doRelease(walled)).toEqual({ performed: false });
    expect(walled.g.token.hidden).toBe(true);
    expect(walled.g.actor.flags.bond.state).toBe("bonded");
    const open = make(false);
    expect((await doRelease(open)).performed).toBe(true);
    expect(posOf(open.g.token)[0]).toBe(4);
  });
  it("is refused when the guardian is not bonded (free, or no record): nothing is written", async () => {
    for (const record of [{ hostTokenId: "t-host", state: "free" }, null]) {
      const w = board({ record, guardianAt: [3, 3], others: [{ id: "host", gx: 3, gy: 3 }] });
      expect(await doRelease(w), JSON.stringify(record)).toEqual({ performed: false });
      expect(w.g.actor.setFlag).not.toHaveBeenCalled();
      expect(w.g.token.update).not.toHaveBeenCalled();
    }
  });
  it("is refused for an entry that is not a release entry", async () => {
    const w = hide(bonded());
    expect(await performRelease(w.combat, w.g, bondItem(), bondEntry(), {})).toEqual({ performed: false });
    expect(w.g.actor.flags.bond.state).toBe("bonded");
  });
  it("rolls the record and the hidden flag back when the placement throws", async () => {
    const w = hide(bonded());
    w.g.token.move = vi.fn(async () => { throw new Error("blocked"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await doRelease(w)).toEqual({ performed: false });
    expect(w.g.actor.flags.bond).toEqual({ hostTokenId: "t-host", state: "bonded" });
    expect(w.g.token.hidden).toBe(true);
    expect(posOf(w.g.token)).toEqual([3, 3]);
  });
});

describe("bondedCandidateFilter", () => {
  const list = [
    { id: "move", type: "move" }, { id: "strike", type: "strike" }, { id: "npcSelf:a", type: "npcSelf", family: "armyGrab" },
    { id: "bond", type: "npcSelf", family: "bond" }, { id: "release", type: "npcSelf", family: "release" }, { id: "end", type: "endTurn" },
  ];
  const withRecord = (record) => { const w = board({ record, others: [{ id: "host", gx: 2, gy: 1 }] }); return w; };
  it("keeps only Peel Away / Fly Free and End Turn while bonded", () => {
    const w = withRecord({ hostTokenId: "t-host", state: "bonded" });
    expect(bondedCandidateFilter(list, w.g.actor, w.scene).map((c) => c.id)).toEqual(["release", "end"]);
  });
  it("returns the same array while free or unbonded", () => {
    for (const record of [{ hostTokenId: "t-host", state: "free" }, null]) {
      const w = withRecord(record);
      expect(bondedCandidateFilter(list, w.g.actor, w.scene)).toBe(list);
    }
  });
  it("a record whose host token is gone reads as unbonded, so nothing is dropped", () => {
    const w = withRecord({ hostTokenId: "t-gone", state: "bonded" });
    expect(bondedCandidateFilter(list, w.g.actor, w.scene)).toBe(list);
  });
});

describe("isHiddenBondedGuardian", () => {
  it("is true only for a hidden token whose actor is bonded", () => {
    const c = (hidden, record) => { const w = board({ record, others: [{ id: "host", gx: 2, gy: 1 }] }); w.g.token.hidden = hidden; return w.g; };
    expect(isHiddenBondedGuardian(c(true, { hostTokenId: "t-host", state: "bonded" }))).toBe(true);
    expect(isHiddenBondedGuardian(c(false, { hostTokenId: "t-host", state: "bonded" }))).toBe(false);
    expect(isHiddenBondedGuardian(c(true, { hostTokenId: "t-host", state: "free" }))).toBe(false);
    expect(isHiddenBondedGuardian(c(true, null))).toBe(false);
    expect(isHiddenBondedGuardian({ token: { hidden: true }, actor: {} })).toBe(false);
    expect(isHiddenBondedGuardian(null)).toBe(false);
  });
});

// ---- the real pipeline ------------------------------------------------------------------------------------------

describe.each([["Chakanaj", "Bond with Host", "Peel Away"], ["Tattoo Guardian", "Bond with Ward", "Fly Free"], ["Thorn Guardian", "Bond with Ward", "Fly Free"]])(
  "the real pack items through getPendingAgentTurn and applyAgentDecision: %s",
  (guardian, bondName, releaseName) => {
    const setup = () => {
      const bondIt = realItem(guardian, bondName, "i-bond");
      const releaseIt = realItem(guardian, releaseName, "i-release");
      const strike = realItem(guardian, "Interpose", "i-interpose");
      const w = board({
        guardian, items: [bondIt, releaseIt, strike], guardianAt: [1, 1],
        others: [{ id: "host", gx: 2, gy: 1 }, { id: "foe", gx: 6, gy: 1, disposition: 1, type: "character" }],
      });
      w.g.actor.system.actions = [];
      const pick = (item, targetId = null) => ({ type: "npcSelf", slug: actionItemSlug(item), targetId, rationale: "test" });
      const setPicks = async (picks) => w.combat.setFlag(MODULE, "agentTurnState", { ...turnState(w.combat), maneuverPicks: picks });
      return { w, bondIt, releaseIt, pick, setPicks };
    };

    it("offers Bond for the adjacent willing ally and not Peel Away / Fly Free; bonding hides and co-locates the guardian; then only release and End Turn are offered; releasing unhides it adjacent", async () => {
      const { w, bondIt, releaseIt, pick, setPicks } = setup();
      await setPicks([pick(bondIt, "host")]);
      const first = await getPendingAgentTurn(w.combat);
      const ids = first.candidates.map((c) => c.id);
      expect(ids).toContain("npcSelf:i-bond:host");
      expect(ids.some((id) => id.startsWith("npcSelf:i-release"))).toBe(false);
      expect(first.npcSelfVocabulary.find((v) => v.family === "bond")).toMatchObject({ cost: 1, targetId: "host", name: bondName });

      await applyAgentDecision(w.combat, "g", "npcSelf:i-bond:host", "bond");
      expect(w.g.actor.flags.bond).toEqual({ hostTokenId: "t-host", state: "bonded" });
      expect(w.g.token.hidden).toBe(true);
      expect(posOf(w.g.token)).toEqual([2, 1]);
      expect(bondIt.toMessage).toHaveBeenCalledTimes(1);
      expect(turnState(w.combat).actionsRemaining).toBe(2);

      await setPicks([pick(releaseIt)]);
      const second = await getPendingAgentTurn(w.combat);
      const kinds = second.candidates.map((c) => c.type + (c.family ? `:${c.family}` : ""));
      expect(kinds.filter((k) => k !== "npcSelf:release" && k !== "endTurn")).toEqual([]);
      expect(kinds).toContain("npcSelf:release");
      expect(kinds).toContain("endTurn");

      await applyAgentDecision(w.combat, "g", "npcSelf:i-release", "free");
      expect(w.g.actor.flags.bond).toEqual({ hostTokenId: "t-host", state: "free" });
      expect(w.g.token.hidden).toBe(false);
      const [gx, gy] = posOf(w.g.token);
      expect([gx, gy]).not.toEqual([2, 1]);
      expect(Math.max(Math.abs(gx - 2), Math.abs(gy - 1))).toBe(1);
      expect(releaseIt.toMessage).toHaveBeenCalledTimes(1);
    });

    it("a stale pick: Bond chosen, then the host moves out of reach before it runs, spends nothing and writes nothing", async () => {
      const { w, bondIt, pick, setPicks } = setup();
      await setPicks([pick(bondIt, "host")]);
      await getPendingAgentTurn(w.combat);
      w.by("host").token.x = 8 * G;
      const out = await applyAgentDecision(w.combat, "g", "npcSelf:i-bond:host", "bond");
      expect(out).toBeNull();
      expect(w.g.actor.flags.bond).toBeUndefined();
      expect(w.g.token.hidden).toBe(false);
    });

    it("a changed item text disables it: no Bond candidate is offered and nothing else takes its place", async () => {
      const { w, bondIt, pick, setPicks } = setup();
      bondIt.system.description.value = bondIt.system.description.value.replace("adjacent", "nearby");
      await setPicks([pick(bondIt, "host")]);
      const pending = await getPendingAgentTurn(w.combat);
      expect(pending.candidates.some((c) => c.id.startsWith("npcSelf:i-bond"))).toBe(false);
    });

    it("the foe's own candidate list never targets the hidden bonded guardian, and the host stays targetable", async () => {
      const { w, bondIt, pick, setPicks } = setup();
      await setPicks([pick(bondIt, "host")]);
      await getPendingAgentTurn(w.combat);
      await applyAgentDecision(w.combat, "g", "npcSelf:i-bond:host", "bond");
      // the foe (a hostile-to-the-guardians PC fixture) is now the combatant due; give it a Strike
      const foe = w.by("foe");
      foe.getFlag = (_m, k) => ({ agentControlled: true })[k];
      foe.actor.system.actions = [{ type: "strike", ready: true, slug: "claw", label: "Claw", traits: [], variants: [{ roll: vi.fn(async () => {}) }], item: { slug: "claw", isRanged: false, system: {} } }];
      foe.token.x = 3 * G;
      foe.token.disposition = 1;
      w.combat.combatant = foe;
      await w.combat.setFlag(MODULE, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null, counter: 2 });
      const pending = await getPendingAgentTurn(w.combat);
      expect(pending.context.opponents.map((o) => o.id)).toEqual(["host"]);
      expect(pending.candidates.some((c) => c.id === "strike:claw:host")).toBe(true);
      expect(JSON.stringify(pending.candidates)).not.toContain('"g"');
    });
  },
);

describe("bondCandidates on a Collection-shaped scene (the live shape)", () => {
  it("matches the plain fixture result: a Collection-like scene.tokens (get + iterator) reads the same bond", () => {
    const w = board({ record: { hostTokenId: "t-host", state: "bonded" }, others: [{ id: "host", gx: 1, gy: 1 }] });
    const found = bondCandidates({ combat: w.combat, combatant: w.g, item: releaseItem(), entry: releaseEntry(), deps: {} });
    expect(found).toHaveLength(1);
    expect(found[0].affectedIds).toEqual(["host"]);
  });
});
