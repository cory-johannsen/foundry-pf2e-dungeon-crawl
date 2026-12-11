import { describe, it, expect } from "vitest";
import {
  immunitySourceKey,
  readActorImmunity,
  withImmunityEntry,
} from "../scripts/npc-ability-immunity-record.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const actorWith = (flag) => ({ getFlag: (m, k) => (m === MODULE_ID && k === "npcAbilityImmunity" ? flag : undefined) });

describe("immunitySourceKey (#1817)", () => {
  it("prefers the token UUID, then the actor UUID, else null", () => {
    expect(immunitySourceKey({ uuid: "Actor.a" }, { uuid: "Scene.s.Token.t" })).toBe("Scene.s.Token.t");
    expect(immunitySourceKey({ uuid: "Actor.a" }, null)).toBe("Actor.a");
    expect(immunitySourceKey({ uuid: "Actor.a" }, {})).toBe("Actor.a");
    expect(immunitySourceKey(null, undefined)).toBeNull();
    expect(immunitySourceKey({}, {})).toBeNull();
  });
});

describe("readActorImmunity (#1817)", () => {
  it("returns the stored expiry", () => {
    expect(readActorImmunity(actorWith({ k1: { gaze: 500 } }), "k1", "gaze")).toBe(500);
  });
  it("returns 0 for unknown key, unknown slug, missing actor", () => {
    const a = actorWith({ k1: { gaze: 500 } });
    expect(readActorImmunity(a, "k2", "gaze")).toBe(0);
    expect(readActorImmunity(a, "k1", "roar")).toBe(0);
    expect(readActorImmunity(null, "k1", "gaze")).toBe(0);
  });
  it("returns 0 for malformed flags", () => {
    for (const bad of ["str", [], null, undefined, 5, { k1: "x" }, { k1: { gaze: "soon" } }]) {
      expect(readActorImmunity(actorWith(bad), "k1", "gaze")).toBe(0);
    }
  });
  it("returns 0 when getFlag throws", () => {
    expect(readActorImmunity({ getFlag: () => { throw new Error("x"); } }, "k1", "gaze")).toBe(0);
  });
  it("keeps source keys independent", () => {
    const a = actorWith({ k1: { gaze: 500 }, k2: { gaze: 900 } });
    expect(readActorImmunity(a, "k1", "gaze")).toBe(500);
    expect(readActorImmunity(a, "k2", "gaze")).toBe(900);
  });
});

describe("withImmunityEntry (#1817)", () => {
  it("sets the entry and keeps unexpired others", () => {
    const out = withImmunityEntry({ k1: { roar: 800 } }, "k1", "gaze", 600, 100);
    expect(out).toEqual({ k1: { roar: 800, gaze: 600 } });
  });
  it("drops entries <= now and emptied source keys", () => {
    const out = withImmunityEntry({ k1: { roar: 100 }, k2: { x: 50 }, k3: { y: 101 } }, "k4", "gaze", 600, 100);
    expect(out).toEqual({ k3: { y: 101 }, k4: { gaze: 600 } });
  });
  it("does not mutate its input", () => {
    const rec = { k1: { roar: 50, gaze: 700 } };
    const snap = JSON.parse(JSON.stringify(rec));
    withImmunityEntry(rec, "k1", "gaze", 600, 100);
    expect(rec).toEqual(snap);
  });
  it("replaces an existing entry, even with a smaller expiry", () => {
    expect(withImmunityEntry({ k1: { gaze: 900 } }, "k1", "gaze", 300, 100)).toEqual({ k1: { gaze: 300 } });
  });
  it("treats a non-object record as empty", () => {
    for (const bad of [null, undefined, "s", [], 3]) {
      expect(withImmunityEntry(bad, "k1", "gaze", 300, 100)).toEqual({ k1: { gaze: 300 } });
    }
  });
});
