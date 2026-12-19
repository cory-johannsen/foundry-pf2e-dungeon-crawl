import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateAuraEnterTable, loadAuraEnterTable, getAuraEnterTable, setAuraEnterTable, matchAuraEnterEntry, effectiveRadiusFeet,
} from "../scripts/npc-aura-enter.mjs";

// #2545: the reviewed aura enter-trigger table (rows land in Task 2). The row below is a test fixture, never shipped.
// Compendium text of the Warden of Oceans and Rivers' Bioluminescent Maelstrom (howl-of-the-wild-bestiary, read live 2026-12-19).
const REAL_HASH = "17db4207ea02c2";
const REAL_HTML = "<p>30 feet. @Check[will|dc:45|options:area-effect,inflicts:dazzled]</p>\n<hr />\n<p>The warden's wrath conjures a dazzling storm around them that makes the area difficult terrain. Creatures that enter the storm must attempt a Will save. A creature that succeeds at this save is temporarily immune to the luring visuals for 24 hours.</p>\n<hr />\n<p><strong>Success</strong> The creature is unaffected.</p>\n<p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.TkIyaNPgTZFBCCuh]{Dazzled} for 1 round, and for the first action on its next turn, the creature must use a single action to move as close to the warden as possible.</p>\n<p><strong>Critical Failure</strong> The creature is dazzled for as long as it remains in the aura. Whenever the creature begins its turn within the aura, the creature must use the first action of its turn to move as close to the warden as possible. It can attempt a new save at the end of its turn, ending this effect on a success.</p>";
const NAME = "Bioluminescent Maelstrom";

const row = () => ({
  key: "bioluminescent-maelstrom|warden-oceans-rivers", name: NAME, descriptionHash: REAL_HASH, radiusFeet: 30, radiusFlag: "bioluminescentMaelstrom.radius",
  save: { stat: "will", dc: 45 }, creatureFilter: null, immunitySeconds: 86400,
  degrees: {
    failure: { conditions: [{ slug: "dazzled", value: null, until: "endOfNextTurn", sourceFamily: "bioluminescent-maelstrom" }], pull: "nextTurnFirstAction" },
    criticalFailure: { conditions: [{ slug: "dazzled", value: null, whileInAura: true, sourceFamily: "bioluminescent-maelstrom" }], pull: "eachTurnStartInAura", resave: "endOfTurn" },
  },
  difficultTerrainNote: true, reviewer: "test reviewer", approvedBy: "test owner", fixture: { name: NAME, descriptionHash: REAL_HASH },
});
// Compendium shape: a plain object with system.description.value. Live shape: the same text on a PF2e item whose traits are a Set-like and whose parent actor is a live document.
const compendiumItem = (html = REAL_HTML, name = NAME) => ({ name, type: "action", system: { description: { value: html }, traits: { value: ["aura", "primal", "visual", "water"] } } });
const liveItem = (html = REAL_HTML, name = NAME) => ({ name, type: "action", actor: { id: "w1" }, system: { description: { value: html }, traits: { value: ["aura", "primal", "visual", "water"], toggles: {} } }, traits: new Set(["aura", "primal", "visual", "water"]) });

describe("the test row fixture itself", () => {
  it("the real text hashes to the reviewed hash", () => {
    expect(descriptionHash(REAL_HTML)).toBe(REAL_HASH);
  });
});

describe("validateAuraEnterTable", () => {
  it("loads a valid row", () => {
    const r = validateAuraEnterTable({ entries: [row()] });
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].key).toBe("bioluminescent-maelstrom|warden-oceans-rivers");
  });
  it("accepts an empty table (Task 2's row is not shipped yet)", () => {
    expect(validateAuraEnterTable({ entries: [] })).toEqual({ entries: [], problems: [] });
  });
  it("drops a bad row with a problem and keeps the rest", () => {
    const other = { ...row(), key: "other", name: "Other", fixture: { name: "Other", descriptionHash: REAL_HASH } };
    const bad = { ...row(), key: "bad", descriptionHash: "zz" };
    const r = validateAuraEnterTable({ entries: [bad, other] });
    expect(r.entries.map((e) => e.key)).toEqual(["other"]);
    expect(r.problems.join("\n")).toMatch(/descriptionHash/);
  });
  it.each([
    ["a malformed hash", (e) => { e.descriptionHash = "zz"; }],
    ["a missing key", (e) => { delete e.key; }],
    ["a missing name", (e) => { delete e.name; }],
    ["an unknown condition slug", (e) => { e.degrees.failure.conditions[0].slug = "bogus"; }],
    ["a non-boolean whileInAura", (e) => { e.degrees.criticalFailure.conditions[0].whileInAura = "yes"; }],
    ["a condition without a sourceFamily", (e) => { delete e.degrees.failure.conditions[0].sourceFamily; }],
    ["an unknown until", (e) => { e.degrees.failure.conditions[0].until = "never"; }],
    ["a radius of zero", (e) => { e.radiusFeet = 0; }],
    ["a bad save stat", (e) => { e.save.stat = "dexterity"; }],
    ["a non-positive DC", (e) => { e.save.dc = 0; }],
    ["a non-positive immunity", (e) => { e.immunitySeconds = 0; }],
    ["an unknown pull", (e) => { e.degrees.failure.pull = "always"; }],
    ["an unknown resave", (e) => { e.degrees.criticalFailure.resave = "never"; }],
    ["an unknown degree", (e) => { e.degrees.success = { conditions: [] }; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
    ["no approvedBy", (e) => { delete e.approvedBy; }],
    ["a fixture that disagrees with the row", (e) => { e.fixture.descriptionHash = "00000000000000"; }],
    ["a non-boolean difficultTerrainNote", (e) => { e.difficultTerrainNote = "yes"; }],
  ])("rejects a row with %s", (_why, mutate) => {
    const e = row();
    mutate(e);
    const r = validateAuraEnterTable({ entries: [e] });
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("drops a duplicate name+hash and a non-table", () => {
    const dup = { ...row(), key: "another-key" };
    const r = validateAuraEnterTable({ entries: [row(), dup] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join("\n")).toMatch(/duplicate/);
    expect(validateAuraEnterTable(null).entries).toEqual([]);
    expect(validateAuraEnterTable({}).problems).toHaveLength(1);
  });
});

describe("matchAuraEnterEntry", () => {
  const entries = () => [row()];
  it("matches the name and hash, in both the compendium and the live item shape", () => {
    const t = entries();
    expect(matchAuraEnterEntry(t, compendiumItem())).toBe(t[0]);
    expect(matchAuraEnterEntry(t, liveItem())).toBe(t[0]);
  });
  it("returns null for another name, a changed text, null input and a non-array table", () => {
    expect(matchAuraEnterEntry(entries(), compendiumItem(REAL_HTML, "Other"))).toBeNull();
    expect(matchAuraEnterEntry(entries(), compendiumItem(REAL_HTML + "<p>x</p>"))).toBeNull();
    expect(matchAuraEnterEntry(entries(), null)).toBeNull();
    expect(matchAuraEnterEntry(null, compendiumItem())).toBeNull();
  });
  describe("the item's own text must agree with the row (hash made to match so only the text check can refuse)", () => {
    const errSpy = () => vi.spyOn(console, "error").mockImplementation(() => {});
    afterEach(() => vi.restoreAllMocks());
    const rowFor = (html) => { const r = row(); r.descriptionHash = descriptionHash(html); r.fixture.descriptionHash = r.descriptionHash; return [r]; };
    it("a DC of 44 in the text: null and a console error", () => {
      const html = REAL_HTML.replace("dc:45", "dc:44");
      const spy = errSpy();
      expect(matchAuraEnterEntry(rowFor(html), compendiumItem(html))).toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0].join(" "))).toMatch(/44/);
    });
    it("'40 feet' in the text: null and a console error", () => {
      const html = REAL_HTML.replace("30 feet", "40 feet");
      const spy = errSpy();
      expect(matchAuraEnterEntry(rowFor(html), liveItem(html))).toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0].join(" "))).toMatch(/40/);
    });
    it("the matching text (DC 45, 30 feet) matches and logs nothing", () => {
      const spy = errSpy();
      expect(matchAuraEnterEntry(rowFor(REAL_HTML), compendiumItem())).not.toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });
    it("a text with no DC or no radius cannot be confirmed: null", () => {
      for (const html of [REAL_HTML.replace("dc:45", "dc:x"), REAL_HTML.replace("30 feet", "thirty")]) {
        errSpy();
        expect(matchAuraEnterEntry(rowFor(html), compendiumItem(html))).toBeNull();
      }
    });
  });
});

describe("effectiveRadiusFeet", () => {
  const e = row();
  it("is the row's 30 with no flag (compendium shape: no flags at all)", () => {
    expect(effectiveRadiusFeet(e, {})).toBe(30);
    expect(effectiveRadiusFeet(e, null)).toBe(30);
    expect(effectiveRadiusFeet(e, { flags: {} })).toBe(30);
  });
  it("is the live flag when positive: 30 with no bonus, 40 with one All Are One stack, 50 with two", () => {
    expect(effectiveRadiusFeet(e, { flags: { system: { bioluminescentMaelstrom: { radius: 30 } } } })).toBe(30);
    expect(effectiveRadiusFeet(e, { flags: { system: { bioluminescentMaelstrom: { radius: 40 } } } })).toBe(40);
    expect(effectiveRadiusFeet(e, { flags: { system: { bioluminescentMaelstrom: { radius: 50 } } } })).toBe(50);
  });
  it("reads the flags.pf2e alias when flags.system has none (the live actor carries both)", () => {
    expect(effectiveRadiusFeet(e, { flags: { pf2e: { bioluminescentMaelstrom: { radius: 50 } } } })).toBe(50);
    expect(effectiveRadiusFeet(e, { flags: { system: { bioluminescentMaelstrom: { radius: 50 } }, pf2e: { bioluminescentMaelstrom: { radius: 50 } } } })).toBe(50);
  });
  it("falls back to the row for a non-number, zero, negative or NaN flag", () => {
    for (const v of ["50", 0, -10, NaN, null, undefined, {}]) {
      expect(effectiveRadiusFeet(e, { flags: { system: { bioluminescentMaelstrom: { radius: v } } } }), String(v)).toBe(30);
    }
  });
});

describe("the table cache and loader", () => {
  afterEach(() => { setAuraEnterTable(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("set/get round-trips and null clears", () => {
    expect(getAuraEnterTable()).toEqual([]);
    setAuraEnterTable([row()]);
    expect(getAuraEnterTable()).toHaveLength(1);
    setAuraEnterTable(null);
    expect(getAuraEnterTable()).toEqual([]);
  });
  it("loads and validates the shipped file through fetch at the module's data path", async () => {
    const shipped = JSON.parse(readFileSync(new URL("../data/npc-aura-enter-table.json", import.meta.url), "utf8"));
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ entries: [row(), { ...row(), key: "bad", descriptionHash: "zz", name: "B" }] }) }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = await loadAuraEnterTable();
    expect(fetchMock).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/npc-aura-enter-table.json");
    expect(t.map((x) => x.key)).toEqual(["bioluminescent-maelstrom|warden-oceans-rivers"]);
    expect(getAuraEnterTable()).toBe(t);
    expect(console.error).toHaveBeenCalled();
    expect(String(console.error.mock.calls[0][0])).toMatch(/skipping aura-enter entries\[1\]/);
    expect(validateAuraEnterTable(shipped).problems).toEqual([]);
    expect(Array.isArray(shipped.entries)).toBe(true);
  });
  it("never rejects: an HTTP failure leaves the table empty and is retried on the next call", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await loadAuraEnterTable()).toEqual([]);
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ entries: [row()] }) }));
    vi.stubGlobal("fetch", ok);
    expect(await loadAuraEnterTable()).toHaveLength(1);
    await loadAuraEnterTable();
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
