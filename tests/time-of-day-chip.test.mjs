import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  phaseChipModel,
  refreshPhaseChip,
  onWorldTimeUpdate,
  registerPhaseChipHook,
  PHASE_CHIP_SELECTOR,
} from "../scripts/time-of-day-chip.mjs";

const localize = (k) => `L:${k}`;

// Minimal DOM stand-in: just what refreshPhaseChip touches.
function fakeDom({ withChip = false, withProgress = true } = {}) {
  const mkEl = (cls) => ({
    className: cls ?? "",
    textContent: "",
    dataset: {},
    attrs: {},
    removed: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    remove() { this.removed = true; root.children = root.children.filter((c) => c !== this); },
  });
  const root = { children: [], ownerDocument: { createElement: () => mkEl() } };
  const progress = mkEl("pf2edc-dungeon__progress");
  if (withProgress) root.children.push(progress);
  let chip = null;
  if (withChip) { chip = mkEl("pf2edc-dungeon__phase"); chip.textContent = "Day"; chip.dataset.phase = "day"; root.children.push(chip); }
  root.querySelector = (sel) => {
    if (sel === PHASE_CHIP_SELECTOR) return root.children.find((c) => c.className.includes("pf2edc-dungeon__phase")) ?? null;
    if (sel === ".pf2edc-dungeon__progress") return withProgress ? progress : null;
    return null;
  };
  progress.before = (el) => { root.children.splice(root.children.indexOf(progress), 0, el); };
  return { root, chip: () => root.querySelector(PHASE_CHIP_SELECTOR), progress };
}

describe("phaseChipModel", () => {
  const base = { phase: "night", enabled: true, runActive: true, localize };
  it("carries localized text and the phase", () => {
    expect(phaseChipModel(base)).toEqual({ text: "L:PF2EDC.TimeOfDay.Night", phase: "night" });
    expect(phaseChipModel({ ...base, phase: "dawn" })).toEqual({ text: "L:PF2EDC.TimeOfDay.Dawn", phase: "dawn" });
  });
  it.each([
    ["disabled", { enabled: false }],
    ["a null phase", { phase: null }],
    ["an unknown phase", { phase: "midnight" }],
    ["no active run", { runActive: false }],
  ])("is null for %s", (_n, over) => {
    expect(phaseChipModel({ ...base, ...over })).toBeNull();
  });
});

describe("refreshPhaseChip", () => {
  it("changes the text when the clock crosses 17:59 -> 18:00, in place", () => {
    const { root, chip } = fakeDom({ withChip: true });
    const el = chip();
    refreshPhaseChip(root, { text: "Dusk", phase: "dusk" });
    expect(chip()).toBe(el);
    expect(el.textContent).toBe("Dusk");
    expect(el.dataset.phase).toBe("dusk");
  });
  it("removes the chip for a null model", () => {
    const { root, chip } = fakeDom({ withChip: true });
    refreshPhaseChip(root, null);
    expect(chip()).toBeNull();
  });
  it("adds the chip before the progress line when a phase appears", () => {
    const { root, chip } = fakeDom();
    refreshPhaseChip(root, { text: "Night", phase: "night" });
    expect(chip().textContent).toBe("Night");
    expect(chip().dataset.phase).toBe("night");
  });
  it("does nothing when there is no run markup (no progress line) or no root", () => {
    const { root, chip } = fakeDom({ withProgress: false });
    refreshPhaseChip(root, { text: "Night", phase: "night" });
    expect(chip()).toBeNull();
    expect(() => refreshPhaseChip(null, { text: "x", phase: "day" })).not.toThrow();
  });
});

describe("onWorldTimeUpdate / registerPhaseChipHook", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("patches the open tracker's chip from the current clock", () => {
    const { root, chip } = fakeDom({ withChip: true });
    vi.stubGlobal("document", { getElementById: (id) => (id === "pf2edc-dungeon-app" ? root : null) });
    vi.stubGlobal("game", {
      i18n: { localize },
      settings: { get: () => true },
      pf2e: { worldClock: { worldTime: { hour: 18, minute: 0 } } },
    });
    onWorldTimeUpdate();
    expect(chip().textContent).toBe("L:PF2EDC.TimeOfDay.Dusk");
  });
  it("removes the chip when the setting is off", () => {
    const { root, chip } = fakeDom({ withChip: true });
    vi.stubGlobal("document", { getElementById: () => root });
    vi.stubGlobal("game", { i18n: { localize }, settings: { get: () => false }, pf2e: { worldClock: { worldTime: { hour: 22, minute: 0 } } } });
    onWorldTimeUpdate();
    expect(chip()).toBeNull();
  });
  it("ignores a missing root and never throws", () => {
    vi.stubGlobal("document", { getElementById: () => null });
    expect(() => onWorldTimeUpdate()).not.toThrow();
    vi.stubGlobal("document", undefined);
    expect(() => onWorldTimeUpdate()).not.toThrow();
  });
  it("registers the updateWorldTime hook exactly once", () => {
    const on = vi.fn();
    const Hooks = { on };
    registerPhaseChipHook(Hooks);
    registerPhaseChipHook(Hooks);
    expect(on).toHaveBeenCalledTimes(1);
    expect(on.mock.calls[0][0]).toBe("updateWorldTime");
    expect(typeof on.mock.calls[0][1]).toBe("function");
  });
});

describe("wiring in the tracker (source-level)", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  it("the template renders the chip only when the context has one", () => {
    const tpl = read("templates/dungeon-tracker.hbs");
    expect(tpl).toMatch(/\{\{#if timeOfDayChip\}\}[\s\S]*pf2edc-dungeon__phase[\s\S]*\{\{\/if\}\}/);
    expect(tpl).toContain("{{timeOfDayChip.text}}");
  });
  it("DungeonApp puts timeOfDayChip into its run context", () => {
    expect(read("scripts/ui/dungeon-app.mjs")).toMatch(/timeOfDayChip:\s*phaseChipModel\(/);
  });
  it("module.mjs registers the hook and the stylesheet styles the chip", () => {
    expect(read("scripts/module.mjs")).toMatch(/registerPhaseChipHook\(Hooks\)/);
    expect(read("styles/dungeon.css")).toContain(".pf2edc-dungeon__phase");
  });
});
