// tests/dungeon-strike-riders-carry.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  recordGrab,
  clearGrab,
  clearGrabsInvolving,
  grabRecordOf,
  releaseGrab,
  setGrabCarry,
  handleGrabConditionRemoved,
} from "../scripts/dungeon-strike-riders.mjs";

// #1385: a grab record may carry a `carry` block (the mode of the carry move,
// the elevation to restore on the carried token, whether the module applied
// Encumbered to the carrier). Every way a record ends settles it.

function combatant(id, { conditions = [], elevation = 0 } = {}) {
  const actor = {
    uuid: `Actor.${id}`,
    conditions: conditions.map((slug) => ({ slug })),
    decreaseCondition: vi.fn(async function (slug) {
      this.conditions = this.conditions.filter((c) => c.slug !== slug);
    }),
  };
  const token = { elevation, update: vi.fn(async function (data) { Object.assign(this, data); }) };
  return { id, name: id, isDefeated: false, actor, token };
}

function makeCombat(combatants) {
  const flags = {};
  return {
    round: 2,
    combatants,
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => {
      flags[key] = value;
    }),
  };
}

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

async function carried({ encumbered = false } = {}) {
  const roc = combatant("roc", { conditions: encumbered ? ["encumbered"] : [] });
  const pc = combatant("pc", { conditions: ["grabbed"], elevation: 0 });
  const combat = makeCombat([roc, pc]);
  await recordGrab(combat, roc, pc, { limb: "Talon" });
  return { roc, pc, combat };
}

describe("setGrabCarry (#1385)", () => {
  it("merges a carry block into the record and leaves the other fields alone", async () => {
    const { combat } = await carried();
    const before = grabRecordOf(combat, "roc");
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: false });
    expect(grabRecordOf(combat, "roc")).toEqual({ ...before, carry: { mode: "fly", restoreElevation: 0, encumberedApplied: false } });
  });

  it("a second call replaces the block's values (merge, not append)", async () => {
    const { combat } = await carried();
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0 });
    expect(grabRecordOf(combat, "roc").carry).toEqual({ mode: "stride", restoreElevation: 0, encumberedApplied: true });
  });

  it("does nothing, and does not throw, when the grabber holds no one", async () => {
    const combat = makeCombat([combatant("roc")]);
    await expect(setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0 })).resolves.toBeUndefined();
    expect(grabRecordOf(combat, "roc")).toBeNull();
  });

  it("a record without a carry block has exactly the pre-#1385 shape", async () => {
    const { combat } = await carried();
    expect(grabRecordOf(combat, "roc")).toEqual({ targetId: "pc", targetActorUuid: "Actor.pc", limb: "talon", round: 2 });
  });

  it("re-recording the same grab on the same target keeps the carry block (a re-Grab mid-carry)", async () => {
    const { roc, pc, combat } = await carried();
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: false });
    await recordGrab(combat, roc, pc, { limb: "Talon" });
    expect(grabRecordOf(combat, "roc").carry).toMatchObject({ mode: "fly" });
  });

  it("re-recording on a different target drops the carry block", async () => {
    const { roc, combat } = await carried();
    const other = combatant("other", { conditions: ["grabbed"] });
    combat.combatants.push(other);
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: false });
    await recordGrab(combat, roc, other, { limb: "Talon" });
    expect(grabRecordOf(combat, "roc").carry).toBeUndefined();
  });
});

describe("releaseGrab with a carry block (#1385)", () => {
  it("restores the carried token's elevation and still releases the grab as before", async () => {
    const { roc, pc, combat } = await carried();
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: false });
    pc.token.elevation = 30;
    expect(await releaseGrab(combat, roc)).toBe(true);
    expect(pc.token.update).toHaveBeenCalledWith({ elevation: 0 });
    expect(pc.token.elevation).toBe(0);
    expect(pc.actor.decreaseCondition).toHaveBeenCalledWith("grabbed", { forceRemove: true });
    expect(grabRecordOf(combat, "roc")).toBeNull();
  });

  it("restores a non-zero elevation the captive had before being carried", async () => {
    const { roc, pc, combat } = await carried();
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 10, encumberedApplied: false });
    pc.token.elevation = 30;
    await releaseGrab(combat, roc);
    expect(pc.token.elevation).toBe(10);
  });

  it("removes Encumbered from the carrier when the module applied it", async () => {
    const { roc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: true });
    await releaseGrab(combat, roc);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(roc.actor.conditions).toEqual([]);
  });

  it("leaves Encumbered alone when it was already there (encumberedApplied false)", async () => {
    const { roc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    await releaseGrab(combat, roc);
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(roc.actor.conditions).toEqual([{ slug: "encumbered" }]);
  });

  it("finds the carrier by id when only { id } is passed (the Escape path)", async () => {
    const { roc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: true });
    expect(await releaseGrab(combat, { id: "roc" })).toBe(true);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("a record without a carry block touches no token and no carrier condition", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    expect(await releaseGrab(combat, roc)).toBe(true);
    expect(pc.token.update).not.toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });

  it("a missing target token or actor does not throw and the grab still releases", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    pc.token = null;
    roc.actor = null;
    expect(await releaseGrab(combat, roc)).toBe(true);
    expect(grabRecordOf(combat, "roc")).toBeNull();
  });

  it("a token update that throws is logged, does not block the other steps, and still releases", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    pc.token.update = vi.fn(async () => { throw new Error("nope"); });
    expect(await releaseGrab(combat, roc)).toBe(true);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(pc.actor.decreaseCondition).toHaveBeenCalledWith("grabbed", { forceRemove: true });
    expect(err.mock.calls.flat().join(" ")).toContain("#1385");
    err.mockRestore();
  });

  it("a Encumbered removal that throws is logged and does not block the elevation step", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    roc.actor.decreaseCondition = vi.fn(async () => { throw new Error("nope"); });
    pc.token.elevation = 20;
    expect(await releaseGrab(combat, roc)).toBe(true);
    expect(pc.token.elevation).toBe(0);
    err.mockRestore();
  });

  it("returns false and changes nothing for a grabber holding no one", async () => {
    const roc = combatant("roc");
    const combat = makeCombat([roc]);
    expect(await releaseGrab(combat, roc)).toBe(false);
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });
});

describe("the other ways a carried grab ends (#1385)", () => {
  it("the condition-removed hook (Escape, GM deletes Grabbed) removes the module's Encumbered and restores elevation", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    pc.token.elevation = 25;
    pc.actor.conditions = [];
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", parent: pc.actor }, { combats: [combat] });
    expect(grabRecordOf(combat, "roc")).toBeNull();
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(pc.token.elevation).toBe(0);
  });

  it("clearGrab settles the carry the same way", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: true });
    pc.token.elevation = 5;
    await clearGrab(combat, "roc");
    expect(grabRecordOf(combat, "roc")).toBeNull();
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(pc.token.elevation).toBe(0);
  });

  it("a defeated carrier (clearGrabsInvolving) leaves the captive where it stands, elevation restored, Encumbered removed", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    pc.token.elevation = 30;
    await clearGrabsInvolving(combat, "roc");
    expect(grabRecordOf(combat, "roc")).toBeNull();
    expect(pc.token.elevation).toBe(0);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("a defeated captive (clearGrabsInvolving) settles the carrier's Encumbered but leaves its own token alone", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: true });
    await clearGrabsInvolving(combat, "pc");
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(pc.token.update).not.toHaveBeenCalled();
  });

  it("clearGrabsInvolving for a record without a carry block is exactly as before", async () => {
    const { roc, pc, combat } = await carried({ encumbered: true });
    await clearGrabsInvolving(combat, "roc");
    expect(grabRecordOf(combat, "roc")).toBeNull();
    expect(pc.token.update).not.toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });

  it("clearGrabsInvolving leaves an unrelated carrier's record and Encumbered alone", async () => {
    const { roc, combat } = await carried({ encumbered: true });
    const bystander = combatant("bystander");
    combat.combatants.push(bystander);
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: true });
    await clearGrabsInvolving(combat, "bystander");
    expect(grabRecordOf(combat, "roc")).toMatchObject({ carry: { encumberedApplied: true } });
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });
});

describe("re-grab of a different creature settles the old carry (#1907)", () => {
  async function carrying({ encumberedApplied = true } = {}) {
    const roc = combatant("roc", { conditions: encumberedApplied ? ["encumbered"] : [] });
    const a = combatant("a", { conditions: ["grabbed"], elevation: 30 });
    const b = combatant("b", { elevation: 0 });
    const combat = makeCombat([roc, a, b]);
    await recordGrab(combat, roc, a, { limb: "Talon" });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 10, encumberedApplied });
    return { roc, a, b, combat };
  }

  it("restores the old captive's elevation, removes module-applied Encumbered, stores no carry", async () => {
    const { roc, a, b, combat } = await carrying();
    await recordGrab(combat, roc, b, { limb: "Talon" });
    expect(a.token.update).toHaveBeenCalledWith({ elevation: 10 });
    expect(b.token.update).not.toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    const rec = grabRecordOf(combat, "roc");
    expect(rec.targetId).toBe("b");
    expect(rec.carry).toBeUndefined();
  });

  it("re-grabbing the same creature keeps the carry and settles nothing", async () => {
    const { roc, a, combat } = await carrying();
    await recordGrab(combat, roc, a, { limb: "Talon" });
    expect(a.token.update).not.toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(grabRecordOf(combat, "roc").carry).toBeTruthy();
  });

  it("a previous record without a carry block makes no token or condition calls", async () => {
    const roc = combatant("roc");
    const a = combatant("a");
    const b = combatant("b");
    const combat = makeCombat([roc, a, b]);
    await recordGrab(combat, roc, a, { limb: "Talon" });
    await recordGrab(combat, roc, b, { limb: "Talon" });
    expect(a.token.update).not.toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });

  it("leaves Encumbered the actor had on its own", async () => {
    const { roc, a, b, combat } = await carrying({ encumberedApplied: false });
    roc.actor.conditions = [{ slug: "encumbered" }];
    await recordGrab(combat, roc, b, { limb: "Talon" });
    expect(a.token.update).toHaveBeenCalledWith({ elevation: 10 });
    expect(roc.actor.decreaseCondition).not.toHaveBeenCalled();
  });

  it("a rejecting token update still stores the new record", async () => {
    const { roc, a, b, combat } = await carrying();
    a.token.update.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await recordGrab(combat, roc, b, { limb: "Talon" });
    expect(grabRecordOf(combat, "roc").targetId).toBe("b");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("the Clumsy a carry rider applied comes off with the grab (#1862)", () => {
  /** A captive with a valued Clumsy: decreaseCondition lowers by 1 (or removes with forceRemove). */
  function withClumsy(c, value) {
    c.actor.conditions = [{ slug: "grabbed" }, ...(value ? [{ slug: "clumsy", value }] : [])];
    c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
    c.actor.decreaseCondition = vi.fn(async function (slug, opts = {}) {
      const have = this.conditions.find((x) => x.slug === slug);
      if (!have) return;
      if (opts.forceRemove || have.value == null || have.value <= 1) this.conditions = this.conditions.filter((x) => x !== have);
      else have.value -= 1;
    });
    return c;
  }
  const clumsyOf = (c) => c.actor.conditions.find((x) => x.slug === "clumsy")?.value ?? 0;
  async function rampaged({ applied = 2, have = 2 } = {}) {
    const sorvuth = combatant("sorvuth");
    const pc = withClumsy(combatant("pc", { conditions: ["grabbed"] }), have);
    const combat = makeCombat([sorvuth, pc]);
    await recordGrab(combat, sorvuth, pc, { limb: "tentacle" });
    await setGrabCarry(combat, "sorvuth", { mode: "stride", restoreElevation: 0, encumberedApplied: false, clumsyApplied: { slug: "clumsy", value: applied } });
    return { sorvuth, pc, combat };
  }

  it("clearGrab removes the Clumsy the module applied", async () => {
    const { pc, combat } = await rampaged();
    await clearGrab(combat, "sorvuth");
    expect(clumsyOf(pc)).toBe(0);
  });

  it("the Escape path (Grabbed removed) removes it", async () => {
    const { pc, combat } = await rampaged();
    pc.actor.conditions = pc.actor.conditions.filter((c) => c.slug !== "grabbed");
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", parent: pc.actor }, { combats: [combat] });
    expect(grabRecordOf(combat, "sorvuth")).toBeNull();
    expect(clumsyOf(pc)).toBe(0);
  });

  it("releaseGrab removes it", async () => {
    const { sorvuth, pc, combat } = await rampaged();
    await releaseGrab(combat, sorvuth);
    expect(clumsyOf(pc)).toBe(0);
  });

  it("clearGrabsInvolving the carrier removes it; for a gone captive actor it does not throw", async () => {
    const a = await rampaged();
    await clearGrabsInvolving(a.combat, "sorvuth");
    expect(clumsyOf(a.pc)).toBe(0);
    const b = await rampaged();
    b.pc.actor = null;
    await expect(clearGrabsInvolving(b.combat, "pc")).resolves.toEqual([]); // a defeated captive releases nobody
    await expect(clearGrabsInvolving((await rampaged()).combat, "sorvuth")).resolves.toHaveLength(1); // #1917: the released hold
  });

  it("only the Clumsy the module applied: a pre-existing Clumsy 1 plus the module's 2 ends at Clumsy 1", async () => {
    const { pc, combat } = await rampaged({ applied: 2, have: 3 });
    await clearGrab(combat, "sorvuth");
    expect(clumsyOf(pc)).toBe(1);
  });

  it("never removes more than the captive has (the GM already lowered it)", async () => {
    const { pc, combat } = await rampaged({ applied: 3, have: 1 });
    await clearGrab(combat, "sorvuth");
    expect(clumsyOf(pc)).toBe(0);
  });

  it("a captive with no Clumsy left is left alone", async () => {
    const { pc, combat } = await rampaged({ applied: 2, have: 0 });
    await clearGrab(combat, "sorvuth");
    expect(pc.actor.decreaseCondition).not.toHaveBeenCalledWith("clumsy", expect.anything());
  });

  it("a re-Grab of the same creature keeps the block and its clumsyApplied", async () => {
    const { sorvuth, pc, combat } = await rampaged();
    await recordGrab(combat, sorvuth, pc, { limb: "tentacle" });
    expect(grabRecordOf(combat, "sorvuth").carry.clumsyApplied).toEqual({ slug: "clumsy", value: 2 });
    expect(clumsyOf(pc)).toBe(2);
  });

  it("grabbing a different creature settles the old captive's Clumsy first", async () => {
    const { sorvuth, pc, combat } = await rampaged();
    const other = combatant("other");
    combat.combatants.push(other);
    await recordGrab(combat, sorvuth, other, { limb: "tentacle" });
    expect(clumsyOf(pc)).toBe(0);
    expect(grabRecordOf(combat, "sorvuth").carry).toBeUndefined();
  });

  it("a carry block with no clumsyApplied behaves as before", async () => {
    const { pc, combat } = await carried();
    pc.actor.conditions = [{ slug: "grabbed" }, { slug: "clumsy", value: 1 }];
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0 });
    await clearGrab(combat, "roc");
    expect(pc.actor.conditions.some((c) => c.slug === "clumsy")).toBe(true);
  });

  it("a throwing Clumsy removal is logged and does not block the other steps", async () => {
    const { sorvuth, pc, combat } = await rampaged();
    sorvuth.actor.conditions = [{ slug: "encumbered" }];
    await setGrabCarry(combat, "sorvuth", { encumberedApplied: true });
    pc.actor.decreaseCondition = vi.fn(async () => { throw new Error("nope"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await clearGrab(combat, "sorvuth");
    expect(sorvuth.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("Clumsy removal is per target with several captives (#1865)", () => {
  function clumsyCaptive(id, clumsy) {
    const c = combatant(id, { conditions: ["restrained"] });
    c.actor.conditions = [{ slug: "restrained" }, { slug: "clumsy", value: clumsy }];
    c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
    c.actor.decreaseCondition = vi.fn(async function (slug, opts = {}) {
      const have = this.conditions.find((x) => x.slug === slug);
      if (!have) return;
      if (opts.forceRemove || have.value == null || have.value <= 1) this.conditions = this.conditions.filter((x) => x !== have);
      else have.value -= 1;
    });
    return c;
  }
  const clumsyOf = (c) => c.actor.conditions.find((x) => x.slug === "clumsy")?.value ?? 0;
  async function two() {
    const sorvuth = combatant("sorvuth");
    const [a, b] = [clumsyCaptive("a", 2), clumsyCaptive("b", 3)];
    const combat = makeCombat([sorvuth, a, b]);
    await recordGrab(combat, sorvuth, a, { single: false });
    await recordGrab(combat, sorvuth, b, { single: false });
    await setGrabCarry(combat, "sorvuth", { mode: "stride", restoreElevation: 0, clumsyApplied: { slug: "clumsy", value: 2 } }, { targetId: "a" });
    await setGrabCarry(combat, "sorvuth", { mode: "stride", restoreElevation: 0, clumsyApplied: { slug: "clumsy", value: 3 } }, { targetId: "b" });
    return { sorvuth, a, b, combat };
  }

  it("releasing one captive removes only its Clumsy", async () => {
    const { sorvuth, a, b, combat } = await two();
    await releaseGrab(combat, sorvuth, { targetId: "a" });
    expect(clumsyOf(a)).toBe(0);
    expect(clumsyOf(b)).toBe(3);
  });

  it("the carrier's defeat removes every captive's Clumsy", async () => {
    const { a, b, combat } = await two();
    await clearGrabsInvolving(combat, "sorvuth");
    expect(clumsyOf(a)).toBe(0);
    expect(clumsyOf(b)).toBe(0);
  });
});
