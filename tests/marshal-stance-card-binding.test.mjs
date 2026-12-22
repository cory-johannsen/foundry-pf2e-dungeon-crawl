// @vitest-environment jsdom
// #3326: the GM's Strategist card button, bound on a REAL rendered element (the v14 renderChatMessageHTML hook passes an HTMLElement, not jQuery).
// A live click once did nothing at all: no mark, no notification, no error. The click is now delegated from the message root, every non-mark outcome
// notifies the GM with its reason, and a re-render or a replaced inner markup cannot orphan the buttons.
import { describe, it, expect, vi } from "vitest";
import { chooseStrategistTarget, bindStrategistCard, STRATEGIST_CARD_FLAG } from "../scripts/marshal-stance-riders.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const uuid = "Scene.s1.Token.te";
const message = (over = {}) => ({ id: "m1", flags: { [MODULE_ID]: { [STRATEGIST_CARD_FLAG]: { combatId: "cb", marshalCombatantId: "c-m", sourceMessageId: "x", targets: [{ tokenUuid: uuid, name: "zz E1" }], spent: false, ...over } } } });
// the card exactly as postRecallCard writes it, inside an li like a chat message element
const render = () => {
  const li = document.createElement("li");
  li.className = "chat-message message";
  li.innerHTML = `<div class="message-content"><p>The marshal rolled a secret Recall Knowledge.</p><div class="pf2e-dc-strategist-card"><button type="button" data-strategist-target="${uuid}">Recall succeeded against zz E1</button></div></div>`;
  document.body.append(li);
  return li;
};
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
const flush = () => new Promise((r) => setTimeout(r, 0));
const deps = (over = {}) => ({ isGm: () => true, notify: vi.fn(), combats: () => [], ...over });

describe("the Strategist card on a real element", () => {
  it("a click on the real button reaches the choice (with no combat it says why instead of staying silent)", async () => {
    const li = render();
    const d = deps();
    bindStrategistCard(message(), li, d);
    click(li.querySelector("button"));
    await flush();
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(d.notify.mock.calls[0][0]).toMatch(/combat is gone/);
  });
  it("a click still works after the card's inner markup is replaced (a re-render morph or another module's edit)", async () => {
    const li = render();
    const d = deps();
    bindStrategistCard(message(), li, d);
    li.querySelector(".message-content").innerHTML = `<div class="pf2e-dc-strategist-card"><button type="button" data-strategist-target="${uuid}">again</button></div>`;
    click(li.querySelector("button"));
    await flush();
    expect(d.notify).toHaveBeenCalledTimes(1);
  });
  it("a click on text inside the button (a child element) still counts; a click elsewhere on the card does nothing", async () => {
    const li = render();
    const d = deps();
    li.querySelector("button").innerHTML = "<span>Recall succeeded</span>";
    bindStrategistCard(message(), li, d);
    click(li.querySelector("p"));
    await flush();
    expect(d.notify).not.toHaveBeenCalled();
    click(li.querySelector("button span"));
    await flush();
    expect(d.notify).toHaveBeenCalledTimes(1);
  });
  it("binding the same element twice (a re-render hook call) handles one click once", async () => {
    const li = render();
    const d = deps();
    bindStrategistCard(message(), li, d);
    bindStrategistCard(message(), li, d);
    click(li.querySelector("button"));
    await flush();
    expect(d.notify).toHaveBeenCalledTimes(1);
  });
  it("a player's client has the buttons removed; a spent card renders them disabled and a disabled click does nothing", async () => {
    const player = render();
    bindStrategistCard(message(), player, deps({ isGm: () => false }));
    expect(player.querySelector("button")).toBeNull();
    const spent = render();
    const d = deps();
    bindStrategistCard(message({ spent: true }), spent, d);
    expect(spent.querySelector("button").disabled).toBe(true);
    click(spent.querySelector("button"));
    await flush();
    expect(d.notify).not.toHaveBeenCalled();
  });
  it("accepts a jQuery-like wrapper (html[0]) as well as the element", async () => {
    const li = render();
    const d = deps();
    bindStrategistCard(message(), [li], d);
    click(li.querySelector("button"));
    await flush();
    expect(d.notify).toHaveBeenCalledTimes(1);
  });
});

describe("every refusal tells the GM why", () => {
  it("not the active GM, no card record, an unknown target, an already-used card", async () => {
    const d = deps({ isGm: () => false });
    expect(await chooseStrategistTarget(message(), uuid, d)).toBe("refused");
    expect(d.notify.mock.calls.at(-1)[0]).toMatch(/only the active GM/);
    const e = deps();
    expect(await chooseStrategistTarget({ id: "z", flags: {} }, uuid, e)).toBe("refused");
    expect(e.notify.mock.calls.at(-1)[0]).toMatch(/no Strategist record/);
    expect(await chooseStrategistTarget(message(), "Scene.s1.Token.other", e)).toBe("refused");
    expect(e.notify.mock.calls.at(-1)[0]).toMatch(/not one of this card's targets/);
    expect(await chooseStrategistTarget(message({ spent: true }), uuid, e)).toBe("already");
    expect(e.notify.mock.calls.at(-1)[0]).toMatch(/already been used/);
    expect(e.notify).toHaveBeenCalledTimes(3);
  });
  it("a thrown error is reported to the GM as well as logged", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps({ combats: () => { throw new Error("boom"); } });
    expect(await chooseStrategistTarget(message(), uuid, d)).toBe("failed");
    expect(d.notify.mock.calls.at(-1)[0]).toMatch(/failed; see the console/);
    err.mockRestore();
  });
});
