import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateGrantTable, grantAllies, allyReactionGrantEntries, grantEntryFor, setGrantTable } from "../scripts/ally-reaction-grants.mjs";
import { grantSetup, realGrantCore, pf2eDistanceFeet, G, TEXTS } from "./helpers/ally-reaction-grants-fixture.mjs";

// #1949 Task 3 (offer): who I Am the Law! and Bark Orders grant a reaction to. The user's item is the real pf2e 8.7.2 one; the collaborators are the real
// leaf readers (combatantAllies, pf2eDistanceFeet, actorHasCondition, getReactionUsed, hearsAndUnderstands, npcStrikeActions, inStrikeReach ...), run on a
// plain board and on the live shapes (a Collection of combatants and conditions, the live `reactionUsed` record, a prepared item).
const { entries } = validateGrantTable(JSON.parse(readFileSync(new URL("../data/npc-ally-reaction-grants.json", import.meta.url), "utf8")));
const entryFor = (item) => grantEntryFor(item, entries);
beforeAll(() => setGrantTable(entries));
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const ids = (list) => list.map((c) => c.id);
const offer = (s, { actions = 3, core = realGrantCore().core } = {}) => allyReactionGrantEntries(s.combat, s.user, s.item, entryFor(s.item), actions, core);
const chosen = (s, core = realGrantCore().core) => grantAllies(s.combat, s.user, entryFor(s.item), core);
const REACH = { reach: 25 }; // five squares: every ally on these boards reaches the foe at gx 4

describe.each([[false], [true]])("I Am the Law!: who is chosen (live shape %s)", (live) => {
  const board = (extra = {}) => grantSetup({ which: "law", live, foes: [{ id: "foe", gx: 4 }], ...extra });
  it("a lower-level AI ally within 60 feet with a foe in reach is offered once, as one 2-action entry naming it", () => {
    const s = board({ allies: [{ id: "ally", gx: 3 }] });
    const out = offer(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ itemId: s.item.id, name: "I Am the Law!", family: "allyReactionGrant", cost: 2, targetId: null, affectedIds: ["ally"], tier: 2 });
    expect(out[0].slug).toBe("i-am-the-law");
    expect(out[0].summary).toBe("I Am the Law!: ally Strikes at once with a +2 status bonus (a reaction)");
  });
  it("is not offered with fewer actions than its cost", () => {
    expect(offer(board(), { actions: 1 })).toEqual([]);
    expect(offer(board(), { actions: 2 })).toHaveLength(1);
  });
  it("lists at most three allies, best Strike modifier first, then distance to the user, then name", () => {
    const s = board({
      allies: [
        { id: "e", gx: 3, mod: 8, ...REACH }, { id: "d", gx: 2, mod: 12, ...REACH }, { id: "c", gx: 5, mod: 12, ...REACH },
        { id: "b", gx: 2, mod: 12, ...REACH }, { id: "a", gx: 6, mod: 15, ...REACH },
      ],
    });
    expect(ids(chosen(s))).toEqual(["a", "b", "d"]); // 15; then the two nearest of the 12s (2 squares: b before d by name); c (5 squares) and e (8) are cut
    expect(offer(s)[0].affectedIds).toEqual(["a", "b", "d"]);
  });
  it("skips a spent reaction, a player-controlled ally, a defeated, Dying or Unconscious one, an equal- or higher-level one and one beyond 60 feet", () => {
    const s = board({
      spent: ["spent"],
      allies: [
        { id: "spent", gx: 3 }, { id: "player", gx: 3, agent: false }, { id: "dead", gx: 3, defeated: true }, { id: "dying", gx: 3, conditions: ["dying"] },
        { id: "out", gx: 3, conditions: ["unconscious"] }, { id: "equal", gx: 3, level: 15 }, { id: "higher", gx: 3, level: 16 }, { id: "ghost", gx: 3, noActor: true },
        { id: "far", gx: 13, ...REACH }, { id: "ok", gx: 3 },
      ],
      foes: [{ id: "foe", gx: 4 }, { id: "farfoe", gx: 14 }],
    });
    expect(ids(chosen(s))).toEqual(["ok"]);
  });
  it("a prone or otherwise hampered ally is still chosen (only Dying and Unconscious bar it); a ally one level lower is chosen", () => {
    expect(ids(chosen(board({ allies: [{ id: "a", gx: 3, level: 14, conditions: ["prone", "frightened"] }] })))).toEqual(["a"]);
  });
  it("a distance is measured in feet by the system's rule: 60 feet is chosen, 65 is not", () => {
    const near = board({ allies: [{ id: "edge", gx: 12, ...REACH }], foes: [{ id: "foe", gx: 13 }] });
    const far = board({ allies: [{ id: "far", gx: 13, ...REACH }], foes: [{ id: "foe", gx: 14 }] });
    expect(pf2eDistanceFeet(near.user.token, near.allies[0].token, G, 5)).toBe(60);
    expect(pf2eDistanceFeet(far.user.token, far.allies[0].token, G, 5)).toBe(65);
    expect(ids(chosen(near))).toEqual(["edge"]);
    expect(ids(chosen(far))).toEqual([]);
  });
  it("an unreadable level (the ally's or the user's) excludes the ally", () => {
    const s = board({ allies: [{ id: "a", gx: 3 }] });
    s.allies[0].actor.system.details.level = undefined;
    expect(ids(chosen(s))).toEqual([]);
    const t = board({ allies: [{ id: "a", gx: 3 }] });
    t.user.actor.system.details.level = undefined;
    expect(ids(chosen(t))).toEqual([]);
  });
  it("an ally that cannot hear and understand the order (Deafened, no shared language) or a silenced user chooses nobody (auditory, linguistic)", () => {
    const s = board({ allies: [{ id: "deaf", gx: 3, conditions: ["deafened"] }, { id: "alien", gx: 3, languages: ["aklo"] }, { id: "ok", gx: 3 }] });
    expect(ids(chosen(s))).toEqual(["ok"]);
    const quiet = board({ userConditions: ["silenced"] });
    expect(ids(chosen(quiet))).toEqual([]);
  });
  it("an ally with no ready melee Strike (none, only a ranged one, or one that is not ready) or with no foe in its reach is not chosen", () => {
    expect(ids(chosen(board({ allies: [{ id: "a", gx: 3, strikes: [] }] })))).toEqual([]);
    expect(ids(chosen(board({ allies: [{ id: "a", gx: 3, rangedOnly: true }] })))).toEqual([]);
    const s = board();
    s.strikes.ally[0].ready = false;
    expect(ids(chosen(s))).toEqual([]);
    expect(ids(chosen(board({ allies: [{ id: "a", gx: 1 }], foes: [{ id: "foe", gx: 9 }] })))).toEqual([]); // five squares between them, 1 square of reach
  });
  it("nothing is offered with no foe or no AI-controlled ally", () => {
    expect(offer(board({ foes: [] }))).toEqual([]);
    expect(offer(board({ allies: [{ id: "player", gx: 3, agent: false }] }))).toEqual([]);
    expect(offer(board({ allies: [] }))).toEqual([]);
  });
  it("reads the live reactionUsed record: an ally spent in an EARLIER round is chosen again", () => {
    const s = board({ spent: ["ally"] });
    expect(ids(chosen(s))).toEqual([]);
    s.combat.round = 2;
    expect(ids(chosen(s))).toEqual(["ally"]);
  });
});

describe("a changed text offers nothing", () => {
  it("the entry is gone, so the builder offers no entry and the chooser nothing", () => {
    const s = grantSetup({ which: "law" });
    s.item.system.description.value = s.item.system.description.value.replace("Up to three", "Up to four");
    expect(entryFor(s.item)).toBeNull();
    expect(allyReactionGrantEntries(s.combat, s.user, s.item, null, 3, realGrantCore().core)).toEqual([]);
    expect(grantAllies(s.combat, s.user, null, realGrantCore().core)).toEqual([]);
  });
});

describe.each([["laslunn"], ["kholo"]])("Bark Orders (%s): who is chosen", (which) => {
  describe.each([[false], [true]])("live shape %s", (live) => {
    const board = (extra = {}) => grantSetup({ which, live, foes: [{ id: "foe", gx: 9 }], ...extra });
    it("an AI ally that hears and understands, with no foe in its reach, is offered once as one 1-action entry", () => {
      const s = board({ allies: [{ id: "ally", gx: 3 }] });
      const out = offer(s);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ name: "Bark Orders", family: "allyReactionGrant", cost: 1, targetId: null, affectedIds: ["ally"] });
      expect(out[0].slug).toBe("bark-orders");
      expect(out[0].summary).toBe("Bark Orders: ally Steps 5 feet toward the nearest foe (a reaction)");
    });
    it("lists every qualifying ally nearest to a foe first, then by name; any level qualifies and no distance is measured", () => {
      const s = board({ allies: [{ id: "b", gx: 2, level: 30 }, { id: "a", gx: 2, level: TEXTS[which].level }, { id: "c", gx: 6, level: 1 }, { id: "far", gx: 25 }], foes: [{ id: "foe", gx: 29 }] });
      expect(ids(chosen(s))).toEqual(["far", "c", "a", "b"]);
    });
    it("skips a Deafened ally, one with no shared language, a silenced user's allies, a player, a defeated, Dying, Unconscious or spent ally", () => {
      const s = board({
        spent: ["spent"],
        allies: [
          { id: "deaf", gx: 3, conditions: ["deafened"] }, { id: "alien", gx: 3, languages: ["aklo"] }, { id: "player", gx: 3, agent: false }, { id: "dead", gx: 3, defeated: true },
          { id: "dying", gx: 3, conditions: ["dying"] }, { id: "out", gx: 3, conditions: ["unconscious"] }, { id: "spent", gx: 3 }, { id: "ok", gx: 3 },
        ],
      });
      expect(ids(chosen(s))).toEqual(["ok"]);
      expect(ids(chosen(board({ userConditions: ["silenced"] })))).toEqual([]);
    });
    it("an ally with a foe already in reach declines (is not chosen); one with no Strike has the 5-foot reach every creature has", () => {
      const s = board({ allies: [{ id: "engaged", gx: 8 }, { id: "free", gx: 3 }, { id: "caster", gx: 7, strikes: [] }, { id: "casterNear", gx: 8, strikes: [] }] });
      expect(ids(chosen(s))).toEqual(["caster", "free"]);
      const s2 = board({ allies: [{ id: "longReach", gx: 5, ...REACH }] });
      expect(ids(chosen(s2))).toEqual([]); // 4 squares from the foe, 5 squares of reach
    });
    it("an ally whose land Speed is under 10 feet cannot Step (Step needs Speed 10 feet)", () => {
      expect(ids(chosen(board({ allies: [{ id: "slow", gx: 3, speed: 5 }, { id: "stuck", gx: 3, speed: 0 }, { id: "ok", gx: 3 }] })))).toEqual(["ok"]);
    });
    it("nothing is offered with no foe, no AI ally or too few actions; a cost of 1 fits", () => {
      expect(offer(board({ foes: [] }))).toEqual([]);
      expect(offer(board({ allies: [{ id: "player", gx: 3, agent: false }] }))).toEqual([]);
      expect(offer(board(), { actions: 0 })).toEqual([]);
      expect(offer(board(), { actions: 1 })).toHaveLength(1);
    });
  });
});
