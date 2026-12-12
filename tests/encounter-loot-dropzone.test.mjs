// @vitest-environment jsdom
// #1562 (live check failure): only the thin "Drop items here" strip accepted a drop; a drop anywhere else in the
// Loot box (the list, a coin field, the fieldset itself) was ignored. The whole fieldset is now the drop zone.
import { describe, it, expect, vi } from "vitest";
import { lootSectionHtml, wireLootDropZone, LOOT_DRAGOVER_CLASS } from "../scripts/encounter-loot.mjs";

const items = [{ source: { name: "Healing Potion", type: "consumable" }, quantity: 1 }];

function build() {
  document.body.innerHTML = `<form><div class="host">${lootSectionHtml({ loot: { items } })}</div></form>`;
  const fieldset = document.querySelector("fieldset.pf2edc-loot");
  const onDrop = vi.fn();
  wireLootDropZone(fieldset, onDrop);
  return { fieldset, onDrop };
}

const dragEvent = (type, { relatedTarget = null } = {}) => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  ev.dataTransfer = { dropEffect: "none", getData: () => "" };
  Object.defineProperty(ev, "relatedTarget", { value: relatedTarget }); // a plain Event has none; DragEvent does
  return ev;
};

describe("wireLootDropZone (#1562)", () => {
  it.each([
    ["the fieldset itself", (f) => f],
    ["the drop strip", (f) => f.querySelector(".pf2edc-loot-drop")],
    ["the item list", (f) => f.querySelector(".pf2edc-loot-items")],
    ["an item row", (f) => f.querySelector(".pf2edc-loot-items li")],
    ["a quantity input", (f) => f.querySelector('input[name="lootQty0"]')],
    ["a coin field", (f) => f.querySelector('input[name="lootGp"]')],
    ["the legend", (f) => f.querySelector("legend")],
    ["the NPC-gear checkbox", (f) => f.querySelector('input[name="lootIncludeGear"]')],
  ])("a drop on %s is handled, once", (_name, pick) => {
    const { fieldset, onDrop } = build();
    const ev = dragEvent("drop");
    pick(fieldset).dispatchEvent(ev);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop.mock.calls[0][0]).toBe(ev);
    expect(ev.defaultPrevented).toBe(true); // an input must not insert the dragged text
  });

  it("dragover on any child is accepted (default prevented) so the browser allows the drop", () => {
    const { fieldset } = build();
    for (const el of [fieldset, fieldset.querySelector(".pf2edc-loot-items"), fieldset.querySelector('input[name="lootGp"]')]) {
      const ev = dragEvent("dragover");
      el.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect(ev.dataTransfer.dropEffect).toBe("copy");
    }
  });

  it("highlights the box while a drag is over any part of it and clears it on drop", () => {
    const { fieldset } = build();
    fieldset.querySelector('input[name="lootGp"]').dispatchEvent(dragEvent("dragenter"));
    expect(fieldset.classList.contains(LOOT_DRAGOVER_CLASS)).toBe(true);
    fieldset.dispatchEvent(dragEvent("drop"));
    expect(fieldset.classList.contains(LOOT_DRAGOVER_CLASS)).toBe(false);
  });

  it("clears the highlight when the drag leaves the box, but not when it only moves between children", () => {
    const { fieldset } = build();
    const gp = fieldset.querySelector('input[name="lootGp"]');
    fieldset.dispatchEvent(dragEvent("dragenter"));
    gp.dispatchEvent(dragEvent("dragleave", { relatedTarget: fieldset.querySelector(".pf2edc-loot-items") }));
    expect(fieldset.classList.contains(LOOT_DRAGOVER_CLASS)).toBe(true);
    gp.dispatchEvent(dragEvent("dragleave", { relatedTarget: document.body }));
    expect(fieldset.classList.contains(LOOT_DRAGOVER_CLASS)).toBe(false);
  });

  it("attaching twice to the same fieldset does not double-fire", () => {
    const { fieldset, onDrop } = build();
    wireLootDropZone(fieldset, onDrop);
    fieldset.querySelector(".pf2edc-loot-drop").dispatchEvent(dragEvent("drop"));
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it("a drop outside the box is not handled", () => {
    const { onDrop } = build();
    document.querySelector("form").dispatchEvent(dragEvent("drop"));
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("a throwing handler still clears the highlight", () => {
    document.body.innerHTML = `<div class="host">${lootSectionHtml({ loot: { items } })}</div>`;
    const fieldset = document.querySelector("fieldset.pf2edc-loot");
    wireLootDropZone(fieldset, () => {
      throw new Error("boom");
    });
    fieldset.dispatchEvent(dragEvent("dragenter"));
    expect(() => fieldset.dispatchEvent(dragEvent("drop"))).not.toThrow();
    expect(fieldset.classList.contains(LOOT_DRAGOVER_CLASS)).toBe(false);
  });
});

describe("the dialog wiring (#1562)", () => {
  it("attaches the zone to the fieldset, not to the strip", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("scripts/encounter-forces-dialog.mjs", "utf8"); // vitest runs from the repo root
    expect(src).toMatch(/wireLootDropZone\(lootHost\.querySelector\("\.pf2edc-loot"\)/);
    expect(src).not.toMatch(/\.pf2edc-loot-drop"\);\s*\n\s*drop\.addEventListener/);
  });
});
