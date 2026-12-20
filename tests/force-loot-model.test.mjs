// @vitest-environment jsdom
// #2208 Task 1: the loot list model with a field prefix, and the per-force accessors.
import { describe, it, expect } from "vitest";
import { lootSectionHtml, readLootFromForm, forceLootOf, withForceLoot, normalizeLoot } from "../scripts/encounter-loot.mjs";

const rope = { name: "Rope", type: "equipment", uuid: "Item.r" };
const gem = { name: "Gem", type: "treasure", uuid: "Item.g" };

// Captured from the code BEFORE #2208 (default prefix must stay byte-identical).
const BASELINE_FULL =
  "<fieldset class=\"pf2edc-loot\"><legend>Loot</legend><div class=\"pf2edc-loot-drop\">Drop items here</div><ul class=\"pf2edc-loot-items\"><li data-loot-index=\"0\"><span class=\"pf2edc-loot-name\">Rope</span><input type=\"number\" min=\"1\" step=\"1\" name=\"lootQty0\" value=\"2\" aria-label=\"Quantity\" /><button type=\"button\" class=\"pf2edc-loot-remove\" data-loot-index=\"0\">Remove</button></li></ul><div class=\"pf2edc-loot-coins\"><label>pp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootPp\" value=\"0\" /></label><label>gp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootGp\" value=\"4\" /></label><label>sp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootSp\" value=\"0\" /></label><label>cp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootCp\" value=\"1\" /></label></div><label><input type=\"checkbox\" name=\"lootIncludeGear\" checked /> Also pay the NPCs' own gear</label></fieldset>";
const BASELINE_EMPTY =
  "<fieldset class=\"pf2edc-loot\"><legend>Loot</legend><div class=\"pf2edc-loot-drop\">Drop items here</div><ul class=\"pf2edc-loot-items\"></ul><div class=\"pf2edc-loot-coins\"><label>pp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootPp\" value=\"0\" /></label><label>gp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootGp\" value=\"0\" /></label><label>sp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootSp\" value=\"0\" /></label><label>cp <input type=\"number\" min=\"0\" step=\"1\" name=\"lootCp\" value=\"0\" /></label></div><label><input type=\"checkbox\" name=\"lootIncludeGear\" /> Also pay the NPCs' own gear</label></fieldset>";
const FULL = { items: [{ source: rope, quantity: 2 }], coins: { gp: 4, cp: 1 }, includeNpcGear: true };

describe("lootSectionHtml prefix (#2208)", () => {
  it("the default prefix output is byte-identical to the pre-#2208 markup", () => {
    expect(lootSectionHtml({ loot: FULL })).toBe(BASELINE_FULL);
    expect(lootSectionHtml({})).toBe(BASELINE_EMPTY);
    expect(lootSectionHtml({ loot: FULL, prefix: "" })).toBe(BASELINE_FULL);
  });
  it("a prefix is applied to every input name and recorded on the fieldset", () => {
    document.body.innerHTML = `<form>${lootSectionHtml({ loot: FULL, prefix: "f1-" })}</form>`;
    const names = [...document.querySelectorAll("input")].map((i) => i.name);
    expect(names).toEqual(["f1-lootQty0", "f1-lootPp", "f1-lootGp", "f1-lootSp", "f1-lootCp", "f1-lootIncludeGear"]);
    expect(document.querySelector("fieldset").dataset.lootPrefix).toBe("f1-");
  });
});

describe("readLootFromForm prefix (#2208)", () => {
  it("round-trips items, coins and the checkbox, and two prefixes on one root read independently", () => {
    const other = { items: [{ source: gem, quantity: 1 }], coins: { pp: 3 }, includeNpcGear: false };
    document.body.innerHTML = `<form>${lootSectionHtml({ loot: FULL })}${lootSectionHtml({ loot: FULL, prefix: "f1-" })}${lootSectionHtml({ loot: other, prefix: "f2-" })}</form>`;
    const root = document.body;
    document.querySelector('[name="f1-lootQty0"]').value = "5";
    expect(readLootFromForm(root, FULL.items, "f1-")).toEqual({ items: [{ source: rope, quantity: 5 }], coins: { pp: 0, gp: 4, sp: 0, cp: 1 }, includeNpcGear: true });
    expect(readLootFromForm(root, other.items, "f2-")).toEqual(normalizeLoot(other));
    // the unprefixed section is untouched by either
    expect(readLootFromForm(root, FULL.items).items[0].quantity).toBe(2);
    expect(readLootFromForm(root, FULL.items).includeNpcGear).toBe(true);
  });
  it("a prefix with no matching inputs reads as the rows' own quantities and no coins", () => {
    document.body.innerHTML = `<form>${lootSectionHtml({ loot: FULL })}</form>`;
    const l = readLootFromForm(document.body, [{ source: rope, quantity: 3 }], "zz-");
    expect(l).toEqual({ items: [{ source: rope, quantity: 3 }], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false });
  });
});

describe("forceLootOf (#2208)", () => {
  const forces = { f1: { hostility: "players", hostileTo: [], retaliation: "force", loot: FULL }, f2: { hostility: "all", hostileTo: [] } };
  it("returns the normalized list of a force", () => {
    expect(forceLootOf(forces, "f1")).toEqual(normalizeLoot(FULL));
  });
  it("is empty for a missing force, a force with no list, junk and null", () => {
    const empty = normalizeLoot();
    for (const [f, id] of [[forces, "nope"], [forces, "f2"], [null, "f1"], [undefined, "f1"], ["junk", "f1"], [[], "f1"], [{ f1: "x" }, "f1"], [{ f1: { loot: "junk" } }, "f1"], [forces, undefined]]) {
      expect(forceLootOf(f, id)).toEqual(empty);
    }
  });
  it("does not read inherited keys", () => {
    expect(forceLootOf({}, "constructor")).toEqual(normalizeLoot());
  });
});

describe("withForceLoot (#2208)", () => {
  const base = () => ({ party: { hostility: "players", hostileTo: [] }, f1: { hostility: "players", hostileTo: [], allied: true, flipped: { t: -1 } }, f2: { hostility: "all", hostileTo: [], loot: FULL } });
  it("sets a list on a force, keeping its other keys", () => {
    const prev = base();
    const next = withForceLoot(prev, "f1", FULL);
    expect(next.f1).toEqual({ hostility: "players", hostileTo: [], allied: true, flipped: { t: -1 }, loot: normalizeLoot(FULL) });
    expect(next.f2).toEqual(prev.f2);
  });
  it("replaces an existing list", () => {
    const next = withForceLoot(base(), "f2", { coins: { sp: 9 } });
    expect(next.f2.loot).toEqual(normalizeLoot({ coins: { sp: 9 } }));
  });
  it("deletes the key for an empty list (the checkbox alone is not a list)", () => {
    for (const empty of [undefined, null, {}, { includeNpcGear: true }, { items: [], coins: { gp: 0 } }]) {
      const next = withForceLoot(base(), "f2", empty);
      expect("loot" in next.f2).toBe(false);
      expect(next.f2.hostility).toBe("all");
    }
  });
  it("never mutates its input", () => {
    const prev = base();
    const snap = structuredClone(prev);
    withForceLoot(prev, "f1", FULL);
    withForceLoot(prev, "f2", null);
    expect(prev).toEqual(snap);
  });
  it("returns a missing force entry, party or a malformed table unchanged", () => {
    const prev = base();
    expect(withForceLoot(prev, "nope", FULL)).toBe(prev);
    expect(withForceLoot(prev, "party", FULL).party.loot).toBeUndefined();
    expect(withForceLoot(null, "f1", FULL)).toBe(null);
    const arr = [];
    expect(withForceLoot(arr, "f1", FULL)).toBe(arr);
  });
});
