// #2354: the GM token-HUD button that makes a Nalfeshnee regurgitate chosen Claim Wealth items. Wiring test: the HUD
// button -> the dialog's selections -> releaseSelected (real) -> loot actor / token / hand items -> record rewrite ->
// spendInteract (real getAgentTurnState / setAgentTurnState) -> card. Only Foundry (Actor, ChatMessage, the dialog) is faked.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  handleRegurgitateHud,
  runRegurgitate,
  spendInteract,
  regurgitateRows,
  selectionsFromForm,
  regurgitateDialogContent,
  readRegurgitateForm,
  REGURGITATE_ACTION,
} from "../scripts/regurgitate-hud.mjs";
import { getAgentTurnState } from "../scripts/combat-leaves-2.mjs";

const MID = "pf2e-dungeon-crawl";
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

const stored = (id, name, over = {}) => ({
  item: { _id: id, name, type: "equipment", flags: {}, system: { containerId: null, quantity: 1, equipped: { carryType: "carried", invested: null }, ...(over.system ?? {}) }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "system")) },
  contents: [],
  from: { actorId: "L1", tokenId: "t1", name: "Corpse of Gorn" },
  claimedAt: 1000,
});
const sword = (id = "sword") => stored(id, "Longsword", { type: "weapon", system: { usage: { value: "held-in-one-hand" } } });
const shield = (id = "shield") => stored(id, "Steel Shield", { type: "shield" });
const armor = (id = "armor") => stored(id, "Leather Armor", { type: "armor", system: { equipped: { carryType: "worn", invested: null } } });

let sink;
let store;
let combatFlags;
function makeWorld({ records = [sword(), shield(), armor()], held = [], inCombat = true, demonTurn = true, actions = 2, moduleCombat = true } = {}) {
  store = { stolenItems: records };
  const scene = { id: "sc1", createEmbeddedDocuments: vi.fn(async (_t, docs) => { sink.tokenDocs.push(...docs); return docs.map((d, i) => ({ id: `new${i}`, ...d })); }) };
  const actor = {
    id: "demonActor", name: "Nalfeshnee", type: "npc",
    items: held.map((h, i) => ({ id: `h${i}`, type: "weapon", system: { equipped: { carryType: "held", handsHeld: h } } })),
    getFlag: (s, k) => (s === MID ? store[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete store[k]; }),
    createEmbeddedDocuments: vi.fn(async (type, docs, opts) => { sink.onActor.push({ type, docs, opts }); return docs; }),
  };
  const token = { id: "demonTok", name: "Nalfeshnee", x: 700, y: 300, width: 2, height: 2, elevation: 0, parent: scene, actor };
  const demon = { id: "cDemon", name: "Nalfeshnee", tokenId: "demonTok", token, actor, isDefeated: false };
  const other = { id: "cOther", name: "Fighter", tokenId: "fTok", actor: { id: "f" }, isDefeated: false };
  combatFlags = { ...(moduleCombat ? { dungeonSlot: "slot-1" } : {}), agentTurnState: { combatantId: demon.id, round: 1, turn: 0, actionsRemaining: actions, mapIncrement: 0, counter: 1 } };
  const combat = {
    id: "combat1", round: 1, turn: demonTurn ? 0 : 1, started: true,
    combatants: [demon, other],
    get combatant() { return demonTurn ? demon : other; },
    getFlag: (s, k) => (s === MID ? combatFlags[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { combatFlags[k] = v; }),
  };
  if (!demonTurn) combatFlags.agentTurnState = { combatantId: other.id, round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, counter: 1 };
  globalThis.game.combats = { contents: inCombat ? [combat] : [] };
  return { actor, token, demon, combat, scene };
}

beforeEach(() => {
  sink = { actors: [], tokenDocs: [], onActor: [], warn: [] };
  globalThis.game = {
    user: { isGM: true }, time: { worldTime: 2000 }, folders: [],
    i18n: { localize: (k) => lang[k] ?? k, format: (k, d = {}) => (lang[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => d[n] ?? `{${n}}`) },
    combats: { contents: [] },
  };
  globalThis.ui = { notifications: { warn: vi.fn((m) => sink.warn.push(m)), info: vi.fn(), error: vi.fn() } };
  globalThis.Folder = { create: vi.fn(async () => null) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([d]) => {
      const a = { id: "vomitActor", ...d, getTokenDocument: vi.fn(async (over) => ({ toObject: () => ({ name: d.name, actorId: "vomitActor", ...over }) })), delete: vi.fn(async () => {}) };
      sink.actors.push(a);
      return [a];
    }),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** A Token HUD root as Foundry 14 renders it: an HTMLElement whose `.col.right` column takes the buttons. */
function fakeHud() {
  const children = [];
  const right = { append: (el) => children.push(el) };
  const root = {
    querySelector: (sel) => {
      if (sel === ".col.right") return right;
      const m = /data-action="([^"]+)"/.exec(sel);
      if (m) return children.find((c) => c.dataset.action === m[1] && !c.removed) ?? null;
      return null;
    },
  };
  root.querySelector.__children = children;
  return { root, children };
}
function installButtonDom() {
  globalThis.document = {
    createElement: () => {
      const el = { dataset: {}, listeners: {}, attrs: {}, className: "", remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } };
      return el;
    },
  };
}
const click = (btn) => btn.listeners.click({ preventDefault() {} });
const live = (btn) => btn && !btn.removed;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the HUD button", () => {
  beforeEach(installButtonDom);

  it("shows one control-icon button to the GM on a token whose actor has stolen items", () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    handleRegurgitateHud({ object: { document: w.token } }, root);
    expect(children).toHaveLength(1);
    expect(children[0].dataset.action).toBe(REGURGITATE_ACTION);
    expect(children[0].className).toBe("control-icon");
    expect(children[0].attrs.title).toBe(lang["PF2EDC.Regurgitate.Button"]);
  });
  it("works the same with a jQuery-shaped element (element[0])", () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    handleRegurgitateHud({ object: { document: w.token } }, [root]);
    expect(children).toHaveLength(1);
  });
  it("is not shown to a player", () => {
    const w = makeWorld();
    globalThis.game.user.isGM = false;
    const { root, children } = fakeHud();
    handleRegurgitateHud({ object: { document: w.token } }, root);
    expect(children).toHaveLength(0);
  });
  it("is not shown with an empty record, no flag, or a non-array flag", () => {
    for (const records of [[], "absent", "junk"]) {
      const w = makeWorld({ records: records === "absent" ? [] : records });
      if (records === "absent") delete store.stolenItems;
      const { root, children } = fakeHud();
      handleRegurgitateHud({ object: { document: w.token } }, root);
      expect(children).toHaveLength(0);
    }
  });
  it("is not shown on a token with no actor", () => {
    const { root, children } = fakeHud();
    handleRegurgitateHud({ object: { document: { id: "x", actor: null } } }, root);
    expect(children).toHaveLength(0);
  });
  it("a re-render replaces the button instead of duplicating it", () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    const app = { object: { document: w.token } };
    handleRegurgitateHud(app, root);
    handleRegurgitateHud(app, root);
    expect(children.filter(live)).toHaveLength(1);
    expect(children[0].removed).toBe(true);
  });
  it("a re-render after the record empties removes the button", () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    const app = { object: { document: w.token } };
    handleRegurgitateHud(app, root);
    store.stolenItems = [];
    handleRegurgitateHud(app, root);
    expect(children.filter(live)).toHaveLength(0);
  });
  it("never throws on a broken element", () => {
    expect(() => handleRegurgitateHud({}, null)).not.toThrow();
    expect(() => handleRegurgitateHud(undefined, {})).not.toThrow();
  });
});

describe("clicking through: dialog selections -> release -> record -> action -> card", () => {
  beforeEach(installButtonDom);
  const pick = (selections) => ({ prompt: vi.fn(async () => selections) });

  async function clickThrough(w, selections) {
    const { root, children } = fakeHud();
    const deps = pick(selections);
    handleRegurgitateHud({ object: { document: w.token } }, root, { deps });
    click(children[0]);
    await settle();
    await settle();
    return deps;
  }

  it("one ground, one hand: loot token on the square, held item on the actor, the rest stays, 1 action spent, one card", async () => {
    const w = makeWorld({ held: [], actions: 2 });
    const deps = await clickThrough(w, [{ itemId: "sword", to: "hand" }, { itemId: "armor", to: "ground" }]);
    expect(deps.prompt).toHaveBeenCalledTimes(1);
    expect(deps.prompt.mock.calls[0][0].map((r) => r.itemId)).toEqual(["sword", "shield", "armor"]);
    expect(sink.actors[0]).toMatchObject({ type: "loot", name: "Nalfeshnee's vomit" });
    expect(sink.actors[0].items.map((i) => i._id)).toEqual(["armor"]);
    expect(sink.tokenDocs).toEqual([expect.objectContaining({ x: 700, y: 300 })]);
    expect(sink.onActor[0].docs[0]).toMatchObject({ _id: "sword", system: { equipped: { carryType: "held", handsHeld: 1 } } });
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["shield"]);
    expect(getAgentTurnState(w.combat, "cDemon").actionsRemaining).toBe(1);
    const cards = ChatMessage.create.mock.calls.map((c) => c[0]);
    const pub = cards.find((c) => !c.whisper);
    expect(pub.content).toContain("Nalfeshnee");
    expect(pub.content).toContain("Longsword");
    expect(pub.content).toContain("Leather Armor");
    expect(pub.content).not.toContain("Steel Shield");
    expect(pub.content).toMatch(/Longsword into hand/);
    expect(pub.content).toMatch(/Leather Armor onto the ground/);
    expect(cards.find((c) => c.whisper)?.content).toContain("Corpse of Gorn");
  });

  it("with 0 actions left: refuses with a notice, nothing released, nothing spent, no dialog", async () => {
    const w = makeWorld({ actions: 0 });
    const deps = await clickThrough(w, [{ itemId: "sword", to: "ground" }]);
    expect(deps.prompt).not.toHaveBeenCalled();
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
    expect(store.stolenItems).toHaveLength(3);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
    expect(sink.warn).toEqual([lang["PF2EDC.Regurgitate.NoAction"]]);
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("out of combat it is free: released, nothing written to any combat", async () => {
    const w = makeWorld({ inCombat: false });
    await clickThrough(w, [{ itemId: "shield", to: "ground" }]);
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["sword", "armor"]);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });

  it("on another creature's turn it is free", async () => {
    const w = makeWorld({ demonTurn: false });
    await clickThrough(w, [{ itemId: "shield", to: "ground" }]);
    expect(store.stolenItems).toHaveLength(2);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });

  it("a combat that is not the module's costs nothing", async () => {
    const w = makeWorld({ moduleCombat: false });
    await clickThrough(w, [{ itemId: "shield", to: "ground" }]);
    expect(store.stolenItems).toHaveLength(2);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });

  it("a cancelled dialog (null) or an empty pick releases and spends nothing", async () => {
    for (const sel of [null, []]) {
      const w = makeWorld();
      await clickThrough(w, sel);
      expect(store.stolenItems).toHaveLength(3);
      expect(w.combat.setFlag).not.toHaveBeenCalled();
      expect(ChatMessage.create).not.toHaveBeenCalled();
    }
  });

  it("a failed release (no loot actor) spends no action and posts no 'regurgitates' card, but tells the GM", async () => {
    const w = makeWorld({ actions: 2 });
    globalThis.Actor.createDocuments = vi.fn(async () => { throw new Error("no actor"); });
    await clickThrough(w, [{ itemId: "sword", to: "ground" }]);
    expect(store.stolenItems).toHaveLength(3);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
    expect(sink.warn.join(" ")).toMatch(/no actor/);
  });

  it("two items into hand with one hand free: the second lands on the ground and the card says why", async () => {
    const w = makeWorld({ held: [1] });
    await clickThrough(w, [{ itemId: "sword", to: "hand" }, { itemId: "shield", to: "hand" }]);
    expect(sink.onActor[0].docs.map((d) => d._id)).toEqual(["sword"]);
    expect(sink.actors[0].items.map((i) => i._id)).toEqual(["shield"]);
    const pub = ChatMessage.create.mock.calls.map((c) => c[0]).find((c) => !c.whisper);
    expect(pub.content).toMatch(/Steel Shield[^<]*no free hand/);
  });

  it("a non-GM user gets no button and runRegurgitate refuses (the control is GM-only)", async () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    globalThis.game.user.isGM = false;
    handleRegurgitateHud({ object: { document: w.token } }, root, { deps: pick([{ itemId: "sword", to: "ground" }]) });
    expect(children).toHaveLength(0);
    await expect(runRegurgitate(w.token, { prompt: vi.fn(async () => [{ itemId: "sword", to: "ground" }]) })).resolves.toMatchObject({ performed: false, reason: "not-gm" });
    expect(store.stolenItems).toHaveLength(3);
  });
});

describe("spendInteract", () => {
  it("on the demon's turn with 2 actions leaves 1, written through the real turn-state", async () => {
    const w = makeWorld({ actions: 2 });
    await expect(spendInteract(w.combat, w.demon)).resolves.toBe(true);
    expect(getAgentTurnState(w.combat, "cDemon").actionsRemaining).toBe(1);
    expect(combatFlags.agentTurnState.counter).toBe(2);
  });
  it("with 0 refuses and writes nothing", async () => {
    const w = makeWorld({ actions: 0 });
    await expect(spendInteract(w.combat, w.demon)).resolves.toBe(false);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
  it("on another turn or with no combat it is true and writes nothing", async () => {
    const w = makeWorld({ demonTurn: false, actions: 0 });
    await expect(spendInteract(w.combat, w.demon)).resolves.toBe(true);
    await expect(spendInteract(null, w.demon)).resolves.toBe(true);
    await expect(spendInteract(w.combat, null)).resolves.toBe(true);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
});

describe("failure paths", () => {
  it("an empty record warns and does nothing", async () => {
    const w = makeWorld({ records: [] });
    await expect(runRegurgitate(w.token, { prompt: vi.fn() })).resolves.toEqual({ performed: false, reason: "empty" });
    expect(sink.warn).toEqual([lang["PF2EDC.Regurgitate.Nothing"]]);
  });
  it("a token with no actor is the same", async () => {
    await expect(runRegurgitate({ id: "x", actor: null }, { prompt: vi.fn() })).resolves.toEqual({ performed: false, reason: "empty" });
  });
  it("a partly failed release still posts the card and spends the action, and warns about the failure", async () => {
    const w = makeWorld({ actions: 2 });
    w.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no item"); });
    const r = await runRegurgitate(w.token, { prompt: async () => [{ itemId: "sword", to: "hand" }, { itemId: "shield", to: "ground" }] });
    expect(r).toEqual({ performed: true });
    expect(sink.warn.join(" ")).toMatch(/Longsword|no item/);
    expect(getAgentTurnState(w.combat, "cDemon").actionsRemaining).toBe(1);
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["sword", "armor"]);
  });
  it("spendInteract never throws when the write fails and reports false", async () => {
    const w = makeWorld({ actions: 2 });
    w.combat.setFlag = vi.fn(async () => { throw new Error("write"); });
    await expect(spendInteract(w.combat, w.demon)).resolves.toBe(false);
  });
  it("runRegurgitate never throws when releasing explodes", async () => {
    const w = makeWorld();
    await expect(runRegurgitate(w.token, { prompt: async () => { throw new Error("dialog"); } })).resolves.toEqual({ performed: false, reason: "error" });
  });
  it("a release that returns nothing released warns with the error and spends nothing", async () => {
    const w = makeWorld({ actions: 2 });
    const r = await runRegurgitate(w.token, { prompt: async () => [{ itemId: "ghost", to: "ground" }] });
    expect(r).toEqual({ performed: false, reason: "failed" });
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
});

describe("HUD button details", () => {
  beforeEach(installButtonDom);
  it("falls back to the root when there is no right column, and labels the button for assistive tech", () => {
    const w = makeWorld();
    const kids = [];
    const root = { querySelector: () => null, append: (el) => kids.push(el) };
    handleRegurgitateHud({ object: { document: w.token } }, root);
    expect(kids).toHaveLength(1);
    expect(kids[0].attrs["aria-label"]).toBe(lang["PF2EDC.Regurgitate.Button"]);
  });
  it("the default click runs runRegurgitate on the token (dialog seam via deps)", async () => {
    const w = makeWorld();
    const { root, children } = fakeHud();
    const prompt = vi.fn(async () => null);
    handleRegurgitateHud({ object: { document: w.token } }, root, { deps: { prompt } });
    click(children[0]);
    await settle();
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});

describe("an empty or cancelled dialog", () => {
  it("an empty pick resolves cancelled with no failure notice and nothing spent", async () => {
    const w = makeWorld();
    await expect(runRegurgitate(w.token, { prompt: async () => [] })).resolves.toEqual({ performed: false, reason: "cancelled" });
    expect(sink.warn).toEqual([]);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
  it("spendInteract in a combat that is not the module's costs nothing even with no action left", async () => {
    const w = makeWorld({ moduleCombat: false, actions: 0 });
    await expect(spendInteract(w.combat, w.demon)).resolves.toBe(true);
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
});

describe("the real dialog (DialogV2.prompt)", () => {
  it("opens a titled prompt whose OK callback reads the form into selections, and runRegurgitate uses them", async () => {
    const w = makeWorld({ records: [sword(), shield()] });
    let config;
    globalThis.foundry = { applications: { api: { DialogV2: { prompt: vi.fn(async (c) => { config = c; return c.ok.callback(null, { form: { elements: { all: { checked: false }, "take-0": { checked: false }, "to-0": { value: "ground" }, "take-1": { checked: true }, "to-1": { value: "ground" } } } }); }) } } } };
    await expect(runRegurgitate(w.token)).resolves.toEqual({ performed: true });
    expect(config.window.title).toBe(lang["PF2EDC.Regurgitate.Title"]);
    expect(config.ok.label).toBe(lang["PF2EDC.Regurgitate.Confirm"]);
    expect(config.rejectClose).toBe(false);
    expect(config.content).toContain("Longsword");
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["sword"]);
    delete globalThis.foundry;
  });
  it("a closed dialog (null) is a cancel", async () => {
    const w = makeWorld();
    globalThis.foundry = { applications: { api: { DialogV2: { prompt: vi.fn(async () => null) } } } };
    await expect(runRegurgitate(w.token)).resolves.toEqual({ performed: false, reason: "cancelled" });
    delete globalThis.foundry;
  });
});

describe("dialog rows and selections", () => {
  const record = [sword(), shield(), armor()];
  it("one row per record entry, with the stored name and source", () => {
    expect(regurgitateRows(record)).toEqual([
      { itemId: "sword", name: "Longsword", from: "Corpse of Gorn", holdable: true },
      { itemId: "shield", name: "Steel Shield", from: "Corpse of Gorn", holdable: true },
      { itemId: "armor", name: "Leather Armor", from: "Corpse of Gorn", holdable: false },
    ]);
  });
  it("selectionsFromForm takes the ticked rows with their hand/ground choice", () => {
    const rows = regurgitateRows(record);
    expect(selectionsFromForm(rows, { all: false, picks: [{ take: true, to: "hand" }, { take: false, to: "ground" }, { take: true, to: "ground" }] })).toEqual([
      { itemId: "sword", to: "hand" },
      { itemId: "armor", to: "ground" },
    ]);
  });
  it("regurgitate all selects every row, keeping each row's choice", () => {
    const rows = regurgitateRows(record);
    expect(selectionsFromForm(rows, { all: true, picks: [{ take: false, to: "hand" }, { take: false, to: "ground" }] })).toEqual([
      { itemId: "sword", to: "hand" },
      { itemId: "shield", to: "ground" },
      { itemId: "armor", to: "ground" },
    ]);
  });
  it("a bad 'to' value falls back to the ground", () => {
    const rows = regurgitateRows([sword()]);
    expect(selectionsFromForm(rows, { all: false, picks: [{ take: true, to: "pocket" }] })).toEqual([{ itemId: "sword", to: "ground" }]);
  });
  it("the dialog content has a checkbox and a hand/ground select per row plus the all box, and escapes names", () => {
    const html = regurgitateDialogContent(regurgitateRows([stored("x", "<b>Ring</b>")]));
    expect(html).toContain('name="all"');
    expect(html).toContain('name="take-0"');
    expect(html).toContain('name="to-0"');
    expect(html).not.toContain("<b>Ring</b>");
    expect(html).toContain("&lt;b&gt;Ring&lt;/b&gt;");
  });
  it("readRegurgitateForm reads the form elements the dialog renders", () => {
    const rows = regurgitateRows(record);
    const elements = { all: { checked: false }, "take-0": { checked: true }, "to-0": { value: "hand" }, "take-1": { checked: false }, "to-1": { value: "ground" }, "take-2": { checked: true }, "to-2": { value: "ground" } };
    expect(readRegurgitateForm(rows, elements)).toEqual([{ itemId: "sword", to: "hand" }, { itemId: "armor", to: "ground" }]);
  });
});

describe("the AI never regurgitates, and the module wiring", () => {
  const scripts = readdirSync(new URL("../scripts/", import.meta.url)).filter((f) => f.endsWith(".mjs"));
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("only stolen-items, the HUD module and the module entry point mention releaseSelected", () => {
    const users = scripts.filter((f) => /releaseSelected/.test(read(f)));
    expect(users.sort()).toEqual(["regurgitate-hud.mjs", "stolen-items.mjs"]);
  });
  it("module.mjs imports the handler and registers the renderTokenHUD hook", () => {
    expect(read("module.mjs")).toMatch(/import \{ handleRegurgitateHud \} from "\.\/regurgitate-hud\.mjs"/);
    expect(read("module.mjs")).toMatch(/Hooks\.on\("renderTokenHUD",[^\n]*handleRegurgitateHud/);
  });
  it("defines every lang key it uses", () => {
    for (const k of ["Button", "Title", "Hand", "Ground", "All", "Confirm", "NoAction", "Nothing", "Failed"]) expect(lang[`PF2EDC.Regurgitate.${k}`], k).toBeTruthy();
  });
});

// Real registration: load the real scripts/module.mjs with a capturing Hooks (as module-load-safety.test.mjs does) and
// drive every renderTokenHUD handler it registered. Fails by assertion (no button) when the registration line is gone.
describe("module.mjs registers the HUD button through the real renderTokenHUD hook", () => {
  let hooks;
  const realHooks = globalThis.Hooks;
  const realFoundry = globalThis.foundry;
  beforeEach(async () => {
    vi.resetModules();
    installButtonDom();
    hooks = { on: {}, once: {} };
    globalThis.Hooks = {
      on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
      once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
      callAll: () => {},
      call: () => {},
    };
    globalThis.foundry = {
      applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} }, apps: {}, ux: {}, sheets: {}, instances: new Map() },
      utils: {}, data: { fields: {} }, documents: {},
    };
    const saved = globalThis.game;
    delete globalThis.game; // module.mjs evaluates before `init`: no game yet
    await import("../scripts/module.mjs");
    globalThis.game = saved;
  }, 60_000);
  afterEach(() => {
    globalThis.Hooks = realHooks;
    globalThis.foundry = realFoundry;
  });
  /** Fires every registered renderTokenHUD handler (each is independent; a failing neighbour must not matter) and returns our buttons. */
  function render(token) {
    const { root, children } = fakeHud();
    for (const fn of hooks.on.renderTokenHUD ?? []) {
      try { fn({ object: { document: token } }, root, {}); } catch { /* another module's handler */ }
    }
    return children.filter((c) => !c.removed && c.dataset.action === REGURGITATE_ACTION);
  }

  it("the GM sees one button on a token whose actor holds stolen items, with the hand-holding icon, our action and the lang label", () => {
    const w = makeWorld();
    const [button] = render(w.token);
    expect(render(w.token)).toHaveLength(1);
    expect(button.innerHTML).toContain("fa-hand-holding");
    expect(button.dataset.action).toBe("pf2edc-regurgitate");
    expect(button.attrs.title).toBe(lang["PF2EDC.Regurgitate.Button"]);
    expect(button.attrs["aria-label"]).toBe(lang["PF2EDC.Regurgitate.Button"]);
    expect(button.className).toBe("control-icon");
  });
  it("no button for a token whose actor has no stolenItems record, or an empty one", () => {
    const w = makeWorld();
    delete store.stolenItems; // the flag was never set
    expect(render(w.token)).toHaveLength(0);
    const e = makeWorld({ records: [] });
    expect(render(e.token)).toHaveLength(0);
  });
  it("no button for a player user (written after the code, mutation survivor check)", () => {
    const w = makeWorld();
    game.user.isGM = false;
    expect(render(w.token)).toHaveLength(0);
  });
});
