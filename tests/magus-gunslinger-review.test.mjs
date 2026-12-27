import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { FEAT_ALLOWLIST } from "../scripts/feat-action-allowlist.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { GUNSLINGER_FEATS } from "../scripts/firearm-state.mjs";
import { MAGUS_FEATS } from "../scripts/spellstrike.mjs";

// #3148: the empty magusGunslinger allowlist is recorded as correct. Every audited feat has one review row (outcome, route, reason),
// and a feat that later classifies "parses" must be on the allowlist while nothing else is.
const read = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const AUDIT = read("magus-gunslinger-feat-audit.json");
const REVIEW = read("magus-gunslinger-review.json");
const ROUTES = ["reaction-or-initiative", "strike-sequence", "reload-composition", "strike-rider", "tracked-state", "magus-recharge-or-special", "choice-effect", "handled-elsewhere"];
// The spec's group sizes (9+13+7+4+8+7+1; #3163 moved five of the 13 strike-sequence feats to handled; #3164 moved three of the seven reload-composition feats; #3165 moved four of the five Spellstrike-recharge feats) and Spellstrike, which the audit calls unsupported by shape but scripts/spellstrike.mjs handles.
const GROUP_SIZES = { "reaction-or-initiative": 9, "strike-sequence": 8, "reload-composition": 4, "strike-rider": 4, "tracked-state": 8, "magus-recharge-or-special": 3, "choice-effect": 1, "handled-elsewhere": 1 };

/** Problem lines for a review against an audit (pure, so a synthetic audit can prove the ratchet). */
export function reviewProblems(audit, review, allowlist) {
  const out = [];
  const rows = new Map();
  for (const r of review.entries) {
    if (rows.has(r.slug)) out.push(`duplicate review row ${r.slug}`);
    rows.set(r.slug, r);
  }
  const slugs = new Set(audit.entries.map((e) => e.slug));
  for (const e of audit.entries) {
    const row = rows.get(e.slug);
    if (!row) { out.push(`${e.slug}: no review row`); continue; }
    if (e.outcome === "override") {
      if (row.outcome !== "handled" || row.shape !== e.shape) out.push(`${e.slug}: an override must be "handled" with the audit's shape`);
    } else {
      if (row.outcome !== "not offered") out.push(`${e.slug}: must be "not offered"`);
      if (!ROUTES.includes(row.route)) out.push(`${e.slug}: route ${row.route} is outside the closed list`);
      if (typeof row.reason !== "string" || row.reason.trim().length <= 10) out.push(`${e.slug}: needs a one-line reason`);
    }
  }
  for (const slug of rows.keys()) if (!slugs.has(slug)) out.push(`${slug}: orphaned review row`);
  const parses = audit.entries.filter((e) => e.outcome === "parses").map((e) => e.slug).sort();
  if (JSON.stringify([...allowlist].sort()) !== JSON.stringify(parses)) out.push(`allowlist [${[...allowlist].join(",")}] must equal the audit's parses slugs [${parses.join(",")}]`);
  return out;
}

describe("Magus and Gunslinger review record (#3148)", () => {
  it("the shipped record has no problem lines", () => {
    expect(reviewProblems(AUDIT, REVIEW, FEAT_ALLOWLIST.magusGunslinger)).toEqual([]);
  });
  it("covers all 88 audited feats, 50 handled and 38 not offered, none parsing", () => {
    expect(REVIEW.entries).toHaveLength(88);
    expect(REVIEW.entries.filter((r) => r.outcome === "handled")).toHaveLength(50);
    expect(REVIEW.entries.filter((r) => r.outcome === "not offered")).toHaveLength(38);
    expect(AUDIT.entries.filter((e) => e.outcome === "parses")).toHaveLength(0);
    expect([...FEAT_ALLOWLIST.magusGunslinger]).toEqual([]);
  });
  it("the not-offered route groups match the spec's counts", () => {
    const sizes = {};
    for (const r of REVIEW.entries.filter((x) => x.outcome === "not offered")) sizes[r.route] = (sizes[r.route] ?? 0) + 1;
    expect(sizes).toEqual(GROUP_SIZES);
  });
  it("a newly audited feat with no review row fails, naming it", () => {
    const audit = { entries: [...AUDIT.entries, { slug: "new-feat", name: "New Feat", outcome: "unsupported" }] };
    expect(reviewProblems(audit, REVIEW, FEAT_ALLOWLIST.magusGunslinger)).toContain("new-feat: no review row");
  });
  it("an empty route or reason, a route outside the list, and an orphan each fail", () => {
    const bad = (patch) => ({ entries: REVIEW.entries.map((r, i) => (i === REVIEW.entries.findIndex((x) => x.outcome === "not offered") ? { ...r, ...patch } : r)) });
    expect(reviewProblems(AUDIT, bad({ route: "" }), new Set())).toHaveLength(1);
    expect(reviewProblems(AUDIT, bad({ route: "elsewhere" }), new Set())).toHaveLength(1);
    expect(reviewProblems(AUDIT, bad({ reason: "short" }), new Set())).toHaveLength(1);
    expect(reviewProblems(AUDIT, { entries: [...REVIEW.entries, { slug: "ghost", outcome: "not offered", route: "strike-rider", reason: "no such audited feat" }] }, new Set())).toContain("ghost: orphaned review row");
  });
  it("a non-empty allowlist without a matching parses row fails", () => {
    expect(reviewProblems(AUDIT, REVIEW, new Set(["spellstrike"]))[0]).toContain("must equal the audit's parses slugs");
  });
  it("an override whose shape drifts from the audit fails", () => {
    const i = REVIEW.entries.findIndex((r) => r.outcome === "handled");
    const drift = { entries: REVIEW.entries.map((r, k) => (k === i ? { ...r, shape: "other" } : r)) };
    expect(reviewProblems(AUDIT, drift, new Set())).toHaveLength(1);
  });
});

// #3163: the 13 Strike-sequence feats: five modelled as sequence overrides, eight recorded as never offered, each with a reason.
const MODELLED_SEQUENCE = ["break-them-down", "finish-the-job", "stab-and-blast", "triggerbrand-salvo", "two-weapon-fusillade"];
const NEVER_OFFERED_SEQUENCE = ["bullet-split", "dance-of-thunder", "drifters-juke", "drifters-wake", "rebounding-assault", "touch-and-go", "triggerbrand-blitz", "wind-them-up"];
describe("the 13 Strike-sequence feats (#3163)", () => {
  const row = (slug) => REVIEW.entries.find((r) => r.slug === slug);
  it("each of the 13 has an outcome and a reason", () => {
    for (const slug of [...MODELLED_SEQUENCE, ...NEVER_OFFERED_SEQUENCE]) {
      expect(row(slug), slug).toBeTruthy();
      expect(["handled", "not offered"]).toContain(row(slug).outcome);
      expect(row(slug).reason.trim().length, slug).toBeGreaterThan(20);
    }
  });
  it("the five modelled feats are handled as sequence overrides, and shipped", () => {
    for (const slug of MODELLED_SEQUENCE) {
      expect(row(slug)).toMatchObject({ outcome: "handled", shape: "sequence" });
      expect(FEAT_ACTION_OVERRIDES.get(slug)?.shape, slug).toBe("sequence");
    }
  });
  it("the eight never-offered feats stay on the strike-sequence route and have no override", () => {
    for (const slug of NEVER_OFFERED_SEQUENCE) {
      expect(row(slug)).toMatchObject({ outcome: "not offered", route: "strike-sequence" });
      expect(FEAT_ACTION_OVERRIDES.has(slug), slug).toBe(false);
    }
  });
});

// #3164: the seven reload-composition feats: three modelled as gunslinger kinds, four recorded as never offered, each with a reason.
const MODELLED_RELOAD = { "clear-a-path": "clearAPath", "raconteurs-reload": "raconteursReload", "spinning-crush": "spinningCrush" };
const NEVER_OFFERED_RELOAD = ["covered-reload", "thoughtful-reload", "quick-draw", "black-powder-boost"];
describe("the seven reload-composition feats (#3164)", () => {
  const row = (slug) => REVIEW.entries.find((r) => r.slug === slug);
  it("each of the seven has an outcome and a reason", () => {
    for (const slug of [...Object.keys(MODELLED_RELOAD), ...NEVER_OFFERED_RELOAD]) {
      expect(row(slug), slug).toBeTruthy();
      expect(["handled", "not offered"]).toContain(row(slug).outcome);
      expect(row(slug).reason.trim().length, slug).toBeGreaterThan(20);
    }
  });
  it("the three modelled feats are handled as gunslinger kinds, and the kind is shipped", () => {
    for (const [slug, kind] of Object.entries(MODELLED_RELOAD)) {
      expect(row(slug)).toMatchObject({ outcome: "handled", shape: `gunslinger:${kind}` });
      expect(GUNSLINGER_FEATS.get(slug)?.kind, slug).toBe(kind);
    }
  });
  it("the four never-offered feats stay on the reload-composition route and have no gunslinger entry", () => {
    for (const slug of NEVER_OFFERED_RELOAD) {
      expect(row(slug)).toMatchObject({ outcome: "not offered", route: "reload-composition" });
      expect(GUNSLINGER_FEATS.has(slug), slug).toBe(false);
    }
  });
});

// #3165: the five Spellstrike-recharge feats: four modelled as Magus kinds, Whirlpool's Pull recorded as never offered with a reason.
const MODELLED_RECHARGE = { "running-recharge": "runningRecharge", "recharging-flurry": "rechargingFlurry", "spell-crash": "spellCrash", "unsheathing-the-sword-light": "swordLight" };
describe("the five Spellstrike-recharge feats (#3165)", () => {
  const row = (slug) => REVIEW.entries.find((r) => r.slug === slug);
  it("each of the five has an outcome and a reason", () => {
    for (const slug of [...Object.keys(MODELLED_RECHARGE), "whirlpools-pull"]) {
      expect(row(slug), slug).toBeTruthy();
      expect(["handled", "not offered"]).toContain(row(slug).outcome);
      expect(row(slug).reason.trim().length, slug).toBeGreaterThan(20);
    }
  });
  it("the four modelled feats are handled as Magus kinds, and the kind is shipped", () => {
    for (const [slug, kind] of Object.entries(MODELLED_RECHARGE)) {
      expect(row(slug)).toMatchObject({ outcome: "handled", shape: `spellstrike:${kind}` });
      expect(MAGUS_FEATS.get(slug)?.kind, slug).toBe(kind);
    }
  });
  it("Whirlpool's Pull stays never offered, on the magus-recharge-or-special route, with no Magus entry", () => {
    expect(row("whirlpools-pull")).toMatchObject({ outcome: "not offered", route: "magus-recharge-or-special" });
    expect(MAGUS_FEATS.has("whirlpools-pull")).toBe(false);
  });
});
