import { describe, it, expect } from "vitest";
import { immunityKey, buildImmunityEffectSource } from "../scripts/immunity-effect.mjs";

const MODULE = "pf2e-dungeon-crawl";
const src = { id: "src1", uuid: "Actor.src1", name: "Shade" };
const item = { id: "it1", name: "Curse of Darkness", img: "icons/x.webp" };
const base = (window, extra = {}) =>
  buildImmunityEffectSource({ abilityName: item.name, sourceName: src.name, sourceActor: src, item, window, key: "src1:it1", ...extra });

describe("immunityKey (#1210)", () => {
  it("prefers id, then slug, then name", () => {
    expect(immunityKey(src, { id: "a", slug: "s", name: "n" })).toBe("src1:a");
    expect(immunityKey(src, { slug: "s", name: "n" })).toBe("src1:s");
    expect(immunityKey(src, { name: "n" })).toBe("src1:n");
  });
});

describe("buildImmunityEffectSource (#1210)", () => {
  it("names the effect and maps seconds windows", () => {
    const e = base({ kind: "seconds", seconds: 60 });
    expect(e.name).toBe("Immune: Curse of Darkness");
    expect(e.type).toBe("effect");
    expect(e.img).toBe("icons/x.webp");
    expect(e.system.duration).toMatchObject({ value: 1, unit: "minutes", expiry: "turn-start" });
    expect(base({ kind: "seconds", seconds: 86400 }).system.duration.unit).toBe("days");
    expect(base({ kind: "seconds", seconds: 18 }).system.duration).toMatchObject({ value: 3, unit: "rounds" });
  });
  it("maps the until-source-turn window", () => {
    const e = base({ kind: "untilSourceTurn" });
    expect(e.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(e.system.context.origin.actor).toBe("Actor.src1");
  });
  it("flags only the combat-scoped windows (rounds with a turn expiry) and keys every one (#2906)", () => {
    for (const [w, flagged] of [[{ kind: "untilSourceTurn" }, true], [{ kind: "seconds", seconds: 18 }, true], [{ kind: "seconds", seconds: 60 }, false], [{ kind: "seconds", seconds: 3600 }, false], [{ kind: "seconds", seconds: 86400 }, false]]) {
      const f = base(w).flags[MODULE];
      expect(f.agentSelfEffect).toBe(true);
      expect(f.endsWithCombat === true, JSON.stringify(w)).toBe(flagged);
      expect(f.immunityMirror.key).toBe("src1:it1");
    }
  });
  it("names source and ability and escapes HTML", () => {
    const e = base({ kind: "seconds", seconds: 60 }, { abilityName: "<b>Hex</b>", sourceName: "<i>Bad</i>" });
    expect(e.system.description.value).not.toContain("<b>");
    expect(e.system.description.value).toContain("&lt;b&gt;Hex&lt;/b&gt;");
    expect(e.system.description.value).toContain("&lt;i&gt;Bad&lt;/i&gt;");
    expect(base({ kind: "seconds", seconds: 60 }).system.description.value).toContain("Shade");
  });
  it("returns null for non-positive seconds", () => {
    expect(base({ kind: "seconds", seconds: 0 })).toBeNull();
    expect(base({ kind: "seconds", seconds: -5 })).toBeNull();
  });
});

import { vi } from "vitest";
import { mirrorImmunity, resolveImmunityContext, secondsWindow } from "../scripts/immunity-effect.mjs";

const mkActor = (id) => {
  const effects = [];
  return {
    id,
    uuid: `Actor.${id}`,
    name: id,
    effects,
    itemTypes: { effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, [s]) => {
      const doc = { ...s, update: vi.fn(async (d) => Object.assign(doc, d)) };
      effects.push(doc);
      return [doc];
    }),
  };
};

describe("mirrorImmunity (#1210)", () => {
  const w = { kind: "seconds", seconds: 60 };
  it("creates, then updates on the same key", async () => {
    const t = mkActor("t1");
    expect(await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: w })).toBe("created");
    expect(await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: { kind: "seconds", seconds: 120 } })).toBe("updated");
    expect(t.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(t.effects[0].update).toHaveBeenCalledTimes(1);
    expect(t.effects[0].update.mock.calls[0][0]["system.duration"].value).toBe(2);
  });
  it("a refresh re-derives the flag: a 3-round window refreshed to a day stops being combat-scoped, and back (#2906)", async () => {
    const t = mkActor("t1");
    await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: { kind: "seconds", seconds: 18 } });
    expect(t.effects[0].flags[MODULE].endsWithCombat).toBe(true);
    await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: { kind: "seconds", seconds: 86400 } });
    expect(t.effects[0].update.mock.calls.at(-1)[0][`flags.${MODULE}.endsWithCombat`]).toBe(false);
    await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: { kind: "untilSourceTurn" } });
    expect(t.effects[0].update.mock.calls.at(-1)[0][`flags.${MODULE}.endsWithCombat`]).toBe(true);
  });
  it("keeps separate effects for two sources", async () => {
    const t = mkActor("t1");
    await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: w });
    await mirrorImmunity({ targetActor: t, sourceActor: { id: "src2", uuid: "Actor.src2", name: "Other" }, item, window: w });
    expect(t.effects).toHaveLength(2);
  });
  it("skips a missing target actor, item, or non-positive window", async () => {
    expect(await mirrorImmunity({ targetActor: null, sourceActor: src, item, window: w })).toBe("skipped");
    expect(await mirrorImmunity({ targetActor: mkActor("t"), sourceActor: src, item: null, window: w })).toBe("skipped");
    expect(await mirrorImmunity({ targetActor: mkActor("t"), sourceActor: src, item, window: { kind: "seconds", seconds: 0 } })).toBe("skipped");
  });
  it("returns failed without throwing when creation rejects", async () => {
    const t = mkActor("t1");
    t.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await mirrorImmunity({ targetActor: t, sourceActor: src, item, window: w })).toBe("failed");
    spy.mockRestore();
  });
});

describe("secondsWindow / resolveImmunityContext (#1210)", () => {
  it("computes remaining seconds from worldTime", () => {
    expect(secondsWindow(160, () => 100)).toEqual({ kind: "seconds", seconds: 60 });
    expect(secondsWindow(100, () => 100).seconds).toBeLessThanOrEqual(0);
  });
  it("finds target and source combatants", () => {
    const targetActor = mkActor("t1");
    const sourceActor = { ...mkActor("src1"), items: { get: (id) => (id === "it1" ? item : undefined) } };
    const cs = [{ id: "c1", actor: targetActor }, { id: "c2", actor: sourceActor }];
    const combat = { combatants: { get: (id) => cs.find((c) => c.id === id), find: (f) => cs.find(f) } };
    const r = resolveImmunityContext(combat, "it1", "c1");
    expect(r.targetActor).toBe(targetActor);
    expect(r.sourceActor).toBe(sourceActor);
    expect(r.item).toBe(item);
    expect(resolveImmunityContext(combat, "nope", "c1")).toBeNull();
    expect(resolveImmunityContext(combat, "it1", "zzz")).toBeNull();
  });
});
