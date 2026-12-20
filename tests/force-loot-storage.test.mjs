// @vitest-environment jsdom
// #2208 Task 3: a Loot section on each force card, read back per force, stored on the forces table and kept by the
// #1224 editors. Fixtures carry the LIVE shape of the `forces` Combat flag as well as plain objects.
import { describe, it, expect, vi } from "vitest";
import {
  forceSectionHtml, readForcesFromForm, defaultForce, normalizeForce, encounterResult, renderForceLootSection, wireForceLoot,
} from "../scripts/encounter-forces-dialog.mjs";
import { lootSectionHtml, readLootFromForm, normalizeLoot, withForceLoot, forceLootOf } from "../scripts/encounter-loot.mjs";
import { applyHostilityEdit, applyAlliedEdit, forcesWriteValue } from "../scripts/force-hostility.mjs";
import { savePreset, readLibrary } from "../scripts/force-presets.mjs";

const rope = { name: "Rope", type: "equipment", uuid: "Item.r" };
const gem = { name: "Gem", type: "treasure", uuid: "Item.g" };
const LIST1 = { items: [{ source: rope, quantity: 2 }], coins: { gp: 4 }, includeNpcGear: true };
const LIST2 = { items: [{ source: gem, quantity: 1 }], coins: { sp: 9 }, includeNpcGear: false };
const lootLabels = { title: "Force loot", dropHint: "drop", quantity: "Qty", remove: "x", includeGear: "gear", coins: { pp: "pp", gp: "gp", sp: "sp", cp: "cp" } };

const cards = (forces) => forces.map((f, i) => forceSectionHtml(f, i, { lootLabels })).join("");
const mount = (forces) => {
  document.body.innerHTML = `<form>${cards(forces)}</form>`;
  return document.body;
};

describe("force card Loot section (#2208)", () => {
  it("each card renders its own prefixed section; two cards do not collide", () => {
    const root = mount([defaultForce(0, { loot: LIST1 }), defaultForce(1, { loot: LIST2 })]);
    const names = [...root.querySelectorAll("input")].map((i) => i.name).filter((n) => /loot/i.test(n));
    expect(names).toContain("force-f1-lootGp");
    expect(names).toContain("force-f2-lootGp");
    expect(names).not.toContain("lootGp");
    expect(new Set(names).size).toBe(names.length);
    expect(root.querySelector('[name="force-f1-lootQty0"]').value).toBe("2");
    expect(root.querySelector('[name="force-f2-lootSp"]').value).toBe("9");
    expect(root.querySelector('[name="force-f1-lootIncludeGear"]').checked).toBe(true);
    expect(root.querySelector('[name="force-f2-lootIncludeGear"]').checked).toBe(false);
    expect(root.querySelectorAll("fieldset[data-force]")).toHaveLength(2); // the loot fieldsets are not forces
    expect(root.querySelector("legend").textContent).toContain("#1");
  });
  it("a force with no list renders an empty section", () => {
    const root = mount([defaultForce(0)]);
    expect(root.querySelector('[name="force-f1-lootGp"]').value).toBe("0");
    expect(root.querySelectorAll(".pf2edc-loot-items li")).toHaveLength(0);
  });
  it("readForcesFromForm reads each force's list independently; the encounter-wide read is unaffected", () => {
    const root = mount([defaultForce(0, { loot: LIST1 }), defaultForce(1, { loot: LIST2 })]);
    root.querySelector("form").insertAdjacentHTML("afterbegin", lootSectionHtml({ loot: { coins: { pp: 7 } } }));
    root.querySelector('[name="force-f1-lootQty0"]').value = "5";
    const [a, b] = readForcesFromForm(root, { f1: LIST1.items, f2: LIST2.items });
    expect(a.loot).toEqual(normalizeLoot({ ...LIST1, items: [{ source: rope, quantity: 5 }] }));
    expect(b.loot).toEqual(normalizeLoot(LIST2));
    const global = readLootFromForm(root, []);
    expect(global.coins.pp).toBe(7);
    expect(global.coins.gp).toBe(0);
    expect(global.includeNpcGear).toBe(false);
  });
  it("a force with no list has no loot key (so its table entry and preset equal today's)", () => {
    const root = mount([defaultForce(0)]);
    expect(readForcesFromForm(root)[0]).not.toHaveProperty("loot");
    expect(normalizeForce({ loot: { items: [], coins: { gp: 0 }, includeNpcGear: true } }, 0)).not.toHaveProperty("loot");
    expect(normalizeForce({ loot: "junk" }, 0)).not.toHaveProperty("loot");
    expect(normalizeForce({ loot: LIST1 }, 0).loot).toEqual(normalizeLoot(LIST1));
  });
  it("encounterResult carries each force's list beside the encounter-wide one", () => {
    const root = mount([defaultForce(0, { loot: LIST1 })]);
    const r = encounterResult(root, null, [], { f1: LIST1.items });
    expect(r.forces[0].loot).toEqual(normalizeLoot(LIST1));
    expect(r.loot).toEqual(normalizeLoot());
  });
  it("a preset does not carry a force's loot list (item documents would bloat the setting)", () => {
    const { library } = savePreset(readLibrary(null), "Mine", [normalizeForce({ loot: LIST1 }, 0)], { makeId: () => "p1" });
    expect(library.presets[0].forces[0]).not.toHaveProperty("loot");
  });
});

describe("renderForceLootSection / wireForceLoot (#2208)", () => {
  function setup(force) {
    const root = mount([force]);
    const fs = root.querySelector("fieldset[data-force]");
    const itemsByForce = { [force.id]: force.loot?.items ?? [] };
    const warn = vi.fn();
    const opts = { labels: lootLabels, itemsByForce, resolve: async (uuid) => ({ toObject: () => ({ ...gem, uuid }) }), getDropData: () => ({ type: "Item", uuid: "Item.g" }), warn };
    wireForceLoot(fs, opts);
    return { root, fs, itemsByForce, warn, opts };
  }
  const drop = (el) => {
    const ev = new Event("drop", { bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
  };
  it("a drop on the card's section adds the item to that force only", async () => {
    const { root, fs, itemsByForce } = setup(defaultForce(0, { loot: LIST1 }));
    drop(fs.querySelector(".pf2edc-loot-items"));
    await vi.waitFor(() => expect(fs.querySelectorAll(".pf2edc-loot-items li")).toHaveLength(2));
    expect(itemsByForce.f1.map((r) => r.source.name)).toEqual(["Rope", "Gem"]);
    expect(readForcesFromForm(root, itemsByForce)[0].loot.items.map((r) => r.source.name)).toEqual(["Rope", "Gem"]);
  });
  it("an ignored drop warns and keeps the list", async () => {
    const { fs, warn, opts } = setup(defaultForce(0, { loot: LIST1 }));
    opts.getDropData = () => null;
    drop(fs.querySelector(".pf2edc-loot-items"));
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(fs.querySelectorAll(".pf2edc-loot-items li")).toHaveLength(1);
  });
  it("Remove drops the row and keeps the typed coins", () => {
    const { root, fs, itemsByForce } = setup(defaultForce(0, { loot: LIST1 }));
    fs.querySelector('[name="force-f1-lootGp"]').value = "12";
    fs.querySelector(".pf2edc-loot-remove").click();
    expect(fs.querySelectorAll(".pf2edc-loot-items li")).toHaveLength(0);
    const l = readForcesFromForm(root, itemsByForce)[0].loot;
    expect(l.coins.gp).toBe(12);
    expect(l.items).toEqual([]);
  });
  it("renderForceLootSection re-renders just that card's section", () => {
    const root = mount([defaultForce(0, { loot: LIST1 }), defaultForce(1)]);
    const [fs1, fs2] = root.querySelectorAll("fieldset[data-force]");
    fs2.querySelector('[name="force-f2-lootGp"]').value = "3";
    const itemsByForce = { f1: LIST1.items, f2: [] };
    renderForceLootSection(fs1, normalizeLoot({ coins: { cp: 8 } }), { labels: lootLabels, itemsByForce, resolve: async () => null, getDropData: () => null, warn: vi.fn() });
    expect(fs1.querySelector('[name="force-f1-lootCp"]').value).toBe("8");
    expect(itemsByForce.f1).toEqual([]);
    expect(fs2.querySelector('[name="force-f2-lootGp"]').value).toBe("3"); // untouched
  });
});

describe("stored force loot survives the #1224 editors and clears with a removal marker (#2208)", () => {
  // the live shape: party has no entry; entries { hostility, hostileTo, retaliation, allied?, flipped?, peaceWith?, loot? }
  const live = () => ({
    f1: { hostility: "players", hostileTo: [], retaliation: "force", loot: normalizeLoot(LIST1) },
    f2: { hostility: "players", hostileTo: [], retaliation: "force", allied: true, flipped: { t1: -1 }, loot: normalizeLoot(LIST2) },
  });
  it("applyHostilityEdit keeps every entry's loot", () => {
    const { forces } = applyHostilityEdit(live(), { modes: { f1: "all" } });
    expect(forces.f1.hostility).toBe("all");
    expect(forceLootOf(forces, "f1")).toEqual(normalizeLoot(LIST1));
    expect(forceLootOf(forces, "f2")).toEqual(normalizeLoot(LIST2));
  });
  it("applyAlliedEdit keeps loot when marking and when clearing allied", () => {
    const on = applyAlliedEdit(live(), "f1", true, { t9: -1 });
    expect(on.forces.f1.allied).toBe(true);
    expect(forceLootOf(on.forces, "f1")).toEqual(normalizeLoot(LIST1));
    const off = applyAlliedEdit(live(), "f2", false, {});
    expect(off.forces.f2).not.toHaveProperty("allied");
    expect(forceLootOf(off.forces, "f2")).toEqual(normalizeLoot(LIST2));
  });
  it("removing a list writes a -=loot marker; replacing writes none", () => {
    const prev = live();
    const cleared = forcesWriteValue(prev, withForceLoot(prev, "f1", null));
    expect(cleared.f1).toEqual({ hostility: "players", hostileTo: [], retaliation: "force", "-=loot": null });
    const replaced = forcesWriteValue(prev, withForceLoot(prev, "f1", LIST2));
    expect(replaced.f1).not.toHaveProperty("-=loot");
    expect(replaced.f1.loot).toEqual(normalizeLoot(LIST2));
  });
});
