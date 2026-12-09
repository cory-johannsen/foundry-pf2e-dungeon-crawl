import { describe, it, expect, vi } from "vitest";
import { combatantIdFromTarget, toV14Entry, pushV14Entries, trackerEntryContextHandler } from "../scripts/tracker-context-menu.mjs";

const loc = (k) => `L:${k}`;
const el = (id) => ({ dataset: { combatantId: id } });

describe("tracker-context-menu (#1630)", () => {
  it("reads the combatant id from an element, jQuery wrapper, or descendant", () => {
    expect(combatantIdFromTarget(el("a"))).toBe("a");
    expect(combatantIdFromTarget({ jquery: "x", 0: el("b") })).toBe("b");
    expect(combatantIdFromTarget({ dataset: {}, closest: () => el("c") })).toBe("c");
    expect(combatantIdFromTarget(undefined)).toBeUndefined();
  });

  it("converts a legacy entry to the v14 shape", () => {
    const callback = vi.fn();
    const e = toV14Entry({ name: "K", icon: "<i/>", condition: (li) => li.dataset.combatantId === "a", callback }, loc);
    expect(e.label).toBe("L:K");
    expect(e.icon).toBe("<i/>");
    expect(e.visible(el("a"))).toBe(true);
    expect(e.visible(el("b"))).toBe(false);
    e.onClick({}, el("a"));
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ dataset: { combatantId: "a" } }));
  });

  it("an entry without a condition is always visible", () => {
    expect(toV14Entry({ name: "K", icon: "", callback() {} }, loc).visible(el("a"))).toBe(true);
  });

  it("does not duplicate entries when both v14 hook names fire", () => {
    const menu = [];
    const entries = [{ name: "K", icon: "<i/>", callback() {} }];
    pushV14Entries(menu, entries, loc);
    pushV14Entries(menu, entries, loc);
    expect(menu).toHaveLength(1);
  });

  it("the hook handler fills the array passed as the SECOND argument (real Foundry 14 call shape)", () => {
    const tracker = { constructor: { name: "EncounterTracker" } }; // the app is arg 1
    const core = Array.from({ length: 5 }, (_, i) => ({ label: `core${i}`, icon: "", visible: () => true, onClick() {} }));
    const entries = [
      { name: "A", icon: "<a/>", callback() {} },
      { name: "B", icon: "<b/>", callback() {} },
      { name: "C", icon: "<c/>", callback() {} },
    ];
    const handler = trackerEntryContextHandler(() => entries, loc);
    handler(tracker, core);
    expect(core).toHaveLength(8);
    expect(core.slice(5).map((m) => m.label)).toEqual(["L:A", "L:B", "L:C"]);
    for (const m of core.slice(5)) {
      expect(typeof m.visible).toBe("function");
      expect(typeof m.onClick).toBe("function");
    }
  });

  it("the hook handler never pushes into the tracker app", () => {
    const tracker = [];
    trackerEntryContextHandler(() => [{ name: "A", icon: "", callback() {} }], loc)(tracker, undefined);
    expect(tracker).toHaveLength(0);
  });

  it("onClick resolves the id from a descendant of the entry element (v14 passes the li)", () => {
    const callback = vi.fn();
    const menu = [];
    trackerEntryContextHandler(() => [{ name: "A", icon: "", callback }], loc)({}, menu);
    menu[0].onClick({}, { dataset: {}, closest: () => el("z") });
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ dataset: { combatantId: "z" } }));
  });
});
