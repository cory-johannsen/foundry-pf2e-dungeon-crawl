import { describe, it, expect, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { applyAllyArea } from "../scripts/npc-ally-area-apply.mjs";
import { validateAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";

// #1758: the pure half of the ally-area extras (the Inspired Recitation window, the Healing Pulse heal).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const entry = (name) => entries.find((e) => e.name === name);
const t = (id) => ({ id, name: id, actor: { id } });

function deps(over = {}) {
  return {
    createEffect: vi.fn(async () => {}),
    rollHeal: vi.fn(async () => 20),
    heal: vi.fn(async (_target, total) => total),
    writeWindow: vi.fn(async () => {}),
    ...over,
  };
}

describe("Inspired Recitation: the window is written only for allies that received the effect", () => {
  const params = { immunityWindow: entry("Inspired Recitation").immunityWindow };
  it("writes the entry's seconds on each benefited ally", async () => {
    const d = deps();
    const r = await applyAllyArea({ item: { name: "Inspired Recitation" }, params, effectName: "Effect: Inspired Recitation", targets: [t("a"), t("b")], self: t("me") }, d);
    expect(r).toMatchObject({ performed: true, tone: "success", text: "gives Effect: Inspired Recitation to a, b" });
    expect(d.writeWindow.mock.calls.map(([x, s]) => [x.id, s])).toEqual([["a", 600], ["b", 600]]);
  });
  it("never writes it for an ally whose creation failed, and adds a GM note without stopping the others", async () => {
    const d = deps({ createEffect: vi.fn(async (x) => { if (x.id === "a") throw new Error("boom"); }) });
    const r = await applyAllyArea({ item: { name: "Inspired Recitation" }, params, effectName: "Effect: Inspired Recitation", targets: [t("a"), t("b")], self: t("me") }, d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toContain("a");
    expect(d.writeWindow.mock.calls.map(([x]) => x.id)).toEqual(["b"]);
  });
  it("is not performed (and writes nothing) when every creation fails", async () => {
    const d = deps({ createEffect: vi.fn(async () => { throw new Error("x"); }) });
    const r = await applyAllyArea({ item: { name: "x" }, params, effectName: "E", targets: [t("a")], self: t("me") }, d);
    expect(r.performed).toBe(false);
    expect(d.writeWindow).not.toHaveBeenCalled();
  });
  it("without extras, behaves as the plain buff (no window write, no heal)", async () => {
    const d = deps();
    const r = await applyAllyArea({ item: { name: "Battle Cry" }, params: {}, effectName: "Effect: Battle Cry", targets: [t("a")], self: t("me") }, d);
    expect(r.text).toBe("gives Effect: Battle Cry to a");
    expect(d.writeWindow).not.toHaveBeenCalled();
    expect(d.rollHeal).not.toHaveBeenCalled();
  });
});

describe("Healing Pulse: one roll for everyone, then the self window", () => {
  const e = entry("Healing Pulse");
  const params = { heal: e.heal, immunityWindow: e.immunityWindow };
  const me = t("turtle");
  it("rolls the formula once, heals each target with that total, then locks the turtle for 60 s", async () => {
    const d = deps({ heal: vi.fn(async (x, total) => (x.id === "bear" ? 3 : total)) });
    const r = await applyAllyArea({ item: { name: "Healing Pulse" }, params, targets: [me, t("bear"), t("fox")], self: me }, d);
    expect(d.rollHeal).toHaveBeenCalledTimes(1);
    expect(d.rollHeal).toHaveBeenCalledWith("5d8");
    expect(d.heal.mock.calls.map(([x, n]) => [x.id, n])).toEqual([["turtle", 20], ["bear", 20], ["fox", 20]]);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.text).toContain("bear 3");
    expect(d.writeWindow.mock.calls.map(([x, s]) => [x.id, s])).toEqual([["turtle", 60]]);
    expect(d.createEffect).not.toHaveBeenCalled();
  });
  it("one failed heal never stops the others and adds a GM note; the lockout still starts", async () => {
    const d = deps({ heal: vi.fn(async (x, n) => { if (x.id === "bear") throw new Error("no"); return n; }) });
    const r = await applyAllyArea({ item: { name: "Healing Pulse" }, params, targets: [me, t("bear"), t("fox")], self: me }, d);
    expect(d.heal).toHaveBeenCalledTimes(3);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toContain("bear");
    expect(d.writeWindow).toHaveBeenCalledTimes(1);
  });
  it("is not performed when the roll fails or every heal fails (no lockout)", async () => {
    const a = deps({ rollHeal: vi.fn(async () => { throw new Error("x"); }) });
    expect((await applyAllyArea({ item: { name: "H" }, params, targets: [me], self: me }, a)).performed).toBe(false);
    const b = deps({ heal: vi.fn(async () => { throw new Error("x"); }) });
    expect((await applyAllyArea({ item: { name: "H" }, params, targets: [me], self: me }, b)).performed).toBe(false);
    expect(a.writeWindow).not.toHaveBeenCalled();
    expect(b.writeWindow).not.toHaveBeenCalled();
  });
});

describe("the real entries' data", () => {
  const id = entry("Inspired Recitation").effectUuid.split(".").pop();
  it("Inspired Recitation's linked effect (fixture slice) carries the TempHP rule element and the +1 status to saves", () => {
    const rules = load("tests/fixtures/npc-ally-area-slice.json").effects[id].rules;
    expect(rules).toEqual(expect.arrayContaining([expect.objectContaining({ key: "TempHP", value: 10 }), expect.objectContaining({ key: "FlatModifier", selector: "saving-throw", type: "status", value: 1 })]));
  });
  const pack = join(homedir(), "pf2e-data/packs/pf2e/bestiary-effects/effect-inspired-recitation.json");
  it.skipIf(!existsSync(pack))("and so does the installed pf2e pack's effect", () => {
    const eff = JSON.parse(readFileSync(pack, "utf8"));
    expect(eff._id).toBe(id);
    expect(eff.system.rules).toEqual(expect.arrayContaining([expect.objectContaining({ key: "TempHP", value: 10 })]));
  });
});

describe("#2120: one heal sound hook per area heal, only when HP was restored", () => {
  const e = entry("Healing Pulse");
  const ctx = { item: { name: "Healing Pulse" }, params: { heal: e.heal }, targets: [t("a"), t("b")], self: t("me") };
  it("calls onHealed once for several healed allies", async () => {
    const onHealed = vi.fn();
    await applyAllyArea(ctx, deps({ onHealed }));
    expect(onHealed).toHaveBeenCalledTimes(1);
  });
  it("is silent when every ally regained 0 HP or every heal failed", async () => {
    const onHealed = vi.fn();
    await applyAllyArea(ctx, deps({ onHealed, heal: vi.fn(async () => 0) }));
    await applyAllyArea(ctx, deps({ onHealed, heal: vi.fn(async () => { throw new Error("x"); }) }));
    expect(onHealed).not.toHaveBeenCalled();
  });
  it("works without the optional dep", async () => {
    await expect(applyAllyArea(ctx, deps())).resolves.toMatchObject({ performed: true });
  });
});

// #3130: an ally the board found immune to the ability's emotion / mental trait is named, in the summary, as unaffected.
describe("immune allies are named (#3130)", () => {
  it("appends one sentence per immune ally after the result, naming the traits", async () => {
    const r = await applyAllyArea({ item: { name: "Dire Warning" }, params: {}, effectName: "Effect: Dire Warning", targets: [t("a")], self: t("me"), immune: [{ target: t("b"), traits: ["mental"] }, { target: t("c"), traits: ["emotion", "mental"] }] }, deps());
    expect(r.text).toBe("gives Effect: Dire Warning to a. b is immune to mental effects and is unaffected. c is immune to emotion and mental effects and is unaffected.");
  });
  it("adds nothing without an immune list, and an immune ally alone spends nothing (nothing benefited)", async () => {
    const d = deps();
    expect((await applyAllyArea({ item: { name: "x" }, params: {}, effectName: "E", targets: [t("a")], self: t("me") }, d)).text).toBe("gives E to a");
    expect(await applyAllyArea({ item: { name: "x" }, params: {}, effectName: "E", targets: [], self: t("me"), immune: [{ target: t("b"), traits: ["mental"] }] }, d)).toEqual({ performed: false });
  });
});
