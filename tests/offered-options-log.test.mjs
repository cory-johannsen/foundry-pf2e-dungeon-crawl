// #2143: the pure builders and the injected-writer logger of the offered-options log.
import { describe, it, expect, vi } from "vitest";
import { optionName, offeredLine, buildOfferedRecord, logOfferedOptions, logNotOffered } from "../scripts/offered-options-log.mjs";
import { visibleRecords } from "../scripts/ui/ai-action-log-view.mjs";
import { renderAgentTurnCardHtml } from "../scripts/agent-action-display.mjs";

const def = { id: "kharostan-wicked-bite", label: "Wicked Bite" };
const item = { name: "Wicked Bite" };
// The Wicked Bite shape: choose-one options carry the entry name and the option label (and a long summary).
const wicked = (key, label) => ({ reactor: { id: "c1" }, def, optionKey: key, ctx: { item, entry: { name: "Wicked Bite" }, option: { key, label }, summary: `Wicked Bite (${label}): the target makes a DC 25 Fortitude save; on a failure...` } });
const three = [wicked("blood", "Drain Blood"), wicked("vitality", "Drain Vitality"), wicked("both", "Drain Blood and Vitality")];
const wrap = (o) => ({ def: o.def, ctx: o.ctx, option: o });
const group = (opts) => opts.map(wrap);

describe("optionName (#2143)", () => {
  it("prefers an explicit optionLabel, then the choose-one entry and option label, then the key, then the def label", () => {
    expect(optionName({ def, ctx: { optionLabel: "Custom" } })).toBe("Custom");
    expect(optionName(three[0])).toBe("Wicked Bite (Drain Blood)");
    expect(optionName({ def, optionKey: "speed-penalty", ctx: {} })).toBe("Wicked Bite (speed penalty)");
    expect(optionName({ def, ctx: { summary: "x" } })).toBe("Wicked Bite");
    expect(optionName({ def: { id: "d" }, ctx: { summary: "Do the thing: more" } })).toBe("Do the thing");
    expect(optionName({ def: { id: "d" }, ctx: {} })).toBe("d");
  });
});

describe("offeredLine (#2143): every line format", () => {
  const line = (opts, choiceIndex, source) => offeredLine(group(opts), { choice: choiceIndex == null ? null : wrap(opts[choiceIndex]), source });
  it("a model choice", () => {
    expect(line(three, 1, "model")).toBe("Wicked Bite: offered Wicked Bite (Drain Blood), Wicked Bite (Drain Vitality), Wicked Bite (Drain Blood and Vitality); chose Wicked Bite (Drain Vitality) (model)");
  });
  it("a decline, a timeout, a fallback and a player decision", () => {
    expect(line(three.slice(0, 2), null, "declined")).toBe("Wicked Bite: offered Wicked Bite (Drain Blood), Wicked Bite (Drain Vitality); declined (model)");
    expect(line(three.slice(0, 2), null, "timeout")).toMatch(/; none chosen \(timeout\)$/);
    expect(line(three.slice(0, 2), 0, "fallback")).toMatch(/; chose Wicked Bite \(Drain Blood\) \(fallback\)$/);
    expect(line(three.slice(0, 2), 1, "player")).toMatch(/; chose Wicked Bite \(Drain Vitality\) \(player\)$/);
  });
  it("a single option the policy ran, and one it refused", () => {
    const one = [{ reactor: { id: "c1" }, def: { id: "cf", label: "Cover Fire" }, ctx: {} }];
    expect(line(one, 0, "policy")).toBe("Cover Fire: offered Cover Fire; ran Cover Fire");
    expect(line(one, null, "policy")).toBe("Cover Fire: offered Cover Fire; not used (policy)");
  });
  it("identical names are listed once", () => {
    const same = [{ def: { id: "d", label: "Frenzy" }, ctx: {} }, { def: { id: "d", label: "Frenzy" }, ctx: {} }];
    expect(offeredLine(group(same), { choice: null, source: "declined" })).toBe("Frenzy: offered Frenzy; declined (model)");
  });
});

describe("buildOfferedRecord (#2143)", () => {
  const combat = { id: "k1", round: 3, turn: 2 };
  const reactor = { id: "c1", token: { id: "t1" } };
  const decision = { choice: wrap(three[0]), source: "model", rationale: "bleeds more" };
  const rec = buildOfferedRecord({ combat, reactor, group: group(three), decision });
  it("is a GM-only offeredOptions record in the agentLog record shape", () => {
    expect(rec).toMatchObject({
      combatantId: "c1", tokenId: "t1", round: 3, turn: 2, type: "offeredOptions", visibility: "gm", source: "model", rationale: "bleeds more",
      offered: ["Wicked Bite (Drain Blood)", "Wicked Bite (Drain Vitality)", "Wicked Bite (Drain Blood and Vitality)"], chosen: "Wicked Bite (Drain Blood)",
    });
    expect(rec.summary).toMatch(/^Wicked Bite: offered /);
    expect(rec.result).toEqual({ text: "", tone: "neutral" });
  });
  it("never reaches a non-GM, and renders as a GM-only row", () => {
    expect(visibleRecords([{ ...rec, index: 0 }], false)).toEqual([]);
    expect(visibleRecords([{ ...rec, index: 0 }], true)).toHaveLength(1);
    expect(renderAgentTurnCardHtml({ round: 3, records: [{ ...rec, index: 0 }] })).toContain('data-visibility="gm"');
  });
  it("a decision with no choice records chosen null", () => {
    expect(buildOfferedRecord({ combat, reactor, group: group(three), decision: { choice: null, source: "declined" } }).chosen).toBeNull();
  });
});

describe("logOfferedOptions / logNotOffered (#2143)", () => {
  const combat = { id: "k1", round: 3, turn: 0 };
  const reactor = { id: "c1", token: { id: "t1" } };
  const ctx = { combat, reactor, group: group(three), decision: { choice: wrap(three[2]), source: "model" } };

  it("appends one record and then refreshes the card", async () => {
    const append = vi.fn(async (_c, r) => ({ ...r, index: 0 }));
    const render = vi.fn(async () => {});
    const withCard = { ...combat, getFlag: () => ({ "c1:3": "msg1" }) };
    await logOfferedOptions({ ...ctx, combat: withCard }, { append, render });
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0][1]).toMatchObject({ type: "offeredOptions", visibility: "gm" });
    expect(render).toHaveBeenCalledWith(withCard, "c1", 3);
  });
  it("renders only when the turn card already exists (a GM-only first record must not whisper the whole card)", async () => {
    const append = vi.fn(async (_c, r) => r);
    const render = vi.fn(async () => {});
    const noCard = { ...combat, getFlag: () => ({}) };
    await logOfferedOptions({ ...ctx, combat: noCard }, { append, render });
    expect(render).not.toHaveBeenCalled();
    const card = { ...combat, getFlag: () => ({ "c1:3": "msg1" }) };
    await logOfferedOptions({ ...ctx, combat: card }, { append, render });
    expect(render).toHaveBeenCalledTimes(1);
  });
  it("a throwing append or render, and a null append result, never throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(logOfferedOptions(ctx, { append: async () => { throw new Error("a"); }, render: async () => {} })).resolves.toBeUndefined();
    await expect(logOfferedOptions({ ...ctx, combat: { ...combat, getFlag: () => ({ "c1:3": "m" }) } }, { append: async (_c, r) => r, render: async () => { throw new Error("r"); } })).resolves.toBeUndefined();
    const render = vi.fn();
    await logOfferedOptions(ctx, { append: async () => null, render });
    expect(render).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("garbage input never throws", async () => {
    await expect(logOfferedOptions(null, { append: vi.fn(), render: vi.fn() })).resolves.toBeUndefined();
    await expect(logOfferedOptions({ combat, reactor, group: [], decision: null }, { append: vi.fn(), render: vi.fn() })).resolves.toBeUndefined();
  });
  it("logNotOffered writes one record per row label", async () => {
    const append = vi.fn(async (_c, r) => r);
    await logNotOffered({ combat, reactor, trigger: "ownStrikeHit", labels: ["Wicked Bite", "Debilitating Strike", "Wicked Bite"] }, { append, render: vi.fn() });
    expect(append.mock.calls.map((c) => c[1].summary)).toEqual([
      "Wicked Bite: not offered (no option passed its gates)",
      "Debilitating Strike: not offered (no option passed its gates)",
    ]);
    expect(append.mock.calls[0][1]).toMatchObject({ type: "offeredOptions", visibility: "gm", source: "policy", offered: [], chosen: null });
  });
  it("200 typical records stay small (the flag-growth bound)", () => {
    const log = Array.from({ length: 200 }, (_, i) => ({ ...buildOfferedRecord({ combat, reactor, group: group(three), decision: { choice: wrap(three[i % 3]), source: "model", rationale: "x".repeat(60) } }), index: i }));
    expect(JSON.stringify(log).length).toBeLessThan(150 * 1024);
  });
});
