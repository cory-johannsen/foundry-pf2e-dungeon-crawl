import { describe, it, expect, vi } from "vitest";
import { toggleProseEntry, rollOptionIsOn } from "../scripts/npc-prose-toggle.mjs";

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
