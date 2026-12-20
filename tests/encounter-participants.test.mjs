import { describe, it, expect } from "vitest";
import {
  participantsHtml,
  readParticipants,
  normalizeParticipants,
  subsetMembers,
  filterPartyTokens,
} from "../scripts/encounter-participants.mjs";

// Live shape (read-only query on #3078): game.actors.party.members is a plain Array of Actors,
// 16-char string ids, type "character". A plain-object shape is used beside it.
const LIVE = [
  { id: "JXoEHUzeuuvD5m75", name: "Cleric", type: "character" },
  { id: "fUaNXbus5YNqdHAD", name: "Fighter", type: "character" },
  { id: "pIf0edwhMXJ9uPXw", name: "Gunslinger", type: "character" },
  { id: "zaUAHAh9M0LJcHuX", name: "Kineticist", type: "character" },
];
const PLAIN = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
const ids = (xs) => xs.map((m) => m.id);

/** A DOM-like root parsed from the checklist HTML: the inputs it contains, with their checked state. */
function rootFromHtml(html, overrides = {}) {
  const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map((m) => {
    const tag = m[0];
    const name = tag.match(/name="([^"]*)"/)?.[1];
    const checked = overrides[name] ?? /\schecked(\s|\/|>)/.test(tag);
    return { name, value: tag.match(/value="([^"]*)"/)?.[1], checked };
  });
  return {
    querySelectorAll: (sel) => {
      const m = sel.match(/^input\[name\^="participant-"\](:checked)?$/);
      if (!m) throw new Error(`unexpected selector ${sel}`);
      return inputs.filter((i) => i.name?.startsWith("participant-") && (!m[1] || i.checked)).map((i) => ({ ...i, name: i.name, dataset: { actor: i.value } }));
    },
  };
}

describe("participantsHtml", () => {
  it("renders a pf2edc-participants fieldset with one participant-<id> checkbox per member, all checked", () => {
    const html = participantsHtml({ members: LIVE });
    expect(html).toContain("pf2edc-participants");
    for (const m of LIVE) expect(html).toMatch(new RegExp(`name="participant-${m.id}"[^>]*checked`));
    expect(html).toContain("Gunslinger");
  });
  it("leaves unchecked a member a selected array omits", () => {
    const html = participantsHtml({ members: PLAIN, selected: ["a", "c"] });
    expect(html).toMatch(/name="participant-a"[^>]*checked/);
    expect(html).not.toMatch(/name="participant-b"[^>]*checked/);
    expect(html).toMatch(/name="participant-c"[^>]*checked/);
  });
  it("uses the pre-localized labels for the legend and hint", () => {
    const html = participantsHtml({ members: PLAIN, labels: { title: "Taking part", hint: "Pick who fights" } });
    expect(html).toContain("Taking part");
    expect(html).toContain("Pick who fights");
  });
  it("escapes names", () => {
    expect(participantsHtml({ members: [{ id: "x", name: '<b>"Z"' }] })).not.toContain("<b>");
  });
  it("renders nothing for no members", () => {
    expect(participantsHtml({ members: [] })).toBe("");
  });
});

describe("readParticipants", () => {
  it("round-trips the rendered checklist: checked ids in member order", () => {
    const html = participantsHtml({ members: LIVE });
    expect(readParticipants(rootFromHtml(html), LIVE)).toEqual(ids(LIVE));
  });
  it("omits a member the GM unticked", () => {
    const html = participantsHtml({ members: LIVE });
    const root = rootFromHtml(html, { "participant-fUaNXbus5YNqdHAD": false });
    expect(readParticipants(root, LIVE)).toEqual(["JXoEHUzeuuvD5m75", "pIf0edwhMXJ9uPXw", "zaUAHAh9M0LJcHuX"]);
  });
  it("returns [] when everything is unticked", () => {
    const html = participantsHtml({ members: PLAIN });
    const root = rootFromHtml(html, { "participant-a": false, "participant-b": false, "participant-c": false });
    expect(readParticipants(root, PLAIN)).toEqual([]);
  });
});

describe("normalizeParticipants", () => {
  it("is null for undefined, null and non-arrays (the whole party)", () => {
    for (const raw of [undefined, null, "a", 3, { a: 1 }, new Set(["a"])]) expect(normalizeParticipants(raw, PLAIN)).toBeNull();
  });
  it("is null when every member is included, in any order, with duplicates and unknown ids", () => {
    expect(normalizeParticipants(["a", "b", "c"], PLAIN)).toBeNull();
    expect(normalizeParticipants(["c", "a", "b", "a", "ghost"], PLAIN)).toBeNull();
  });
  it("returns the subset in member order, deduplicated, dropping unknown ids", () => {
    expect(normalizeParticipants(["c", "a", "a", "ghost"], PLAIN)).toEqual(["a", "c"]);
  });
  it("returns [] for an empty or all-unknown selection so the caller can refuse it", () => {
    expect(normalizeParticipants([], PLAIN)).toEqual([]);
    expect(normalizeParticipants(["ghost"], PLAIN)).toEqual([]);
  });
  it("works on the live-shaped member list", () => {
    expect(normalizeParticipants(["fUaNXbus5YNqdHAD"], LIVE)).toEqual(["fUaNXbus5YNqdHAD"]);
  });
  it("is null (whole party) when there are no members to choose from", () => {
    expect(normalizeParticipants(["a"], [])).toBeNull();
  });
});

describe("subsetMembers", () => {
  it("returns every member when participants is null/undefined", () => {
    expect(subsetMembers(PLAIN, null)).toEqual(PLAIN);
    expect(subsetMembers(PLAIN, undefined)).toEqual(PLAIN);
  });
  it("returns only the listed members, in member order", () => {
    expect(ids(subsetMembers(LIVE, ["zaUAHAh9M0LJcHuX", "JXoEHUzeuuvD5m75"]))).toEqual(["JXoEHUzeuuvD5m75", "zaUAHAh9M0LJcHuX"]);
  });
  it("returns [] for an empty list", () => {
    expect(subsetMembers(PLAIN, [])).toEqual([]);
  });
});

describe("filterPartyTokens", () => {
  const tok = (id, actorId) => ({ id, actor: actorId ? { id: actorId } : null });
  const party = new Set(["a", "b", "c"]);
  const tokens = [tok("t-a", "a"), tok("t-b", "b"), tok("t-c", "c"), tok("t-orc", "orc"), tok("t-none", null)];
  it("is the identity when participants is null", () => {
    expect(filterPartyTokens(tokens, party, null)).toBe(tokens);
  });
  it("drops only party tokens that are not participants; monster and actor-less tokens stay", () => {
    expect(filterPartyTokens(tokens, party, ["a", "c"]).map((t) => t.id)).toEqual(["t-a", "t-c", "t-orc", "t-none"]);
  });
  it("works on a Collection-like with filter, returning an array", () => {
    const collection = { filter: (fn) => tokens.filter(fn) };
    expect(filterPartyTokens(collection, party, ["b"]).map((t) => t.id)).toEqual(["t-b", "t-orc", "t-none"]);
  });
  it("drops every party token for an empty list", () => {
    expect(filterPartyTokens(tokens, party, []).map((t) => t.id)).toEqual(["t-orc", "t-none"]);
  });
});
