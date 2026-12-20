// @vitest-environment jsdom
// #3078: the Generate Encounter dialog's "Party members taking part" checklist, wired through the real
// chooseEncounterForces / buildForcesDialogConfig with a jsdom form.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../scripts/data-loader.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  loadEncounterMaps: vi.fn(async () => []),
}));
vi.mock("../scripts/ui/dungeon-app.mjs", () => ({ skillLabel: (s) => s }));

const { chooseEncounterForces, encounterResult, canGenerate, defaultEncounterResult } = await import("../scripts/encounter-forces-dialog.mjs");
const { xpBudget } = await import("../scripts/encounter-roster.mjs");

// Live shape (#3078 read-only query): party.members is a plain Array of character Actors with 16-char string ids.
const MEMBERS = [
  { id: "JXoEHUzeuuvD5m75", name: "Cleric", type: "character" },
  { id: "fUaNXbus5YNqdHAD", name: "Fighter", type: "character" },
  { id: "pIf0edwhMXJ9uPXw", name: "Gunslinger", type: "character" },
  { id: "zaUAHAh9M0LJcHuX", name: "Kineticist", type: "character" },
];
const ID = (i) => MEMBERS[i].id;

let config;
let root;
async function openDialog({ members = MEMBERS, partySize = 4, prefill = null } = {}) {
  globalThis.game = {
    user: { id: "gm", name: "GM", isGM: false }, // isGM false: no presets row
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${JSON.stringify(d ?? {})}` },
    settings: { get: () => ({}) },
  };
  globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: vi.fn(async (c) => ((config = c), "cancel")), prompt: vi.fn(), confirm: vi.fn() } } },
    utils: { escapeHTML: (s) => String(s), randomID: () => "id" },
  };
  const api = { listCreatureTraits: vi.fn(async () => []), partyLevel: vi.fn(async () => 3) };
  await chooseEncounterForces({ api, scene: null, partySize, partyLevel: 3, members, prefill });
  document.body.innerHTML = `<div class="dlg">${config.content}<button data-action="generate"></button></div>`;
  root = document.body.querySelector(".dlg");
  config.render(null, { element: root });
}
const box = (i) => root.querySelector(`input[name="participant-${ID(i)}"]`);
const untick = (i) => {
  box(i).checked = false;
  box(i).dispatchEvent(new Event("change", { bubbles: true }));
};
const budgetText = () => root.querySelector(".pf2edc-force-budget").textContent;
const generateBtn = () => root.querySelector('button[data-action="generate"]');
const resultNow = () => config.buttons.find((b) => b.action === "generate").callback(null, null, { element: root });

afterEach(() => {
  for (const k of ["game", "ui", "foundry"]) delete globalThis[k];
  document.body.innerHTML = "";
});

describe("the participants checklist in the dialog", () => {
  it("renders one checked checkbox per party member", async () => {
    await openDialog();
    expect(root.querySelector("fieldset.pf2edc-participants")).not.toBeNull();
    for (let i = 0; i < 4; i++) expect(box(i).checked).toBe(true);
  });
  it("renders no checklist when no members are passed (default: whole party, unchanged dialog)", async () => {
    await openDialog({ members: [] });
    expect(root.querySelector(".pf2edc-participants")).toBeNull();
  });
  it("the budget label starts at the whole party's size and follows the number checked", async () => {
    await openDialog();
    expect(budgetText()).toContain(`${xpBudget("moderate", 4)} XP`);
    untick(3);
    expect(budgetText()).toContain(`${xpBudget("moderate", 3)} XP`);
    expect(xpBudget("moderate", 3)).not.toBe(xpBudget("moderate", 4));
    untick(2);
    expect(budgetText()).toContain(`${xpBudget("moderate", 2)} XP`);
  });
  it("a single checked member is legal: the budget is a party of 1 and Generate stays enabled", async () => {
    await openDialog();
    untick(1); untick(2); untick(3);
    expect(budgetText()).toContain(`${xpBudget("moderate", 1)} XP`);
    expect(generateBtn().disabled).toBe(false);
    expect(resultNow().participants).toEqual([ID(0)]);
  });
  it("none checked disables Generate", async () => {
    await openDialog();
    for (let i = 0; i < 4; i++) untick(i);
    expect(generateBtn().disabled).toBe(true);
    box(0).checked = true;
    box(0).dispatchEvent(new Event("change", { bubbles: true }));
    expect(generateBtn().disabled).toBe(false);
  });
  it("the result carries participants: the checked ids in member order; null when all are checked", async () => {
    await openDialog();
    expect(resultNow().participants).toBeNull();
    untick(1);
    expect(resultNow().participants).toEqual([ID(0), ID(2), ID(3)]);
  });
});

describe("every budget surface follows the checked count", () => {
  const ogre = { pack: "pf2e.b1", id: "ogre", name: "Ogre", level: 2, count: 1 };
  const tableText = () => root.querySelector(".pf2edc-force-budget-table").textContent;
  const pinText = () => root.querySelector(".pf2edc-force-pin-budget").textContent;
  const perForce = () => {
    const r = root.querySelector('input[name="budgetMode"][value="perForce"]');
    r.checked = true;
    r.dispatchEvent(new Event("change", { bubbles: true }));
  };
  it("perForce: the combined row's XP is the tier budget for the checked size", async () => {
    await openDialog();
    perForce();
    expect(tableText()).toContain(`${xpBudget("moderate", 4)} XP`);
    untick(3); untick(2);
    expect(tableText()).toContain(`${xpBudget("moderate", 2)} XP`);
    expect(tableText()).not.toContain(`${xpBudget("moderate", 4)} XP`);
  });
  it("perForce: the beyond-Extreme limit named in the table is Extreme's budget for the checked size", async () => {
    await openDialog({ prefill: { forces: [{ name: "Second" }] } });
    perForce();
    for (const sel of root.querySelectorAll('select[name$="-tier"]')) {
      sel.value = "extreme";
      sel.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(tableText()).toContain(`"n":${xpBudget("extreme", 4)}`);
    untick(3);
    expect(tableText()).toContain(`"n":${xpBudget("extreme", 3)}`);
  });
  it("split: a pinned creature's cap (the force's share of the budget) follows the checked size", async () => {
    await openDialog({ prefill: { pins: [ogre] } });
    expect(pinText()).toContain(`"cap":${xpBudget("moderate", 4)}`);
    untick(3);
    expect(pinText()).toContain(`"cap":${xpBudget("moderate", 3)}`);
  });
  it("perForce: a pinned creature's cap is the tier budget for the checked size", async () => {
    await openDialog({ prefill: { pins: [ogre] } });
    perForce();
    expect(pinText()).toContain(`"cap":${xpBudget("moderate", 4)}`);
    untick(1);
    expect(pinText()).toContain(`"cap":${xpBudget("moderate", 3)}`);
  });
});

describe("encounterResult / canGenerate / default result", () => {
  const scene = { enabled: false, mapId: null, start: "manual" };
  const rootWith = (checkedIds) => ({
    querySelector: () => null,
    querySelectorAll: (sel) =>
      sel.startsWith("input[name^=\"participant-\"]") ? checkedIds.map((value) => ({ value })) : [],
  });
  it("adds participants when members are given and none when they are not", () => {
    expect(encounterResult(rootWith([ID(0), ID(1)]), scene, [], {}, MEMBERS).participants).toEqual([ID(0), ID(1)]);
    expect(encounterResult(rootWith([ID(0), ID(1), ID(2), ID(3)]), scene, [], {}, MEMBERS).participants).toBeNull();
    expect(encounterResult(rootWith([]), scene, [], {}, MEMBERS).participants).toEqual([]);
    expect(encounterResult(rootWith([ID(0)]), scene)).not.toHaveProperty("participants");
  });
  it("canGenerate also needs participants unless told they are fine", () => {
    expect(canGenerate({ mode: "perForce", sharesOk: true, sceneOk: true })).toBe(true);
    expect(canGenerate({ mode: "perForce", sharesOk: true, sceneOk: true, participantsOk: false })).toBe(false);
  });
  it("the GM-less seat default result has no participants key (whole party)", () => {
    expect(defaultEncounterResult()).not.toHaveProperty("participants");
  });
});

describe("the strings", () => {
  it("every PF2EDC.Encounter participants string the code reads is in lang/en.json", async () => {
    const { readFileSync } = await import("node:fs");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    for (const k of ["ParticipantsTitle", "ParticipantsHint", "NoParticipants"]) {
      expect(typeof lang[`PF2EDC.Encounter.${k}`]).toBe("string");
      expect(lang[`PF2EDC.Encounter.${k}`].length).toBeGreaterThan(10);
    }
  });
});
