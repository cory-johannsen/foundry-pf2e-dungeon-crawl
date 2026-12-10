// tests/dungeon-combat-go-dark-reveal.test.mjs
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { maybeRevealGoDark, handleManualGoDarkReveal } from "../scripts/dungeon-combat.mjs";
import { GO_DARK_REVEAL_FLAG, validateGoDarkRevealTable } from "../scripts/go-dark-reveal.mjs";

// #1394: the Strike seams and the manual attack-roll handler reveal an
// Invisible Go Dark wisp when it uses its named attack.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const fixture = load("tests/fixtures/go-dark-reveal-slice.json");
const TABLE = validateGoDarkRevealTable(load("data/npc-go-dark-reveal.json"));
const GRID = 100;
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const asItem = (src) => ({ ...src, id: src._id, slug: src.system.slug ?? sluggify(src.name) });

function makeWisp({ invisible = true, optionOn = true } = {}) {
  const creature = fixture.creatures.find((c) => c.actor === "Will-o'-Wisp");
  const goDark = asItem(creature.goDark);
  const attack = asItem(creature.attack);
  const conds = new Set(invisible ? ["invisible"] : []);
  const flags = {};
  const actor = {
    id: "wisp",
    name: "Will-o'-Wisp",
    items: [goDark, attack],
    rollOptions: { all: optionOn ? { "go-dark": true } : {} },
    hasCondition: (s) => conds.has(s),
    increaseCondition: vi.fn(async (s) => { conds.add(s); }),
    decreaseCondition: vi.fn(async (s) => { conds.delete(s); }),
    getFlag: vi.fn((_m, k) => flags[k]),
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
    getActiveTokens: () => [{ id: "tok", x: 300, y: 400, elevation: 0, parent: { grid: { size: GRID } } }],
    _flags: flags,
  };
  const other = { id: "other", slug: "jaws", name: "Jaws" };
  return { actor, attack, other };
}

describe("maybeRevealGoDark (module-driven Strike)", () => {
  let postChat;
  beforeEach(() => { postChat = vi.fn(async () => {}); });
  const run = (w, item) => maybeRevealGoDark(w.actor, item, { table: TABLE, postChat, grid: GRID });

  it("the shock Strike while Invisible reveals (the seam passes no outcome: hit, miss and critical failure alike)", async () => {
    const w = makeWisp();
    const res = await run(w, w.attack);
    expect(res.applied).toBe(true);
    expect(w.actor.increaseCondition).toHaveBeenCalledWith("hidden");
    expect(w.actor._flags[GO_DARK_REVEAL_FLAG]).toMatchObject({ gx: 3, gy: 4 });
    expect(postChat).toHaveBeenCalledTimes(1);
  });

  it("a different Strike does not reveal", async () => {
    const w = makeWisp();
    expect((await run(w, w.other)).applied).toBe(false);
    expect(w.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("the shock Strike while not Invisible does not reveal", async () => {
    const w = makeWisp({ invisible: false });
    expect((await run(w, w.attack)).applied).toBe(false);
    expect(w.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("an actor with no Go Dark entry, or no item, does nothing", async () => {
    const w = makeWisp();
    expect((await maybeRevealGoDark({ ...w.actor, items: [] }, w.attack, { table: TABLE })).applied).toBe(false);
    expect((await run(w, null)).applied).toBe(false);
    expect((await maybeRevealGoDark(null, w.attack, { table: TABLE })).applied).toBe(false);
  });

  it("never throws: a failing dependency is logged and the Strike result stands", async () => {
    const w = makeWisp();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    w.actor.increaseCondition = vi.fn(async () => { throw new Error("boom"); });
    await expect(run(w, w.attack)).resolves.toMatchObject({ applied: false });
    const w2 = makeWisp();
    w2.actor.getActiveTokens = () => { throw new Error("no tokens"); };
    await expect(run(w2, w2.attack)).resolves.toMatchObject({ applied: false });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("a creature without a Go Dark action never loads the table (no fetch on ordinary Strikes)", async () => {
    const fetchSpy = vi.fn(async () => { throw new Error("must not fetch"); });
    const real = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      const res = await maybeRevealGoDark({ id: "orc", name: "Orc", items: [] }, { slug: "club", name: "Club" });
      expect(res.applied).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = real;
    }
  });

  it("no token on the scene does nothing", async () => {
    const w = makeWisp();
    w.actor.getActiveTokens = () => [];
    expect((await run(w, w.attack)).applied).toBe(false);
  });
});

describe("handleManualGoDarkReveal (manual attack roll)", () => {
  const msg = (item, type = "attack-roll", outcome = "failure") => ({ id: "m1", flags: { pf2e: { context: { type, outcome } } }, item });
  let postChat;
  beforeEach(() => { postChat = vi.fn(async () => {}); });
  const deps = (w, over = {}) => ({ table: TABLE, postChat, grid: GRID, isActiveGM: () => true, resolveActor: () => w.actor, ...over });

  it("reveals from an attack-roll for the named attack, whatever the outcome", async () => {
    for (const outcome of ["criticalFailure", "failure", "success", "criticalSuccess"]) {
      const w = makeWisp();
      await handleManualGoDarkReveal(msg(w.attack, "attack-roll", outcome), deps(w));
      expect(w.actor.increaseCondition, outcome).toHaveBeenCalledTimes(1);
    }
  });

  it("ignores damage rolls, other attacks and non-GM clients", async () => {
    const w = makeWisp();
    await handleManualGoDarkReveal(msg(w.attack, "damage-roll"), deps(w));
    await handleManualGoDarkReveal(msg(w.other), deps(w));
    await handleManualGoDarkReveal(msg(w.attack), deps(w, { isActiveGM: () => false }));
    expect(w.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("resolves the item from the pf2e origin uuid when the message carries no item", async () => {
    const w = makeWisp();
    const m = { flags: { pf2e: { context: { type: "attack-roll" }, origin: { uuid: `Actor.wisp.Item.${w.attack.id}` } } } };
    await handleManualGoDarkReveal(m, deps(w));
    expect(w.actor.increaseCondition).toHaveBeenCalledTimes(1);
  });

  it("the module Strike and the manual handler seeing one roll reveal once", async () => {
    const w = makeWisp();
    await Promise.all([
      maybeRevealGoDark(w.actor, w.attack, { table: TABLE, postChat, grid: GRID }),
      handleManualGoDarkReveal(msg(w.attack), deps(w)),
    ]);
    expect(w.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(postChat).toHaveBeenCalledTimes(1);
  });

  it("never throws on a malformed message or a failing resolver", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = makeWisp();
    await expect(handleManualGoDarkReveal(null, deps(w))).resolves.toBeDefined();
    await expect(handleManualGoDarkReveal(msg(w.attack), deps(w, { resolveActor: () => { throw new Error("x"); } }))).resolves.toMatchObject({ applied: false });
    err.mockRestore();
  });
});
