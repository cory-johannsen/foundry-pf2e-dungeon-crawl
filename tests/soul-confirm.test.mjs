import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  buildSoulStakesText,
  soulConfirmCardHtml,
  soulConfirmRecord,
  soulConfirmActionFor,
  bindSoulConfirmCard,
  soulConfirmResolvedContent,
} from "../scripts/soul-confirm.mjs";
import { reactionConfirmActionFor } from "../scripts/npc-reactions.mjs";

const MODULE = "pf2e-dungeon-crawl";
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
// The real localisation, formatted the way game.i18n.format does ({name} placeholders).
const t = (key, data = {}) => String(lang[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => data[k] ?? "");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Real descriptors: Drain Soul Will DC 25 / Doomed 1-3 / 8th rank; Trap Soul Fortitude DC 38 / Drained 2.
const drain = { family: "dyingDrain", dc: 25, doomedByDegree: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 }, restrictRank: 8 };
const trap = { family: "dyingTrap", dc: 38, drained: 2 };

describe("buildSoulStakesText (#1188)", () => {
  it("states Drain Soul's DC, Doomed range, current values and the unrestorable death", () => {
    expect(buildSoulStakesText({ ...drain, target: "Valeros", dying: 2, doomed: 1 })).toBe(
      "raises Valeros's Doomed by 1-3 on a failed Will DC 25 save (currently dying 2, Doomed 1); a death from it can't be undone short of an 8th-rank spell or ritual",
    );
  });
  it("reads the DC and rank from the descriptor, never hard-coded", () => {
    const text = buildSoulStakesText({ ...drain, dc: 31, restrictRank: 9, target: "A", dying: 1, doomed: 0 });
    expect(text).toContain("Will DC 31");
    expect(text).toContain("9th-rank");
    expect(text).not.toContain("DC 25");
  });
  it("states Trap Soul's Fortitude DC, the dust and the Drained value", () => {
    expect(buildSoulStakesText({ ...trap, target: "Amiri", dying: 1, doomed: 0 })).toBe(
      "on a failed Fortitude DC 38 save Amiri's soul is trapped and the body turns to dust; on a success Amiri is Drained 2",
    );
    expect(buildSoulStakesText({ ...trap, dc: 40, drained: 3, target: "Amiri" })).toBe(
      "on a failed Fortitude DC 40 save Amiri's soul is trapped and the body turns to dust; on a success Amiri is Drained 3",
    );
  });
});

describe("soulConfirmCardHtml (#1188)", () => {
  const args = { confirmId: "k1", actorName: "Soul Eater", targetName: "Valeros", abilityName: "Drain Soul", stakes: "raises Doomed", esc, t };
  it("has the three buttons keyed by data-pf2edc-soul", () => {
    const html = soulConfirmCardHtml(args);
    expect(html).toContain('<div class="pf2edc-soul-confirm">');
    for (const v of ["allow", "decline", "always"]) expect(html).toContain(`data-pf2edc-soul="${v}"`);
    expect(html).not.toContain("data-pf2edc-reaction");
    expect(html).toContain("Soul Eater");
    expect(html).toContain("Drain Soul");
    expect(html).toContain("Valeros");
    expect(html).toContain("raises Doomed");
  });
  it("escapes hostile names and stakes", () => {
    const html = soulConfirmCardHtml({ ...args, actorName: "<img src=x onerror=1>", targetName: '"><script>', abilityName: "<b>", stakes: "<i>x</i>" });
    expect(html).not.toMatch(/<img|<script|<b>|<i>/);
    expect(html).toContain("&lt;img");
  });
});

describe("soulConfirmRecord (#1188)", () => {
  it("is the pending kind:soulAbility record with expiresAt from the timeout", () => {
    expect(soulConfirmRecord({ abilitySlug: "drain-soul", actorId: "a", targetId: "p", candidateId: "npcSelf:i:p", round: 3, turn: 1, timeoutS: 120, now: 1_000 })).toEqual({
      kind: "soulAbility", abilitySlug: "drain-soul", actorId: "a", targetId: "p", candidateId: "npcSelf:i:p",
      round: 3, turn: 1, status: "pending", postedAt: 1_000, expiresAt: 121_000,
    });
  });
  it("carries the decision context the resume needs", () => {
    const r = soulConfirmRecord({ abilitySlug: "x", actorId: "a", targetId: "p", candidateId: "c", round: 1, turn: 0, timeoutS: 15, now: 0, rationale: "why", meta: { m: 1 } });
    expect(r).toMatchObject({ rationale: "why", meta: { m: 1 }, expiresAt: 15_000 });
  });
});

describe("soulConfirmActionFor (#1188)", () => {
  const msg = (extra = {}) => ({ flags: { [MODULE]: { soulConfirm: { combatId: "c1", confirmId: "k1", ...extra } } } });
  it("is enabled only for the GM and while unresolved", () => {
    expect(soulConfirmActionFor(msg(), { isGM: true })).toEqual({ combatId: "c1", confirmId: "k1", enabled: true });
    expect(soulConfirmActionFor(msg(), { isGM: false })).toEqual({ combatId: "c1", confirmId: "k1", enabled: false });
    expect(soulConfirmActionFor(msg({ resolved: true }), { isGM: true }).enabled).toBe(false);
  });
  it("is null for a message that is not a soul card", () => {
    expect(soulConfirmActionFor({ flags: {} }, { isGM: true })).toBeNull();
    expect(soulConfirmActionFor(null, { isGM: true })).toBeNull();
    expect(soulConfirmActionFor({ flags: { [MODULE]: { soulConfirm: { combatId: "c1" } } } }, { isGM: true })).toBeNull();
  });
  it("ignores #931's reaction cards, and #931's binding ignores soul cards", () => {
    const reaction = { flags: { [MODULE]: { reactionConfirm: { combatId: "c1", confirmId: "k1" } } } };
    expect(soulConfirmActionFor(reaction, { isGM: true })).toBeNull();
    expect(reactionConfirmActionFor(msg(), { isGM: true })).toBeNull();
    // regression: #931's own action is unchanged
    expect(reactionConfirmActionFor(reaction, { isGM: true })).toEqual({ combatId: "c1", confirmId: "k1", enabled: true });
  });
});

describe("bindSoulConfirmCard (#1188)", () => {
  function fakeHtml() {
    const mk = (v) => { const listeners = {}; return { dataset: { pf2edcSoul: v }, disabled: false, addEventListener: (e, f) => { listeners[e] = f; }, click: () => listeners.click({ preventDefault() {} }) }; };
    const buttons = [mk("allow"), mk("decline"), mk("always")];
    return { buttons, html: { querySelectorAll: (sel) => (sel === "button[data-pf2edc-soul]" ? buttons : []) } };
  }
  const message = { flags: { [MODULE]: { soulConfirm: { combatId: "c1", confirmId: "k1" } } } };
  it("answers with the clicked value and disables the buttons", async () => {
    const { buttons, html } = fakeHtml();
    const answer = vi.fn(async () => "allowed");
    bindSoulConfirmCard(message, html, { isGM: true, answer });
    await buttons[2].click();
    expect(answer).toHaveBeenCalledWith("c1", "k1", "always", { cardMessage: message });
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });
  it("leaves the buttons disabled and unanswered for a non-GM", async () => {
    const { buttons, html } = fakeHtml();
    const answer = vi.fn();
    bindSoulConfirmCard(message, html, { isGM: false, answer });
    expect(buttons.every((b) => b.disabled)).toBe(true);
    await buttons[0].click();
    expect(answer).not.toHaveBeenCalled();
  });
  it("re-enables the buttons when answering throws", async () => {
    const { buttons, html } = fakeHtml();
    bindSoulConfirmCard(message, html, { isGM: true, answer: async () => { throw new Error("x"); }, log: { error: () => {} } });
    await buttons[1].click();
    expect(buttons.every((b) => !b.disabled)).toBe(true);
  });
  it("does nothing for a card that is not a soul card", () => {
    const { buttons, html } = fakeHtml();
    bindSoulConfirmCard({ flags: {} }, html, { isGM: true, answer: vi.fn() });
    expect(buttons.every((b) => b.disabled === false)).toBe(true);
  });
});

describe("soulConfirmResolvedContent (#1188)", () => {
  it("strips the buttons and appends the localized answer", () => {
    const card = soulConfirmCardHtml({ confirmId: "k1", actorName: "E", targetName: "T", abilityName: "Drain Soul", stakes: "s", esc, t });
    const out = soulConfirmResolvedContent(card, "Declined", { esc, t });
    expect(out).not.toContain("data-pf2edc-soul");
    expect(out).toContain("<em>Declined</em>");
  });
});
