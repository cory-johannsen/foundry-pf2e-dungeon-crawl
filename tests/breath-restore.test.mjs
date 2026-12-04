import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  restoreAir,
  dropToZero,
  handleAirEffectDeleted,
  buildAirCard,
  onAirCardClick,
  markModuleDeletion,
  resetBreathState,
} from "../scripts/breath-hooks.mjs";

// #1095: "Spoke" and "Breathes again" actions and air restoration.

const MODULE = "pf2e-dungeon-crawl";
const fx = (id, kind) => ({ id, flags: { [MODULE]: { saveOutcome: { kind } } }, system: { badge: { value: 4 } } });

function makeActor({ hp = 5, unconscious = true, air = true, suffocating = true } = {}) {
  const effects = [];
  if (air) effects.push(fx("air", "remainingAir"));
  if (suffocating) effects.push(fx("suf", "suffocating"));
  const actor = {
    id: "a1",
    name: "Pc",
    system: { attributes: { hp: { value: hp } } },
    itemTypes: { effect: effects },
    getCondition: vi.fn((s) => (s === "unconscious" && unconscious ? {} : null)),
    decreaseCondition: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) {
        const i = effects.findIndex((e) => e.id === id);
        if (i >= 0) effects.splice(i, 1);
      }
    }),
  };
  return actor;
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBreathState();
});

describe("restoreAir", () => {
  it("clears both markers and removes Unconscious at HP > 0", async () => {
    const actor = makeActor({ hp: 3 });
    const r = await restoreAir(actor, {});
    expect(r).toEqual({ restored: true, unconsciousRemoved: true });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air", "suf"]);
    expect(actor.decreaseCondition).toHaveBeenCalledWith("unconscious", { forceRemove: true });
  });
  it("leaves Unconscious on a 0-HP creature", async () => {
    const actor = makeActor({ hp: 0 });
    const r = await restoreAir(actor, {});
    expect(r).toEqual({ restored: true, unconsciousRemoved: false });
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("no markers -> not restored, nothing touched; and idempotent", async () => {
    const none = makeActor({ air: false, suffocating: false });
    expect(await restoreAir(none, {})).toEqual({ restored: false, unconsciousRemoved: false });
    expect(none.decreaseCondition).not.toHaveBeenCalled();
    const actor = makeActor();
    await restoreAir(actor, {});
    expect((await restoreAir(actor, {})).restored).toBe(false);
  });
  it("only air (not suffocating) still restores without touching Unconscious", async () => {
    const actor = makeActor({ suffocating: false, unconscious: false });
    expect(await restoreAir(actor, {})).toEqual({ restored: true, unconsciousRemoved: false });
  });
});

describe("expiry listener", () => {
  const item = (kind, parent) => ({ id: "x", parent, flags: { [MODULE]: { saveOutcome: { kind } } } });
  it("restores on a natural expiry", async () => {
    const actor = makeActor({ air: false, suffocating: true });
    await handleAirEffectDeleted(item("remainingAir", actor), { isActiveGm: () => true });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalled();
  });
  it("does not restore a module-initiated deletion (dropToZero, escape success)", async () => {
    const actor = makeActor({ suffocating: false });
    const deps = { isActiveGm: () => true, startSuffocating: vi.fn(async () => {}), announce: vi.fn(async () => {}) };
    await dropToZero({ actor, name: "Pc" }, deps);
    actor.deleteEmbeddedDocuments.mockClear();
    await handleAirEffectDeleted(item("remainingAir", actor), deps);
    // the item id is "x" so mark explicitly for the escape path too
    markModuleDeletion(["x"]);
    await handleAirEffectDeleted(item("suffocating", actor), deps);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("ignores other effects and non-GM clients", async () => {
    const actor = makeActor();
    await handleAirEffectDeleted(item("wasteActions", actor), { isActiveGm: () => true });
    await handleAirEffectDeleted(item("suffocating", actor), { isActiveGm: () => false });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("GM air actions", () => {
  const card = (actor) => ({ id: "m", getFlag: vi.fn(() => ({ actorId: actor.id, tokenId: "t" })) });
  it("builds a card with both actions", () => {
    const html = buildAirCard({ name: "Pc" });
    expect(html).toContain('data-action="spoke"');
    expect(html).toContain("Spoke (lose all air)");
    expect(html).toContain('data-action="breathe"');
    expect(html).toContain("Breathes again");
  });
  it("Spoke zeros the air once; Breathes again restores", async () => {
    const actor = makeActor({ suffocating: false });
    const deps = { isGm: () => true, findSubject: () => ({ actor, name: "Pc" }), startSuffocating: vi.fn(async () => {}), announce: vi.fn(async () => {}) };
    expect(await onAirCardClick({ action: "spoke", message: card(actor), deps })).toBe("spoke");
    expect(await onAirCardClick({ action: "spoke", message: card(actor), deps })).toBe("none");
    expect(deps.startSuffocating).toHaveBeenCalledTimes(1);
    const hp = makeActor({ hp: 2 });
    const d2 = { ...deps, findSubject: () => ({ actor: hp, name: "Pc" }) };
    expect(await onAirCardClick({ action: "breathe", message: card(hp), deps: d2 })).toBe("restored");
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("breathes again"));
  });
  it("non-GM users get nothing", async () => {
    const actor = makeActor();
    const deps = { isGm: () => false, findSubject: () => ({ actor }), startSuffocating: vi.fn(), announce: vi.fn() };
    expect(await onAirCardClick({ action: "spoke", message: card(actor), deps })).toBe("none");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
