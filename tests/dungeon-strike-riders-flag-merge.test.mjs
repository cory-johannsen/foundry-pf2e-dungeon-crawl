// tests/dungeon-strike-riders-flag-merge.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  recordGrab,
  clearGrab,
  clearGrabsInvolving,
  grabRecordOf,
  setGrabCarry,
  handleGrabConditionRemoved,
} from "../scripts/dungeon-strike-riders.mjs";

// #1385 live failure: Foundry's setFlag MERGES plain objects, so writing the
// grab map back without a removed key leaves that key stored (and a record
// re-written without an optional field keeps the old field). The mock below
// applies the same merge, `-=key` deletion markers included, so these tests
// see what the live Combat document does.

function merge(stored, incoming) {
  const out = { ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) };
  for (const [k, v] of Object.entries(incoming)) {
    if (k.startsWith("-=")) {
      delete out[k.slice(2)];
    } else if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = merge(out[k], v);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = merge({}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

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
      flags[key] = value && typeof value === "object" && !Array.isArray(value) ? merge(flags[key], value) : value;
    }),
  };
}

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

describe("grab map writes survive Foundry's flag merge (#1385)", () => {
  it("clearGrab removes the only record, carry block included", async () => {
    const roc = combatant("roc");
    const pc = combatant("pc", { conditions: ["grabbed"] });
    const combat = makeCombat([roc, pc]);
    await recordGrab(combat, roc, pc, { limb: "talon" });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    await clearGrab(combat, "roc");
    expect(grabRecordOf(combat, "roc")).toBeNull();
    expect(combat.getFlag("pf2e-dungeon-crawl", "grabs")).toEqual({});
  });

  it("clearGrab removes one grabber and leaves the other record", async () => {
    const [a, b, x, y] = [combatant("a"), combatant("b"), combatant("x", { conditions: ["grabbed"] }), combatant("y", { conditions: ["grabbed"] })];
    const combat = makeCombat([a, b, x, y]);
    await recordGrab(combat, a, x, { limb: "jaws" });
    await recordGrab(combat, b, y, { limb: "claw" });
    await clearGrab(combat, "a");
    expect(grabRecordOf(combat, "a")).toBeNull();
    expect(grabRecordOf(combat, "b")).toMatchObject({ targetId: "y", limb: "claw" });
  });

  it("clearGrabsInvolving removes the record when the target is defeated", async () => {
    const roc = combatant("roc");
    const pc = combatant("pc", { conditions: ["grabbed"] });
    const combat = makeCombat([roc, pc]);
    await recordGrab(combat, roc, pc, { limb: "talon" });
    await clearGrabsInvolving(combat, "pc");
    expect(grabRecordOf(combat, "roc")).toBeNull();
  });

  it("the Grabbed condition being deleted clears the record and its carry block", async () => {
    const roc = combatant("roc");
    const pc = combatant("pc", { conditions: ["grabbed"] });
    const combat = makeCombat([roc, pc]);
    await recordGrab(combat, roc, pc, { limb: "talon" });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    pc.actor.conditions = [];
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", parent: pc.actor }, { combats: [combat] });
    expect(grabRecordOf(combat, "roc")).toBeNull();
  });

  it("a later grab by the same grabber does not inherit the old carry block", async () => {
    const roc = combatant("roc");
    const [one, two] = [combatant("one", { conditions: ["grabbed"] }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, one, two]);
    await recordGrab(combat, roc, one, { limb: "talon" });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    await clearGrab(combat, "roc");
    await recordGrab(combat, roc, two, { limb: "talon" });
    expect(grabRecordOf(combat, "roc").carry).toBeUndefined();
    expect(grabRecordOf(combat, "roc").targetId).toBe("two");
  });

  it("re-grabbing a different creature replaces the record without the old carry block or expiry", async () => {
    const roc = combatant("roc");
    const [one, two] = [combatant("one", { conditions: ["grabbed"] }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, one, two]);
    await recordGrab(combat, roc, one, { limb: "talon", expiresOnGrabberTurn: true, escapeDc: 20 });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    await recordGrab(combat, roc, two, { limb: "talon" });
    const record = grabRecordOf(combat, "roc");
    expect(record.targetId).toBe("two");
    expect(record.carry).toBeUndefined();
    expect(record.expiresOnGrabberTurn).toBeUndefined();
    expect(record.escapeDc).toBeUndefined();
  });
});
