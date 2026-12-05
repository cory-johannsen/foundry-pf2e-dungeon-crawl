import { describe, it, expect, vi } from "vitest";
import { combatantIdFromTarget, toV14Entry, pushV14Entries } from "../scripts/tracker-context-menu.mjs";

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
});
