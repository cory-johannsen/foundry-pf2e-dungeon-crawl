import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  classifyCounteractMessage,
  isCounteractMessage,
  counteractBeatsCurse,
  removeCurse,
  handleCounteractMessage,
  gmCounteractCurse,
  gmRemoveWish,
  buildCurseRecord,
  bindCurseCard,
  curseCardHtml,
} from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const { shapes } = JSON.parse(readFileSync(new URL("./fixtures/counteract-message-shapes.json", import.meta.url), "utf8"));

/** A curse effect on a fake actor that records deletions. */
function makeCursed({ level = 8, dc = 30, removableOnlyBy = null, granted = [], tokenFilter = null, name = "Hero", id = "curse1" } = {}) {
  const deleted = [];
  const actor = {
    name,
    items: { get: (i) => (granted.includes(i) || i === id ? { id: i } : undefined) },
    itemTypes: { effect: [] },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deleted.push(...ids)),
    getActiveTokens: () => [],
  };
  const effect = {
    id,
    name: "Curse",
    parent: actor,
    flags: {
      [MODULE]: {
        curse: { ...buildCurseRecord({ sourceAbility: "Curse of Darkness", actor: { level }, dc, removableOnlyBy }), grantedItemIds: granted, tokenFilter },
      },
    },
    system: { duration: { unit: "unlimited" } },
  };
  actor.itemTypes.effect.push(effect);
  return { actor, effect, deleted };
}

/** A counteract message with the given total / natural die / counteractor rank. */
function message({ total, natural = 10, rank = 3, target = null, slug = null }) {
  const base = structuredClone(shapes.spellButtonNoTarget);
  base.rolls = [{ total, dice: [{ total: natural }] }];
  // Re-derive the three notes for `rank`.
  base.flags.pf2e.context.notes = [
    { outcome: ["failure"], text: `Counteract the target if its counteract rank is less than ${rank}.` },
    { outcome: ["success"], text: `Counteract the target if its counteract rank is ${rank + 1} or less.` },
    { outcome: ["criticalSuccess"], text: `Counteract the target if its counteract rank is ${rank + 3} or less.` },
  ];
  if (target) base.flags.pf2e.context.target = { actor: target };
  if (slug) base.flags.pf2e.context.options.push(`item:slug:${slug}`);
  return base;
}

const gmDeps = (actors, extra = {}) => ({
  isActiveGm: () => true,
  targetActors: async () => actors,
  announce: vi.fn(),
  whisper: vi.fn(),
  ...extra,
});

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("classifyCounteractMessage (#1096)", () => {
  it("reads the total, natural die and the counteractor's rank back from the outcome notes", () => {
    expect(classifyCounteractMessage(shapes.spellButtonNoTarget)).toEqual({
      targetActorUuid: null,
      total: 31,
      natural: 14,
      counteractorRank: 3,
      originSlug: null,
    });
  });

  it("reads the target and the origin item's slug when the roll recorded them", () => {
    const r = classifyCounteractMessage(shapes.targetedWish);
    expect(r).toMatchObject({ targetActorUuid: "Actor.caligni", originSlug: "wish", counteractorRank: 9, total: 40 });
  });

  it("is null (never throws) for a non-counteract, an unreadable or a rank-less message", () => {
    expect(isCounteractMessage(shapes.notCounteract)).toBe(false);
    expect(classifyCounteractMessage(shapes.notCounteract)).toBeNull();
    expect(classifyCounteractMessage(null)).toBeNull();
    expect(classifyCounteractMessage({ flags: { pf2e: { context: { domains: ["counteract-check"] } } } })).toBeNull();
    const noNotes = structuredClone(shapes.spellButtonNoTarget);
    noNotes.flags.pf2e.context.notes = [];
    expect(isCounteractMessage(noNotes)).toBe(true);
    expect(classifyCounteractMessage(noNotes)).toBeNull();
  });
});

describe("counteractBeatsCurse rank/level edges (#1096)", () => {
  // Counteractor rank 3 vs DC 30. A level-L curse has counteract rank ceil(L/2).
  const beats = (total, level, natural = 10) =>
    counteractBeatsCurse({ result: { total, natural, counteractorRank: 3 }, curse: { counteractDC: 30, counteractLevel: level } });

  it("equal rank succeeds on a success", () => expect(beats(31, 6)).toBe(true));
  it("one rank higher succeeds on a plain success", () => expect(beats(31, 8)).toBe(true));
  it("two ranks higher needs a critical success", () => {
    expect(beats(31, 10)).toBe(false);
    expect(beats(40, 10)).toBe(true);
  });
  it("three ranks higher still yields to a critical success, four does not", () => {
    expect(beats(40, 12)).toBe(true);
    expect(beats(40, 14)).toBe(false);
  });
  it("a failure only counteracts a strictly lower rank", () => {
    expect(beats(25, 4)).toBe(true);
    expect(beats(25, 6)).toBe(false);
  });
  it("a critical failure never counteracts", () => expect(beats(15, 1)).toBe(false));
  it("a natural 20 raises the degree one step", () => expect(beats(25, 8, 20)).toBe(true));
  it("without a DC or a rank nothing is removed", () => {
    expect(counteractBeatsCurse({ result: { total: 99, counteractorRank: 3 }, curse: { counteractDC: null, counteractLevel: 1 } })).toBe(false);
    expect(counteractBeatsCurse({ result: { total: 99 }, curse: { counteractDC: 10, counteractLevel: 1 } })).toBe(false);
  });
});

describe("handleCounteractMessage (#1096)", () => {
  it("a successful counteract removes the curse and the items it granted, and announces", async () => {
    const { actor, effect, deleted } = makeCursed({ level: 8, granted: ["lb1"] });
    const deps = gmDeps([actor]);
    const res = await handleCounteractMessage(message({ total: 31 }), deps);
    expect(res).toEqual({ handled: true, removed: true });
    expect(deleted).toEqual([effect.id, "lb1"]);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("is lifted"));
  });

  it("a failed counteract removes nothing", async () => {
    const { actor, deleted } = makeCursed({ level: 8 });
    const res = await handleCounteractMessage(message({ total: 12 }), gmDeps([actor]));
    expect(res.removed).toBe(false);
    expect(deleted).toEqual([]);
  });

  it("a plain success against a higher-level curse removes nothing, a critical success does", async () => {
    const hi = makeCursed({ level: 10 });
    await handleCounteractMessage(message({ total: 31 }), gmDeps([hi.actor]));
    expect(hi.deleted).toEqual([]);
    await handleCounteractMessage(message({ total: 40 }), gmDeps([hi.actor]));
    expect(hi.deleted).toEqual(["curse1"]);
  });

  it("a target without a curse is untouched", async () => {
    const bare = { name: "Bare", itemTypes: { effect: [] }, deleteEmbeddedDocuments: vi.fn() };
    const res = await handleCounteractMessage(message({ total: 40 }), gmDeps([bare]));
    expect(res).toEqual({ handled: true, removed: false });
    expect(bare.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("an unreadable counteract message is ignored and logged", async () => {
    const { actor, deleted } = makeCursed();
    const noNotes = structuredClone(shapes.spellButtonNoTarget);
    noNotes.flags.pf2e.context.notes = [];
    const res = await handleCounteractMessage(noNotes, gmDeps([actor]));
    expect(res).toEqual({ handled: false, unreadable: true });
    expect(deleted).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("unreadable counteract message"));
  });

  it("only the active GM client acts, and a non-counteract message is not handled", async () => {
    const { actor, deleted } = makeCursed();
    expect((await handleCounteractMessage(message({ total: 40 }), gmDeps([actor], { isActiveGm: () => false }))).handled).toBe(false);
    expect((await handleCounteractMessage(shapes.notCounteract, gmDeps([actor]))).handled).toBe(false);
    expect(deleted).toEqual([]);
  });

  it("removes only the highest-level curse it beats", async () => {
    const low = makeCursed({ level: 6, id: "low" });
    const high = makeCursed({ level: 8, id: "high" });
    low.actor.itemTypes.effect.push(high.effect);
    high.effect.parent = low.actor;
    low.actor.items.get = (i) => ({ id: i });
    await handleCounteractMessage(message({ total: 40 }), gmDeps([low.actor]));
    expect(low.deleted).toEqual(["high"]);
  });

  describe("the Wish-only variant", () => {
    it("ignores an ordinary success with a note", async () => {
      const { actor, deleted } = makeCursed({ level: 8, removableOnlyBy: "wish" });
      const deps = gmDeps([actor]);
      const res = await handleCounteractMessage(message({ total: 40 }), deps);
      expect(res.removed).toBe(false);
      expect(deleted).toEqual([]);
      expect(deps.whisper).toHaveBeenCalledWith(expect.stringContaining("Wish"));
    });

    it("yields to a counteract whose origin item is the Wish ritual", async () => {
      const { actor, deleted } = makeCursed({ level: 8, removableOnlyBy: "wish" });
      const res = await handleCounteractMessage(message({ total: 40, slug: "wish" }), gmDeps([actor]));
      expect(res.removed).toBe(true);
      expect(deleted).toEqual(["curse1"]);
    });
  });
});

describe("GM actions (#1096)", () => {
  it("Counteract curse rolls with the chosen modifier and removes the curse on a counteract", async () => {
    const { actor, effect, deleted } = makeCursed({ level: 8, dc: 30 });
    const deps = { announce: vi.fn(), whisper: vi.fn(), rng: () => 0.7 }; // natural 15
    const res = await gmCounteractCurse(effect, { modifier: 20, rank: 3 }, deps);
    expect(res).toMatchObject({ rolled: true, removed: true, total: 35, degree: "success" });
    expect(deleted).toEqual(["curse1"]);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("a failing roll leaves the curse and says so", async () => {
    const { effect, deleted } = makeCursed({ level: 8, dc: 30 });
    const deps = { announce: vi.fn(), whisper: vi.fn(), rng: () => 0 }; // natural 1
    const res = await gmCounteractCurse(effect, { modifier: 2, rank: 3 }, deps);
    expect(res.removed).toBe(false);
    expect(deleted).toEqual([]);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("the curse holds"));
  });

  it("a Wish-only curse survives an ordinary GM counteract but not Remove (Wish)", async () => {
    const { effect, deleted } = makeCursed({ level: 8, dc: 30, removableOnlyBy: "wish" });
    const deps = { announce: vi.fn(), whisper: vi.fn(), rng: () => 0.99 };
    const res = await gmCounteractCurse(effect, { modifier: 30, rank: 9 }, deps);
    expect(res.removed).toBe(false);
    expect(deps.whisper).toHaveBeenCalledWith(expect.stringContaining("Wish"));
    expect(deleted).toEqual([]);
    expect(await gmRemoveWish(effect, deps)).toBe(true);
    expect(deleted).toEqual(["curse1"]);
  });
});

describe("removeCurse (#1096)", () => {
  it("clears the token filter it set", async () => {
    const { actor, effect } = makeCursed({ tokenFilter: "grayscale" });
    const doc = { getFlag: () => "grayscale", unsetFlag: vi.fn(async () => {}) };
    actor.getActiveTokens = () => [doc];
    expect(await removeCurse(effect, {}, { announce: vi.fn() })).toBe(true);
    expect(doc.unsetFlag).toHaveBeenCalledWith(MODULE, "tokenFilter");
  });

  it("a failed deletion tells the GM and keeps going", async () => {
    const { actor, effect } = makeCursed();
    actor.deleteEmbeddedDocuments = vi.fn(async () => {
      throw new Error("nope");
    });
    const whisper = vi.fn();
    expect(await removeCurse(effect, {}, { whisper })).toBe(false);
    expect(whisper).toHaveBeenCalledWith(expect.stringContaining("remove it by hand"));
  });
});

describe("curse card buttons (#1096)", () => {
  function setup({ gm }) {
    const handlers = {};
    const nodes = {
      "[data-curse-counteract]": { addEventListener: (_e, fn) => (handlers.counteract = fn) },
      "[data-curse-wish]": { addEventListener: (_e, fn) => (handlers.wish = fn) },
    };
    const removed = [];
    const html = {
      querySelector: (sel) => nodes[sel] ?? null,
      querySelectorAll: () => [{ remove: () => removed.push("gm-only") }],
    };
    const { effect, deleted } = makeCursed({ level: 8, dc: 30 });
    const deps = {
      fromUuid: async () => effect,
      isGM: () => gm,
      promptCounteract: async () => ({ modifier: 20, rank: 3 }),
      gmDeps: () => ({ announce: vi.fn(), whisper: vi.fn(), rng: () => 0.7 }),
      notify: vi.fn(),
    };
    bindCurseCard({ flags: { [MODULE]: { curseCard: { effectUuid: "u" } } } }, html, deps);
    return { handlers, removed, deleted };
  }

  it("the GM's Counteract curse button prompts and removes; Remove (Wish) removes", async () => {
    const a = setup({ gm: true });
    expect(a.removed).toEqual([]);
    await a.handlers.counteract({ preventDefault() {} });
    expect(a.deleted).toEqual(["curse1"]);
    const b = setup({ gm: true });
    await b.handlers.wish({ preventDefault() {} });
    expect(b.deleted).toEqual(["curse1"]);
  });

  it("a player's card has the GM-only buttons stripped and they do nothing", async () => {
    const p = setup({ gm: false });
    expect(p.removed).toEqual(["gm-only"]);
    await p.handlers.counteract({ preventDefault() {} });
    await p.handlers.wish({ preventDefault() {} });
    expect(p.deleted).toEqual([]);
  });

  it("the card html carries the suppress button only when asked", () => {
    const { effect } = makeCursed();
    effect.uuid = "Actor.a.Item.curse1";
    expect(curseCardHtml(effect, "Hero")).not.toContain("data-curse-suppress");
    expect(curseCardHtml(effect, "Hero", { suppressButton: true })).toContain("data-curse-suppress");
  });
});
