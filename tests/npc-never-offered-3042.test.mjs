import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, allySingleEntryFor, setAllySingleTable, LEFT_OUT } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { SCREEN_ABILITY_TICKETS, UNMODELED_TARGET_GROUPS, isOwned } from "../tools/npc-self-audit.mjs";
import { installGlobals, makeCombat } from "./helpers/feat-execution-fixture.mjs";
import { member, putTokensOnScene } from "./helpers/troop-defence-fixture.mjs";

// #3042 Task 2: the fourteen abilities of the unmodeled-target batch that are correctly NEVER offered, each with the reason the spec gives, in
// LEFT_OUT (the ally-single table's record), in the audit tool's SCREEN_ABILITY_TICKETS (an explicit `neverOffered`, no group) and in the golden;
// and each real text stays unoffered through the real parse and the real turn. Ninth Army Bodyguard's Defense is NOT among them: its text differs
// from the spec's, so it stays an unowned-by-reason row of group B.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const golden = load("tests/fixtures/npc-self-ability-audit.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));

const NEVER = ["Word of Vigor", "Living Shield", "Vitality of Hell", "Eat a Pickle", "Bound in Death", "Serve Tea", "Profane Gift", "Raise Defenses", "Fox's Wager",
  "Gift of Hospitality", "Pilgrim's Ward", "Inspire Envoy", "Inspiration", "Bond in Light"];
const REASON = {
  "Living Shield": /Archon's Protection/,
  "Fox's Wager": /captured/,
  "Gift of Hospitality": /acts hostile/,
  "Pilgrim's Ward": /edicts and anathemas/,
  "Inspire Envoy": /daily preparations/,
  "Inspiration": /good standing/,
  "Bond in Light": /divert/,
};

describe("LEFT_OUT records the fourteen never-offered abilities (#3042)", () => {
  it("names each with a reason, and Mend Soul (modeled) is gone", () => {
    for (const name of NEVER) {
      const row = LEFT_OUT.find((l) => l.name === name);
      expect(row, name).toBeTruthy();
      expect(row.reason.length, name).toBeGreaterThan(60);
    }
    for (const [name, re] of Object.entries(REASON)) expect(LEFT_OUT.find((l) => l.name === name).reason, name).toMatch(re);
    expect(LEFT_OUT.some((l) => l.name === "Mend Soul")).toBe(false);
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual([...NEVER, "Restore My Masterpiece"].sort()); // #3224: Bodyguard's Defense (the Ninth Army text) is an entry now, not a LEFT_OUT row
    expect(new Set(LEFT_OUT.map((l) => l.name)).size).toBe(LEFT_OUT.length);
  });
  it("the three bargain reasons say why: nothing in the module tracks the social condition, and combat end sweeps the effect", () => {
    for (const name of ["Fox's Wager", "Gift of Hospitality", "Pilgrim's Ward", "Inspire Envoy", "Inspiration"]) expect(LEFT_OUT.find((l) => l.name === name).reason, name).toMatch(/(never ends|cannot track|no model)/i);
  });
  it("Fox's Wager's reason also names the unflipped foxs-wager roll option", () => {
    expect(LEFT_OUT.find((l) => l.name === "Fox's Wager").reason).toMatch(/foxs-wager/);
  });
  it("the slice carries a real text of each never-offered ability (the audit covers them all)", () => {
    for (const name of NEVER) expect(slice.leftOut.some((f) => f.name === name), name).toBe(true);
  });
});

describe("each real never-offered text produces no offer through the real parse", () => {
  it("no entry matches and the parse gives no reviewed single-ally entry", () => {
    for (const f of slice.leftOut.filter((x) => NEVER.includes(x.name))) {
      const item = { ...structuredClone(f.item), system: { ...structuredClone(f.item.system), actions: f.item.system.actions ?? { value: 1 } } };
      expect(allySingleEntryFor(item, entries), `${f.name} ${f.descriptionHash}`).toBeNull();
      expect(parseSelfAbility(item)?.allySingleEntryKey ?? null, `${f.name} ${f.descriptionHash}`).toBeNull();
    }
  });
});

describe.each([[false], [true]])("each real never-offered text stays unoffered through the real turn (live shape %s)", (live) => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    globalThis.fromUuid = vi.fn(async () => null);
    setAllySingleTable(entries);
  });
  afterEach(() => setAllySingleTable(null));
  const mk = (id, gx, gy, opts) => {
    const c = member(id, gx, gy, { traits: ["humanoid"], ...opts });
    c.actor.attributes = { ...(c.actor.attributes ?? {}), immunities: [] };
    c.actor.system.attributes = { ...(c.actor.system.attributes ?? {}), hp: { value: 10, max: 20, temp: 0 } };
    if (live) c.actor.traits = new Set(opts.traits ?? ["humanoid"]);
    return c;
  };
  it.each(NEVER)("%s", async (name) => {
    for (const f of slice.leftOut.filter((x) => x.name === name)) {
      const item = { ...structuredClone(f.item), id: "ab1", slug: null, uuid: "Actor.grd.Item.ab1", system: { ...structuredClone(f.item.system), actions: f.item.system.actions ?? { value: 1 } }, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
      const grd = mk("grd", 1, 1, { name: f.actors[0], items: [item], level: 5 });
      const adj = mk("adj", 2, 1, { name: "Ally" });
      const combat = makeCombat(grd, [adj], { picks: [], actionsRemaining: 3, width: 24 });
      combat.turns = [grd, adj];
      putTokensOnScene(combat);
      const offered = (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((v) => v.name === name);
      expect(offered, `${f.actors[0]}: ${name} ${f.descriptionHash}`).toEqual([]);
    }
  });
});

describe("the audit tool and the golden (#3042)", () => {
  it("each never-offered ability has an explicit neverOffered reason, equal to its LEFT_OUT reason, and is in no group", () => {
    const grouped = new Set(Object.values(UNMODELED_TARGET_GROUPS).flatMap((g) => g.abilities));
    for (const name of NEVER) {
      expect(typeof SCREEN_ABILITY_TICKETS[name]?.neverOffered, name).toBe("string");
      expect(SCREEN_ABILITY_TICKETS[name].neverOffered, name).toBe(LEFT_OUT.find((l) => l.name === name).reason);
      expect(grouped.has(name), `${name} must have left its group`).toBe(false);
      expect(golden.abilityTickets[name], name).toEqual({ neverOffered: LEFT_OUT.find((l) => l.name === name).reason });
      expect(isOwned(golden.abilityTickets[name])).toBe(true);
    }
  });
  it("group B is gone (#3224: the Ninth Army Bodyguard's Defense is modeled); I Am the Law! is modeled (#1949: the reaction-grant table)", () => {
    expect(UNMODELED_TARGET_GROUPS.B).toBeUndefined();
    expect(golden.abilityTickets["Bodyguard's Defense"]).toBeUndefined(); // #3224: no unmodeledTarget row is left to carry the ticket
    expect(golden.abilityTickets["I Am the Law!"]).toBe(1759); // the ticket echo stays with the ability (as Word of Advice's does); its row is handledElsewhere
    expect(golden.rows.filter((r) => r.ability === "I Am the Law!").map((r) => [r.shape, r.handlers])).toEqual([["handledElsewhere", ["allyReactionGrant"]]]);
  });
  it("the modeled rows are offered or handled, the left-out rows stay unmodeledTarget", () => {
    const row = (creature, ability) => golden.rows.find((r) => r.creature === creature && r.ability === ability);
    expect(row("Bodyguard", "Bodyguard's Defense")).toMatchObject({ family: "allyEffectSingle" });
    expect(row("Ninth Army Bodyguard", "Bodyguard's Defense")).toMatchObject({ family: "allyEffectSingle" }); // #3224
    expect(row("Clockwork Soldier", "Activate Defenses")).toMatchObject({ family: "allyEffectSingle" });
    expect(row("Eseneth", "Mend Soul")).toMatchObject({ family: null, shape: "handledElsewhere", handlers: ["grabSave"] });
    for (const name of NEVER) for (const r of golden.rows.filter((x) => x.ability === name && x.family === null)) expect(r.shape, `${r.creature}: ${name}`).not.toBe("handledElsewhere");
    expect(row("Splinter Officer", "Raise Defenses")).toMatchObject({ family: null, shape: "unmodeledTarget" });
    expect(row("Clockwork Infantry", "Raise Defenses")).toMatchObject({ family: "allyEffectSingle" });
  });
});
