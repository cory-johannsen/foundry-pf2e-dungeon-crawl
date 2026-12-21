import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { toggleProseEntry, rollOptionIsOn } from "../scripts/npc-prose-toggle.mjs";
import { endNamedToggle } from "../scripts/npc-prose-execute.mjs";

describe("toggleProseEntry (#984, Investigation finding 1)", () => {
  const goDark = { toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" } };

  it("turns Go Dark on via actor.toggleRollOption('all', 'go-dark', item.id, true)", async () => {
    const toggleRollOption = vi.fn();
    await toggleProseEntry({ toggleRollOption }, { id: "i1" }, goDark, true);
    expect(toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", true);
  });

  it("turns it back off the same way, never by hand-removing the system-granted condition (Review Focus)", async () => {
    const actor = { toggleRollOption: vi.fn(), increaseCondition: vi.fn(), decreaseCondition: vi.fn() };
    await toggleProseEntry(actor, { id: "i1" }, goDark, false);
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", false);
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("falls back to manual applyCondition/removeCondition steps for an entry with no native rule element", async () => {
    const actor = { increaseCondition: vi.fn(), decreaseCondition: vi.fn() };
    const entry = { toggleVia: { kind: "manual" }, steps: [{ op: "applyCondition", slug: "concealed", duration: "untilToggledOff" }] };
    await toggleProseEntry(actor, { id: "i2" }, entry, true);
    expect(actor.increaseCondition).toHaveBeenCalledWith("concealed");
    await toggleProseEntry(actor, { id: "i2" }, entry, false);
    expect(actor.decreaseCondition).toHaveBeenCalledWith("concealed", { forceRemove: true });
  });

  it("the manual fallback ignores timed conditions and non-condition steps", async () => {
    const actor = { increaseCondition: vi.fn(), decreaseCondition: vi.fn() };
    const entry = { toggleVia: { kind: "manual" }, steps: [{ op: "applyCondition", slug: "dazzled", duration: 60 }, { op: "note", text: "x" }] };
    await toggleProseEntry(actor, { id: "i" }, entry, true);
    expect(actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("a rollOption entry on an actor without toggleRollOption fails loudly", async () => {
    await expect(toggleProseEntry({}, { id: "i" }, goDark, true)).rejects.toThrow();
  });
});

describe("rollOptionIsOn", () => {
  it("reads the actor's live roll options", () => {
    const via = { kind: "rollOption", domain: "all", option: "go-dark" };
    expect(rollOptionIsOn({ rollOptions: { all: { "go-dark": true } } }, via)).toBe(true);
    expect(rollOptionIsOn({ rollOptions: { all: {} } }, via)).toBe(false);
    expect(rollOptionIsOn({}, { kind: "manual" })).toBe(false);
  });
});

// #3234: endNamedToggle turns the actor's own named prose toggle (Go Dark) off, only when it is on.
// Lookup: `matchProseEntry(deps.table, item)` over `deps.actorActionItems(actor)`, the same lookup
// `executeNpcProseCandidate` uses; Go Dark's entry is `toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" }`.
describe("endNamedToggle (#3234)", () => {
  const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
  const goDarkEntry = table.find((e) => e.key === "go-dark|sicklight-wisp");
  // the real pf2e 8.7.2 Sicklight Wisp Go Dark text (pack shape), hash-pinned by the prose entry above
  const GO_DARK_TEXT = JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, "vaultlines-bestiary/adventure-toolbox/sicklight-wisp.json"), "utf8")).items.find((i) => i.name === "Go Dark").system.description.value;
  const goDarkItem = (over = {}) => ({ id: "gd1", name: "Go Dark", system: { description: { value: GO_DARK_TEXT } }, ...over });
  const wisp = ({ on = true, flagged = false, hasItem = true } = {}) => {
    const flag = flagged ? [{ stateKey: goDarkEntry.key, itemId: "gd1", regionIds: [] }] : [];
    const actor = {
      toggleRollOption: vi.fn(),
      rollOptions: { all: { "go-dark": on } },
      getFlag: vi.fn(() => (flagged ? flag : undefined)),
      setFlag: vi.fn(),
      unsetFlag: vi.fn(),
    };
    return { actor, items: hasItem ? [goDarkItem()] : [] };
  };
  const depsFor = (items, tbl = table) => ({ table: tbl, actorActionItems: () => items });

  it("Go Dark on: turns the roll option off through toggleProseEntry and returns true", async () => {
    const { actor, items } = wisp({ on: true });
    expect(await endNamedToggle(actor, "Go Dark", depsFor(items))).toBe(true);
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "gd1", false);
  });
  it("clears the module's own active-toggle record so Go Dark can be used again", async () => {
    const { actor, items } = wisp({ on: true, flagged: true });
    await endNamedToggle(actor, "Go Dark", depsFor(items));
    expect(actor.unsetFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "activeToggles");
  });
  it("Go Dark already off: no toggle call, false, no error", async () => {
    const { actor, items } = wisp({ on: false });
    expect(await endNamedToggle(actor, "Go Dark", depsFor(items))).toBe(false);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("finds Go Dark by name among the actor's other action items", async () => {
    const { actor, items } = wisp({ on: true });
    const other = { id: "fs1", name: "Feed on Sickness", system: { description: { value: "<p>x</p>" } } };
    expect(await endNamedToggle(actor, "Go Dark", depsFor([other, ...items]))).toBe(true);
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "gd1", false);
  });
  it("no Go Dark item: false, no error", async () => {
    const { actor, items } = wisp({ hasItem: false });
    expect(await endNamedToggle(actor, "Go Dark", depsFor(items))).toBe(false);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("an item with no reviewed prose entry (changed text): false", async () => {
    const { actor } = wisp({ on: true });
    const changed = [goDarkItem({ system: { description: { value: "<p>Something else</p>" } } })];
    expect(await endNamedToggle(actor, "Go Dark", depsFor(changed))).toBe(false);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("toggleProseEntry throwing is caught and returns false", async () => {
    const { actor, items } = wisp({ on: true });
    actor.toggleRollOption.mockRejectedValue(new Error("boom"));
    expect(await endNamedToggle(actor, "Go Dark", depsFor(items))).toBe(false);
  });
  it("never throws on a missing actor or deps", async () => {
    expect(await endNamedToggle(null, "Go Dark", {})).toBe(false);
  });
});
