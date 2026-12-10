// tests/go-dark-reveal.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  GO_DARK_REVEAL_FLAG,
  validateGoDarkRevealTable,
  goDarkRevealEntry,
  revealsGoDark,
  revealGoDark,
  shouldClearReveal,
  clearGoDarkReveal,
  loadGoDarkRevealTable,
  cachedGoDarkRevealTable,
  setGoDarkRevealTable,
} from "../scripts/go-dark-reveal.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1394: Go Dark's revealing attack makes the Invisible wisp Hidden until it
// moves. The reviewed table is pinned (by descriptionHash) to the real pf2e
// 8.7.2 Go Dark texts in tests/fixtures/go-dark-reveal-slice.json.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const fixture = load("tests/fixtures/go-dark-reveal-slice.json");
const rawTable = load("data/npc-go-dark-reveal.json");
const TABLE = validateGoDarkRevealTable(rawTable);

const GRID = 100;
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Packs store melee slugs as null; the runtime item.slug is sluggify(name).
const asItem = (src) => ({ ...src, id: src._id, slug: src.system.slug ?? sluggify(src.name) });

function actorFor(creature, { invisible = true, optionOn = true, hidden = false, flag = null } = {}) {
  const goDark = asItem(creature.goDark);
  const attack = asItem(creature.attack);
  const conds = new Set([...(invisible ? ["invisible"] : []), ...(hidden ? ["hidden"] : [])]);
  const flags = flag ? { [GO_DARK_REVEAL_FLAG]: flag } : {};
  const actor = {
    id: `actor-${creature.actor}`,
    name: creature.actor,
    items: [goDark, attack],
    rollOptions: { all: optionOn ? { "go-dark": true } : {} },
    hasCondition: (slug) => conds.has(slug),
    increaseCondition: vi.fn(async (slug) => { conds.add(slug); }),
    decreaseCondition: vi.fn(async (slug) => { conds.delete(slug); }),
    getFlag: vi.fn((_m, k) => flags[k]),
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
    _conds: conds,
    _flags: flags,
  };
  return { actor, goDark, attack };
}

const wisp = (name) => fixture.creatures.find((c) => c.actor === name);
const token = (gx, gy, elevation = 0, extra = {}) => ({ id: "tok", x: gx * GRID, y: gy * GRID, elevation, ...extra });

describe("the shipped table", () => {
  it("validates with no problems and one entry per distinct real Go Dark text", () => {
    expect(TABLE.problems).toEqual([]);
    const hashes = new Set(fixture.creatures.map((c) => c.descriptionHash));
    expect(TABLE.entries.map((e) => e.goDarkHash).sort()).toEqual([...hashes].sort());
  });

  it("the fixture hashes are the real descriptionHash of the real items (the shipped will-o'-wisp hash is 0acd9f2b051865)", () => {
    for (const c of fixture.creatures) expect(descriptionHash(c.goDark.system.description.value), c.actor).toBe(c.descriptionHash);
    expect(wisp("Will-o'-Wisp").descriptionHash).toBe("0acd9f2b051865");
  });

  it("validates against its JSON schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-go-dark-reveal.schema.json"));
    expect(validate(rawTable), JSON.stringify(validate.errors)).toBe(true);
  });

  it("drops a bad or duplicate entry and keeps the rest", () => {
    const good = rawTable.entries[0];
    const res = validateGoDarkRevealTable({ entries: [good, { ...good, attackSlug: "x" }, { creature: "x", goDarkHash: "nope", attackSlug: "shock" }, { ...rawTable.entries[1], attackSlug: "" }] });
    expect(res.entries).toHaveLength(1);
    expect(res.problems.length).toBeGreaterThanOrEqual(3);
    expect(validateGoDarkRevealTable(null).entries).toEqual([]);
  });
});

describe("goDarkRevealEntry: every real wisp matches its own entry", () => {
  it.each(fixture.creatures.map((c) => [c.actor, c]))("%s", (_name, creature) => {
    const { actor, goDark } = actorFor(creature);
    const hit = goDarkRevealEntry(actor, TABLE);
    expect(hit?.goDarkItem).toBe(goDark);
    expect(hit.entry.goDarkHash).toBe(creature.descriptionHash);
    expect(hit.entry.attackSlug).toBe(sluggify(creature.attack.name));
  });

  it("the attack slugs are the real ones: shock for the shock wisps, draining-touch for the dread wisp, touch for the sicklight wisp", () => {
    const slug = (n) => goDarkRevealEntry(actorFor(wisp(n)).actor, TABLE).entry.attackSlug;
    for (const n of ["Will-o'-Wisp", "Urkhas (3-4)", "Urkhas (5-6)", "Gloaming Will-o'-Wisp", "Sacuishu", "Spellvoid", "Will-o'-the-Deep", "Groetan Candle", "Spirit of Stisshak", "Ancient Wisp"]) expect(slug(n)).toBe("shock");
    expect(slug("Dread Wisp")).toBe("draining-touch");
    expect(slug("Sicklight Wisp")).toBe("touch");
  });

  it("a one-word change to the Go Dark text disables the entry", () => {
    const { actor, goDark } = actorFor(wisp("Will-o'-Wisp"));
    goDark.system = { ...goDark.system, description: { value: goDark.system.description.value.replace("until it moves", "until it rests") } };
    expect(goDarkRevealEntry(actor, TABLE)).toBeNull();
  });

  it("no Go Dark item, a same-text item of another name, or a non-action item yields null", () => {
    const { actor, goDark } = actorFor(wisp("Will-o'-Wisp"));
    actor.items = actor.items.filter((i) => i !== goDark);
    expect(goDarkRevealEntry(actor, TABLE)).toBeNull();
    actor.items = [{ ...goDark, name: "Go Darker" }];
    expect(goDarkRevealEntry(actor, TABLE)).toBeNull();
    actor.items = [{ ...goDark, type: "feat" }];
    expect(goDarkRevealEntry(actor, TABLE)).toBeNull();
    expect(goDarkRevealEntry(null, TABLE)).toBeNull();
    expect(goDarkRevealEntry(actor, { entries: [] })).toBeNull();
  });
});

describe("revealsGoDark", () => {
  const setup = (name, opts) => {
    const { actor, attack } = actorFor(wisp(name), opts);
    return { actor, attack, entry: goDarkRevealEntry(actor, TABLE).entry };
  };

  it("the named attack while Invisible with go-dark on reveals", () => {
    const { actor, attack, entry } = setup("Will-o'-Wisp");
    expect(revealsGoDark({ actor, item: attack, entry })).toBe(true);
    const dread = setup("Dread Wisp");
    expect(revealsGoDark({ actor: dread.actor, item: dread.attack, entry: dread.entry })).toBe(true);
  });

  it("a different item or slug does not (the dread wisp's other touch, a will-o'-wisp's other attack)", () => {
    const { actor, entry } = setup("Dread Wisp");
    expect(revealsGoDark({ actor, item: { slug: "wearying-touch", name: "Wearying Touch" }, entry })).toBe(false);
    expect(revealsGoDark({ actor, item: null, entry })).toBe(false);
    expect(revealsGoDark({ actor, item: { slug: "draining-touch" }, entry: null })).toBe(false);
  });

  it("an item with no slug falls back to the sluggified name", () => {
    const { actor, entry } = setup("Dread Wisp");
    expect(revealsGoDark({ actor, item: { name: "Draining Touch" }, entry })).toBe(true);
  });

  it("go-dark off does not reveal, even with the Invisible condition from elsewhere", () => {
    const { actor, attack, entry } = setup("Will-o'-Wisp", { optionOn: false });
    expect(revealsGoDark({ actor, item: attack, entry })).toBe(false);
  });

  it("go-dark on but no Invisible condition (the Hidden suboption was chosen) does not reveal", () => {
    const { actor, attack, entry } = setup("Will-o'-Wisp", { invisible: false });
    expect(revealsGoDark({ actor, item: attack, entry })).toBe(false);
  });
});

describe("revealGoDark", () => {
  let postChat;
  beforeEach(() => { postChat = vi.fn(async () => {}); });
  const run = (actor, tok = token(3, 4, 0)) => revealGoDark({ actor, token: tok, grid: GRID }, { postChat });

  it("adds Hidden once, records the cell and elevation, and posts one line naming the actor", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    const res = await run(actor, token(3, 4, 10));
    expect(res).toEqual({ applied: true });
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(actor.increaseCondition).toHaveBeenCalledWith("hidden");
    expect(actor._flags[GO_DARK_REVEAL_FLAG]).toMatchObject({ gx: 3, gy: 4, elevation: 10 });
    expect(postChat).toHaveBeenCalledTimes(1);
    expect(postChat.mock.calls[0][0]).toContain("Will-o");
    expect(postChat.mock.calls[0][0]).toContain("electricity gives away its position");
  });

  it("escapes the actor name in the chat line", async () => {
    const { actor } = actorFor({ ...wisp("Will-o'-Wisp"), actor: "<b>x</b>" });
    await run(actor);
    expect(postChat.mock.calls[0][0]).not.toContain("<b>x</b>");
  });

  it("a hidden actor from another source gets nothing: no condition, no flag, no chat", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { hidden: true });
    expect(await run(actor)).toEqual({ applied: false, reason: "alreadyHidden" });
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(postChat).not.toHaveBeenCalled();
  });

  it("a second call is alreadyRevealed (the Strike seam and the manual handler seeing one roll reveal once)", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    await run(actor);
    expect(await run(actor)).toEqual({ applied: false, reason: "alreadyRevealed" });
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(postChat).toHaveBeenCalledTimes(1);
  });

  it("two concurrent calls reveal once", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    const [a, b] = await Promise.all([run(actor), run(actor)]);
    expect([a.applied, b.applied].sort()).toEqual([false, true]);
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
  });

  it("a stale flag (Hidden removed by something else) reveals afresh without error", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { flag: { gx: 1, gy: 1, elevation: 0 } });
    expect(await run(actor)).toEqual({ applied: true });
    expect(actor._flags[GO_DARK_REVEAL_FLAG]).toMatchObject({ gx: 3, gy: 4 });
  });

  it("a throwing increaseCondition is applied:false with no flag and no chat, and never throws", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    actor.increaseCondition.mockRejectedValue(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(actor);
    expect(res.applied).toBe(false);
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(postChat).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("a failing flag write takes the condition back out and reports applied:false", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    actor.setFlag.mockRejectedValue(new Error("flag"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(actor);
    expect(res.applied).toBe(false);
    expect(actor.decreaseCondition).toHaveBeenCalledWith("hidden", { forceRemove: true });
    err.mockRestore();
  });

  it("a failing chat post leaves the reveal applied", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    postChat.mockRejectedValue(new Error("chat"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run(actor)).toEqual({ applied: true });
    warn.mockRestore();
  });

  it("no actor or no token is a quiet no-op", async () => {
    expect(await revealGoDark({ actor: null, token: token(1, 1), grid: GRID }, { postChat })).toMatchObject({ applied: false });
    const { actor } = actorFor(wisp("Will-o'-Wisp"));
    expect(await revealGoDark({ actor, token: null, grid: GRID }, { postChat })).toMatchObject({ applied: false });
    expect(actor.increaseCondition).not.toHaveBeenCalled();
  });
});

describe("shouldClearReveal", () => {
  const flag = { gx: 3, gy: 4, elevation: 0 };
  it("is false for the same cell with sub-cell pixel drift", () => {
    expect(shouldClearReveal({ flag, token: { x: 3 * GRID + 1, y: 4 * GRID - 2, elevation: 0 }, grid: GRID })).toBe(false);
    expect(shouldClearReveal({ flag, token: { x: 3 * GRID + 40, y: 4 * GRID + 40, elevation: 0 }, grid: GRID })).toBe(false);
  });
  it("is true for a one-cell move or an elevation change", () => {
    expect(shouldClearReveal({ flag, token: token(4, 4, 0), grid: GRID })).toBe(true);
    expect(shouldClearReveal({ flag, token: token(3, 3, 0), grid: GRID })).toBe(true);
    expect(shouldClearReveal({ flag, token: token(3, 4, 5), grid: GRID })).toBe(true);
  });
  it("treats a missing elevation as 0 and is false with no flag or token", () => {
    expect(shouldClearReveal({ flag: { gx: 3, gy: 4 }, token: { x: 300, y: 400 }, grid: GRID })).toBe(false);
    expect(shouldClearReveal({ flag: null, token: token(9, 9), grid: GRID })).toBe(false);
    expect(shouldClearReveal({ flag, token: null, grid: GRID })).toBe(false);
  });
});

describe("clearGoDarkReveal", () => {
  it("removes Hidden and the flag when the flag is set", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { hidden: true, flag: { gx: 1, gy: 1, elevation: 0 } });
    expect(await clearGoDarkReveal({ actor })).toBe(true);
    expect(actor.decreaseCondition).toHaveBeenCalledWith("hidden", { forceRemove: true });
    expect(actor._flags[GO_DARK_REVEAL_FLAG]).toBeUndefined();
  });

  it("does nothing without the flag: a foreign Hidden stays", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { hidden: true });
    expect(await clearGoDarkReveal({ actor })).toBe(false);
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(actor._conds.has("hidden")).toBe(true);
  });

  it("clears a stale flag whose Hidden is already gone, without touching conditions", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { flag: { gx: 1, gy: 1, elevation: 0 } });
    expect(await clearGoDarkReveal({ actor })).toBe(true);
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
    expect(actor._flags[GO_DARK_REVEAL_FLAG]).toBeUndefined();
  });

  it("a failing condition removal keeps the flag (so a later trigger retries) and never throws", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { hidden: true, flag: { gx: 1, gy: 1, elevation: 0 } });
    actor.decreaseCondition.mockRejectedValue(new Error("nope"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await clearGoDarkReveal({ actor })).toBe(false);
    expect(actor._flags[GO_DARK_REVEAL_FLAG]).toBeDefined();
    err.mockRestore();
  });

  it("a failing flag removal never throws", async () => {
    const { actor } = actorFor(wisp("Will-o'-Wisp"), { hidden: true, flag: { gx: 1, gy: 1, elevation: 0 } });
    actor.unsetFlag.mockRejectedValue(new Error("nope"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await clearGoDarkReveal({ actor })).toBe(false);
    err.mockRestore();
  });

  it("a missing actor is false", async () => {
    expect(await clearGoDarkReveal({ actor: null })).toBe(false);
  });
});

describe("loadGoDarkRevealTable", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => setGoDarkRevealTable(null));
  afterEach(() => { globalThis.fetch = realFetch; setGoDarkRevealTable(null); });

  it("loads and caches the validated table", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => rawTable }));
    expect(cachedGoDarkRevealTable()).toBeNull();
    const t = await loadGoDarkRevealTable();
    expect(t.entries).toHaveLength(rawTable.entries.length);
    expect(cachedGoDarkRevealTable()).toBe(t);
    await loadGoDarkRevealTable();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/npc-go-dark-reveal.json");
  });

  it("never rejects: an HTTP failure or a network error yields an empty table that is not cached", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect((await loadGoDarkRevealTable()).entries).toEqual([]);
    globalThis.fetch = vi.fn(async () => { throw new Error("offline"); });
    expect((await loadGoDarkRevealTable()).entries).toEqual([]);
    expect(cachedGoDarkRevealTable()).toBeNull();
    err.mockRestore();
  });
});
