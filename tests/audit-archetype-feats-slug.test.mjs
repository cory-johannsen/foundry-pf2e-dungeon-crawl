// #2700: the audit slug fallback follows pf2e's sluggify; the regeneration seam builds one group's fixture.
import { describe, it, expect } from "vitest";
import { stableRow, normalizeDescriptionLinks, auditSlug, toEntry, buildGroupFixture, runAudit, inPopulation } from "../tools/audit-archetype-feats.mjs";

describe("auditSlug", () => {
  it.each([
    ["Magus's Analysis", "maguss-analysis"],
    ["Sniper's Aim", "snipers-aim"],
    ["Drifter's Juke", "drifters-juke"],
    ["Drifter's Wake", "drifters-wake"],
    ["Pistolero's Challenge", "pistoleros-challenge"],
    ["Raconteur's Reload", "raconteurs-reload"],
    ["Whirlpool's Pull", "whirlpools-pull"],
    ["Hunter\u2019s Aim", "hunters-aim"],
    ["Foo, Bar!", "foo-bar"],
    ["--Leading & Trailing--", "leading-trailing"],
    ["already-a-slug", "already-a-slug"],
  ])("%s -> %s", (name, slug) => {
    expect(auditSlug(name)).toBe(slug);
  });
});

describe("toEntry", () => {
  const base = { name: "Sniper's Aim", type: "feat", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["gunslinger"] } } };
  it("keeps system.slug when present (live compiled-pack shape)", () => {
    expect(toEntry({ ...base, system: { ...base.system, slug: "snipers-aim" } }, "pf2e.feats-srd").slug).toBe("snipers-aim");
    expect(toEntry({ ...base, system: { ...base.system, slug: "custom-slug" } }, "pf2e.feats-srd").slug).toBe("custom-slug");
  });
  it("derives the slug when absent (checkout JSON shape)", () => {
    const e = toEntry(base, "pf2e.feats-srd");
    expect(e.slug).toBe("snipers-aim");
    expect(e).toMatchObject({ pack: "pf2e.feats-srd", actionType: "action", actions: 1, traits: ["gunslinger"], frequency: null, selfEffect: null, description: "" });
  });
});

describe("buildGroupFixture", () => {
  const mk = (name, traits) => toEntry({ name, type: "feat", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: traits }, description: { value: "<p>Plain.</p>" } } }, "pf2e.feats-srd");
  const entries = [mk("Zeta Kinetic", ["kineticist"]), mk("Alpha Kinetic", ["kineticist"]), mk("Not Kinetic", ["fighter"])];

  it("is the tool's per-group body: source text, group key, counts and sorted rows", () => {
    const out = buildGroupFixture(entries, "kineticist");
    expect(Object.keys(out)).toEqual(["source", "group", "counts", "entries"]);
    expect(out.source).toBe(`pf2e system compendia (feats, actions): action/free-action feats in the "kineticist" group with no selfEffect, classified by tools/audit-archetype-feats.mjs against #947's shapes (#999)`);
    expect(out.group).toBe("kineticist");
    expect(out.entries.map((e) => e.slug)).toEqual(["alpha-kinetic", "zeta-kinetic"]);
    const pop = entries.filter((e) => inPopulation(e, "kineticist"));
    const rows = runAudit(pop, "kineticist");
    const counts = {};
    for (const r of rows) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    expect(out.counts).toEqual(counts);
    expect(Object.values(out.counts).reduce((a, b) => a + b, 0)).toBe(2);
    expect(out.entries[0]).toMatchObject({ name: "Alpha Kinetic", slug: "alpha-kinetic", pack: "pf2e.feats-srd", description: "<p>Plain.</p>" });
  });
  it("archetype-mythic has its own source and no group key", () => {
    const out = buildGroupFixture([mk("Mythic One", ["mythic"])], "archetype-mythic");
    expect(Object.keys(out)).toEqual(["source", "counts", "entries"]);
    expect(out.source).toContain("with an archetype or mythic trait");
    expect(out.entries.map((e) => e.slug)).toEqual(["mythic-one"]);
  });
});

describe("normalizeDescriptionLinks (#2700): checkout and live compiled shapes audit identically)", () => {
  const checkout = "<p>As with @UUID[Compendium.pf2e.actionspf2e.Item.Treat Wounds], then @UUID[Compendium.pf2e.action-macros.Macro.Steel Your Resolve]</p>";
  const live = "<p>As with @UUID[Compendium.pf2e.actionspf2e.Item.1kGNdIIhuglAjIp9]{Treat Wounds}, then @UUID[Compendium.pf2e.action-macros.Macro.oxowCzHbxSGOWRke]{Steel Your Resolve}</p>";
  it("maps both shapes to the same string", () => {
    expect(normalizeDescriptionLinks(checkout)).toBe(normalizeDescriptionLinks(live));
    expect(normalizeDescriptionLinks(live)).toBe("<p>As with @UUID[Compendium.pf2e.actionspf2e.Item]{Treat Wounds}, then @UUID[Compendium.pf2e.action-macros.Macro]{Steel Your Resolve}</p>");
  });
  it("is idempotent and leaves other markup and non-compendium links alone", () => {
    const once = normalizeDescriptionLinks(live);
    expect(normalizeDescriptionLinks(once)).toBe(once);
    const other = "[[/act demoralize]] @Check[thievery|defense:reflex] @UUID[Actor.abc]{x} @UUID[Scene.a.b.c.d]{y} @Damage[1d6[fire]]";
    expect(normalizeDescriptionLinks(other)).toBe(other);
  });
  it("toEntry normalises the description; missing is empty", () => {
    expect(toEntry({ name: "X", type: "feat", system: { description: { value: live } } }, "p").description).toBe(normalizeDescriptionLinks(live));
    expect(toEntry({ name: "X", type: "feat", system: {} }, "p").description).toBe("");
  });
});

describe("stableRow (#2700)", () => {
  it("puts the leading keys first and the rest alphabetically, whatever the insertion order", () => {
    const a = stableRow({ spendsMythicPoints: true, shape: "s", reason: "r", outcome: "o", description: "d", name: "n", mythicCost: 2, slug: "x" });
    const b = stableRow({ name: "n", slug: "x", description: "d", outcome: "o", shape: "s", reason: "r", mythicCost: 2, spendsMythicPoints: true });
    expect(Object.keys(a)).toEqual(["name", "slug", "description", "outcome", "reason", "mythicCost", "shape", "spendsMythicPoints"]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it("buildGroupFixture rows come out in stable order", () => {
    const e = toEntry({ name: "Alpha Kinetic", type: "feat", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["kineticist"] } } }, "p");
    const keys = Object.keys(buildGroupFixture([e], "kineticist").entries[0]);
    expect(keys.slice(0, 12)).toEqual(["name", "slug", "pack", "type", "actionType", "actions", "traits", "frequency", "selfEffect", "description", "outcome", "reason"]);
  });
});
