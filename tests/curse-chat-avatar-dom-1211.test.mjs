// @vitest-environment jsdom
// #1211 live failure: the chat speaker avatar was never marked because the
// selector assumed the img sits inside .message-sender.  Real Foundry 14 /
// pf2e 8.7.2 markup (read from the live world by the ops-verifier) puts it in
// div.portrait.token, a SIBLING of h4.message-sender.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { markChatAvatar } from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const CLS = "pf2edc-desaturated";
const cursed = () => ({
  itemTypes: { effect: [{ flags: { [MODULE]: { curse: { tokenFilter: "grayscale" } } } }] },
});
const clean = () => ({ itemTypes: { effect: [] } });

const REAL_HEADER = `
<li class="chat-message message flexcol">
  <header class="message-header flexrow with-image">
    <div class="portrait token"><img alt="zz Victim" src="icons/svg/mystery-man.svg"></div>
    <h4 class="message-sender">zz Victim</h4>
    <span class="message-metadata"><time class="message-timestamp">now</time></span>
  </header>
  <div class="message-content"><div class="pf2e chat-card"><img class="icon" src="x.png"></div></div>
</li>`;

const render = () => {
  const root = document.createElement("div");
  root.innerHTML = REAL_HEADER;
  return root;
};

describe("markChatAvatar against the real Foundry 14 message header (#1211)", () => {
  it("marks the portrait img that is a sibling of .message-sender", () => {
    const root = render();
    expect(markChatAvatar({}, root, { resolveActor: () => cursed() })).toBe(true);
    expect(root.querySelector(".message-header .portrait img").classList.contains(CLS)).toBe(true);
  });
  it("does not mark card content images", () => {
    const root = render();
    markChatAvatar({}, root, { resolveActor: () => cursed() });
    expect(root.querySelector(".chat-card img").classList.contains(CLS)).toBe(false);
  });
  it("clears the mark once the curse is gone", () => {
    const root = render();
    markChatAvatar({}, root, { resolveActor: () => cursed() });
    markChatAvatar({}, root, { resolveActor: () => clean() });
    expect(root.querySelector(".message-header .portrait img").classList.contains(CLS)).toBe(false);
  });
  it("the stylesheet rule matches the marked real avatar", () => {
    const css = readFileSync("styles/dungeon.css", "utf8");
    const rest = css.slice(css.indexOf("/* #1211"));
    const selectors = rest.slice(rest.indexOf("*/") + 2, rest.indexOf("{")).split(",").map((s) => s.trim());
    const root = render();
    markChatAvatar({}, root, { resolveActor: () => cursed() });
    const img = root.querySelector(".message-header .portrait img");
    const usable = selectors.filter((s) => { try { document.querySelector(s); return true; } catch { return false; } });
    expect(usable.some((s) => { document.body.replaceChildren(root); return img.matches(s); })).toBe(true);
  });
});

// Real timing: pf2e's ChatMessagePF2e#renderHTML awaits super.renderHTML() --
// which fires renderChatMessageHTML -- and only afterwards prepends
// div.portrait to the header.  Live, the hook saw hasPortrait: false 13/13.
describe("markChatAvatar when pf2e adds the portrait after the hook (#1211)", () => {
  const bare = () => {
    const root = document.createElement("div");
    root.innerHTML = `<li class="chat-message"><header class="message-header flexrow"><h4 class="message-sender">zz Victim</h4></header><div class="message-content"><img class="icon" src="x.png"></div></li>`;
    return root;
  };
  const addPortrait = (root) => {
    const header = root.querySelector("header.message-header");
    const div = document.createElement("div");
    div.className = "portrait token";
    div.innerHTML = `<img alt="zz Victim" src="x.svg">`;
    header.prepend(div);
    header.classList.add("with-image");
    return div.querySelector("img");
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("marks the avatar once pf2e prepends it", async () => {
    const root = bare();
    expect(markChatAvatar({}, root, { resolveActor: () => cursed() })).toBe(true);
    const img = addPortrait(root);
    await tick();
    expect(img.classList.contains(CLS)).toBe(true);
    expect(root.querySelector(".message-content img").classList.contains(CLS)).toBe(false);
  });
  it("does not mark a portrait added for a speaker without a curse", async () => {
    const root = bare();
    markChatAvatar({}, root, { resolveActor: () => clean() });
    const img = addPortrait(root);
    await tick();
    expect(img.classList.contains(CLS)).toBe(false);
  });
  it("stops watching after marking (a later unrelated img is left alone)", async () => {
    const root = bare();
    markChatAvatar({}, root, { resolveActor: () => cursed() });
    addPortrait(root);
    await tick();
    const late = document.createElement("img");
    late.className = "late";
    root.querySelector(".message-content").append(late);
    await tick();
    expect(late.classList.contains(CLS)).toBe(false);
  });
});
