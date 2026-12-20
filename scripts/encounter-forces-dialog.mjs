/**
 * #1083: the advanced Generate Encounter dialog -- one fieldset per opposing
 * force. Force 1 reuses the original dialog's trait fields so a one-force
 * encounter looks the same as before. The pure helpers are unit-tested; the
 * DialogV2 wrapper (chooseEncounterForces) is covered by live verification.
 */
import {
  traitFieldHtml,
  wireTraitPickerButtons,
  readTraitField,
} from "./trait-picker.mjs";
import {
  splitBudget,
  validateShares,
  TIERS,
  perForceCaps,
  budgetTableModel,
  normalizeBudgetMode,
} from "./force-budget.mjs";
import { xpBudget, xpFor } from "./encounter-roster.mjs";
import { ENVIRONMENTS, normalizeEnvironmentList } from "./environments.mjs";
import { environmentsWithMaps } from "./encounter-maps.mjs";
import { loadEncounterMaps } from "./data-loader.mjs";
import { normalizePins, addPin, pinnedXp, fillerCap, pinSummary } from "./encounter-pins.mjs";
import {
  readLibrary,
  savePreset,
  renamePreset,
  deletePreset,
  replaceForces,
  appendForces,
  FORCE_PRESETS_SETTING,
} from "./force-presets.mjs";
import { seatDialog } from "./agent-seat.mjs"; // #1269
import { normalizeLoot, readLootFromForm, lootSectionHtml, addLootItem, lootRowFromDrop, wireLootDropZone } from "./encounter-loot.mjs"; // #1562 #2208
import { pickCreature } from "./creature-picker-dialog.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

import { defaultForce, equalShares, normalizeForce, HOSTILITIES, RARITIES, RETALIATIONS } from "./encounter-force-model.mjs";

export { defaultForce, equalShares, normalizeForce };

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function options(values, selected, labels = {}) {
  return values
    .map((v) => `<option value="${v}"${v === selected ? " selected" : ""}>${labels[v] ?? (v || "—")}</option>`)
    .join("");
}

/**
 * One checkbox per Environment in ENVIRONMENTS order (#1296), in a two-column
 * grid container (#2206). `disabled` is a
 * Set of environments that cannot be ticked.
 */
export function environmentCheckboxesHtml({ name, selected = [], labels = {}, disabled = new Set() } = {}) {
  const sel = new Set(selected ?? []);
  const items = ENVIRONMENTS.map(
    (e) =>
      `<label class="pf2edc-env-check"><input type="checkbox" name="${name}" value="${e}"${sel.has(e) ? " checked" : ""}${disabled?.has(e) ? " disabled" : ""} /> ${labels[e] ?? e}</label>`,
  ).join("");
  return `<div class="pf2edc-env-checks">${items}</div>`;
}

/** The ticked Environments of the checkbox group `name`, validated. */
export function readEnvironmentChecks(root, name) {
  const values = Array.from(root.querySelectorAll(`input[name="${name}"]:checked`)).map((el) => el.value);
  return normalizeEnvironmentList(values) ?? [];
}

/** Normalize the dialog's custom-scene option block (#1296). */
export function normalizeSceneOptions(raw = {}) {
  const r = raw ?? {};
  return {
    enabled: !!r.enabled,
    mapId: r.mapId ? String(r.mapId) : null,
    start: r.start === "auto" ? "auto" : "manual",
  };
}

/** Use Environment (no explicit map) needs at least one ticked Environment (#1296). */
export function validateSceneChoice({ scene, environments } = {}) {
  if (scene?.enabled && !scene?.mapId && (environments ?? []).length === 0) {
    return { ok: false, reason: "needsEnvironment" };
  }
  return { ok: true, reason: null };
}

/** #1313: one-line summary shown for a collapsed force. */
export function forceSummaryText(force, labels = {}) {
  const opts = labels.hostilityOptions ?? { players: "Party only", all: "Everyone" };
  const label = opts[force.hostility] ?? opts.players ?? "Party only";
  const base = `${label} · ${force.share}%`;
  // #1222: counts total pinned creatures (not distinct entries), so two trolls read "+2 pinned".
  const { total } = pinSummary(force.pinned);
  if (!total) return base;
  return `${base} · ${(labels.pinnedSummary ?? "+{n} pinned").replace("{n}", total)}`;
}

/** #1222: the pin rows of a force as a `<ul>`; pure, labels pre-localized. */
export function pinRowsHtml(force, labels = {}) {
  const { pinRemoveLabel = "Remove", pinXpLabel = "XP", pinCountLabel = "Count", pinContext = {} } = labels;
  const id = force.id;
  const partyLevel = pinContext.partyLevel;
  const rows = normalizePins(force.pinned)
    .map((p, i) => {
      const n = `force-${id}-pin-${i}`;
      const xp = Number.isFinite(partyLevel) ? ` <span class="pf2edc-pin-xp">${xpFor(p.level - partyLevel)} ${esc(pinXpLabel)}</span>` : "";
      return `<li class="pf2edc-pin-row" data-pin-index="${i}"><span class="pf2edc-pin-name">${esc(p.name)}</span> <span class="pf2edc-pin-level">${p.level}</span>${xp} <input type="number" min="1" max="20" step="1" name="${n}-count" value="${p.count}" aria-label="${esc(pinCountLabel)}" /><input type="hidden" name="${n}-pack" value="${esc(p.pack)}" /><input type="hidden" name="${n}-id" value="${esc(p.id)}" /><input type="hidden" name="${n}-name" value="${esc(p.name)}" /><input type="hidden" name="${n}-level" value="${p.level}" /> <button type="button" class="pf2edc-pin-remove" data-force="${id}" data-pin-index="${i}">${esc(pinRemoveLabel)}</button></li>`;
    })
    .join("");
  return `<ul class="pf2edc-force-pins">${rows}</ul>`;
}

/** #1222: the "Required creatures" group: label, row list and the pick button. */
export function pinGroupHtml(force, labels = {}) {
  const { pinsLabel = "Required creatures", pickCreatureLabel = "Pick creature…" } = labels;
  return `<div class="form-group pf2edc-force-pins-group"><label>${esc(pinsLabel)}</label>${pinRowsHtml(force, labels)}<button type="button" class="pf2edc-pin-pick" data-action="pickCreature" data-force="${force.id}">${esc(pickCreatureLabel)}</button></div>`;
}

/**
 * #1222: read a force fieldset's pin rows. Rows are read individually, so
 * non-contiguous indexes (after removing a middle row) round-trip fine.
 */
export function readPinsFromForm(fieldset) {
  const rows = Array.from(fieldset?.querySelectorAll?.("li[data-pin-index]") ?? []);
  const field = (row, suffix) => row.querySelector(`input[name$="-${suffix}"]`)?.value ?? "";
  return normalizePins(
    rows.map((row) => ({
      pack: field(row, "pack"),
      id: field(row, "id"),
      name: field(row, "name"),
      level: field(row, "level"),
      count: field(row, "count"),
    })),
  );
}

/** #1222: pinned XP, the filler budget left and the over-budget flag for one force. */
export function forceBudgetLine({ force, cap, partyLevel }) {
  const pinned = pinnedXp(force.pinned, partyLevel, xpFor);
  return { pinnedXp: pinned, fillerXp: fillerCap(cap, pinned), over: pinned > cap };
}

/** Flip (or set, when `force` is given) `id` in the Set; returns whether it is now collapsed. */
export function toggleCollapsed(collapsed, id, force) {
  const next = force === undefined ? !collapsed.has(id) : !!force;
  if (next) collapsed.add(id);
  else collapsed.delete(id);
  return next;
}

export function allCollapsed(ids, collapsed) {
  return ids.length > 0 && ids.every((id) => collapsed.has(id));
}

export function setAllCollapsed(ids, collapsed, value) {
  for (const id of ids) {
    if (value) collapsed.add(id);
    else collapsed.delete(id);
  }
}

/**
 * #1226: a force's own tier select (perForce budget mode). `labels` are
 * pre-localized. `tierTouched` marks that the GM chose this tier, so a later
 * mode switch does not overwrite it with the overall difficulty.
 */
export function forceTierSelectHtml(force, labels = {}) {
  const {
    tierLabel = "Difficulty tier",
    tierOptions = { trivial: "Trivial", low: "Low", moderate: "Moderate", severe: "Severe", extreme: "Extreme" },
    tierTouched = false,
  } = labels;
  const touched = tierTouched ? ' data-tier-touched="true"' : "";
  return `<div class="form-group pf2edc-force-tier"><label>${esc(tierLabel)}</label><select name="force-${force.id}-tier"${touched}>${options(TIERS, force.tier, tierOptions)}</select></div>`;
}

/**
 * #1226: switch the dialog between "split" and "perForce". Toggles the mode
 * class on `root` (CSS hides the share/difficulty fields or the tier selects;
 * nothing leaves the DOM, so share values persist) and, on entering perForce,
 * gives every untouched tier select the overall `difficulty`.
 */
export function applyBudgetMode(root, mode, { difficulty } = {}) {
  const m = normalizeBudgetMode(mode);
  root.classList.remove("pf2edc-mode-split");
  root.classList.remove("pf2edc-mode-perForce");
  root.classList.add(`pf2edc-mode-${m}`);
  if (m === "perForce" && TIERS.includes(difficulty)) {
    for (const sel of Array.from(root.querySelectorAll('select[name$="-tier"]'))) {
      if (sel.dataset?.tierTouched !== "true") sel.value = difficulty;
    }
  }
}

/** #1226: the checked Budget radio; missing/unknown reads as "split". */
export function readBudgetMode(root) {
  return normalizeBudgetMode(root.querySelector('input[name="budgetMode"]:checked')?.value);
}

/** #1226: Generate is blocked by an invalid scene always, by shares only in split mode. */
export function canGenerate({ mode, sharesOk, sceneOk }) {
  return !!sceneOk && (normalizeBudgetMode(mode) === "perForce" || !!sharesOk);
}

/** #1226: the dialog's result object (pure so the callback is testable). */
export function encounterResult(root, scene, lootItems = [], forceLootItems = {}) {
  return {
    difficulty: root.querySelector('[name="difficulty"]')?.value || "moderate",
    budgetMode: readBudgetMode(root),
    environments: readEnvironmentChecks(root, "environment"),
    scene,
    forces: readForcesFromForm(root, forceLootItems), // #2208: each force's own loot list rides with it
    loot: readLootFromForm(root, lootItems), // #1562
  };
}

/**
 * #1226: the per-force budget table as HTML from `budgetTableModel` output.
 * `labels` are pre-localized: combinedLabel, xpLabel, tierNames, underText,
 * beyondText(n), beyondN (Extreme's budget).
 */
export function budgetTableHtml(model, labels = {}) {
  const { combinedLabel = "Combined", xpLabel = "XP", tierNames = {}, underText = "under Trivial", beyondText = (n) => `beyond Extreme (${n})`, beyondN = 0 } = labels;
  const rows = model.rows
    .map(
      (r, i) =>
        `<tr><td>${esc(r.name) || `#${i + 1}`}</td><td>${esc(tierNames[r.tier] ?? r.tier)}</td><td>${r.xp} ${esc(xpLabel)}</td></tr>`,
    )
    .join("");
  const c = model.combined;
  const pos =
    c.tier === "beyond" ? beyondText(beyondN) : c.tier === "under" ? underText : (tierNames[c.tier] ?? c.tier);
  const warn = c.warning ? ' class="pf2edc-budget-warning"' : "";
  return `<table class="pf2edc-budget-table"><tbody>${rows}<tr${warn}><th>${esc(combinedLabel)}</th><td>${esc(pos)}</td><td>${c.xp} ${esc(xpLabel)}</td></tr></tbody></table>`;
}

/** `labels` are pre-localized by the caller so this stays pure. */
export function forceSectionHtml(force, index, labels = {}) {
  const {
    traitsLabel = "Traits to favor",
    excludeTraitsLabel = "Traits to exclude",
    chooseLabel = "Choose traits…",
    nameLabel = "Force name",
    hostilityLabel = "Hostile to",
    hostilityOptions = { players: "Party only", all: "Everyone" },
    alliedLabel = "Allied with the party",
    retaliationLabel = "When attacked by another force",
    retaliationOptions = {
      force: "Whole forces turn hostile",
      attackerOnly: "Whole victim force vs that attacker",
      victimOnly: "Only the creature hit",
    },
    shareLabel = "Budget share (%)",
    levelMinLabel = "Min level offset",
    levelMaxLabel = "Max level offset",
    rarityLabel = "Rarity",
    environmentLabel = "Environment",
    environmentOptions = {},
    placementLabel = "Placement",
    nearPartyLabel = "Near party",
    regions = [],
    removable = index > 0,
    removeLabel = "Remove",
    collapsed = false,
    toggleAriaLabel = "Toggle force section",
    lootLabels = {},
  } = labels;
  const id = force.id;
  const f = force.filters ?? {};
  const placementOptions = [
    `<option value="nearParty"${force.placement?.mode === "nearParty" ? " selected" : ""}>${nearPartyLabel}</option>`,
    ...regions.map((r) => {
      const v = `region:${r.id}`;
      return `<option value="${esc(v)}"${force.placement?.mode === v ? " selected" : ""}>${esc(r.name ?? r.id)}</option>`;
    }),
  ].join("");
  return `
    <fieldset data-force="${id}"${collapsed ? ' class="pf2edc-force-collapsed"' : ""}>
      <legend><button type="button" class="pf2edc-force-toggle" data-force="${id}" aria-expanded="${collapsed ? "false" : "true"}" aria-label="${esc(toggleAriaLabel)}"><span class="pf2edc-force-chevron">${collapsed ? "▸" : "▾"}</span> <span class="pf2edc-force-name">${esc(force.name) || `#${index + 1}`}</span></button> <span class="pf2edc-force-summary">${esc(forceSummaryText(force, labels))}</span>${removable ? ` <button type="button" class="pf2edc-force-remove" data-force="${id}">${removeLabel}</button>` : ""}</legend>
      <div class="pf2edc-force-body">
      <div class="form-group"><label>${nameLabel}</label><input type="text" name="force-${id}-name" value="${esc(force.name)}" /></div>
      <div class="form-group"><label>${hostilityLabel}</label><select name="force-${id}-hostility">${options(HOSTILITIES, force.hostility, hostilityOptions)}</select></div>
      <div class="form-group"><label><input type="checkbox" name="force-${id}-allied"${force.allied ? " checked" : ""} /> ${esc(alliedLabel)}</label></div>
      <div class="form-group"><label>${retaliationLabel}</label><select name="force-${id}-retaliation">${options(RETALIATIONS, force.retaliation, retaliationOptions)}</select></div>
      <div class="form-group"><label>${shareLabel}</label><input type="number" min="1" max="100" step="1" name="force-${id}-share" value="${force.share}" /></div>
      ${forceTierSelectHtml(force, labels)}
      ${traitFieldHtml({ name: `traits-${id}`, label: traitsLabel, buttonLabel: chooseLabel, selected: f.traits ?? [] })}
      ${traitFieldHtml({ name: `excludeTraits-${id}`, label: excludeTraitsLabel, buttonLabel: chooseLabel, selected: f.excludeTraits ?? [] })}
      <div class="form-group"><label>${levelMinLabel}</label><input type="number" step="1" name="force-${id}-levelMin" value="${f.levelOffsetMin ?? ""}" /></div>
      <div class="form-group"><label>${levelMaxLabel}</label><input type="number" step="1" name="force-${id}-levelMax" value="${f.levelOffsetMax ?? ""}" /></div>
      <div class="form-group"><label>${rarityLabel}</label><select name="force-${id}-rarity">${options(RARITIES, f.rarity ?? "")}</select></div>
      <div class="form-group"><label>${environmentLabel}</label>${environmentCheckboxesHtml({ name: `force-${id}-environments`, selected: f.environments ?? [], labels: environmentOptions })}</div>
      ${pinGroupHtml(force, labels)}
      <div class="form-group"><label>${placementLabel}</label><select name="force-${id}-placement">${placementOptions}</select></div>
      <div class="pf2edc-force-loot-host">${lootSectionHtml({ loot: force.loot, labels: lootLabels, prefix: `force-${id}-` })}</div>
      </div>
    </fieldset>`;
}

/**
 * #2208: wires one force card's Loot section: the whole box is a drop zone, Remove drops a row, a quantity edit keeps the
 * in-memory rows current. `opts`: labels (lootSectionHtml labels), itemsByForce (force id -> the dropped rows, shared with
 * readForcesFromForm), resolve (fromUuid), getDropData (the drag event's `{ type, uuid }`), warn (an ignored drop),
 * onChange (after a re-render).
 */
export function wireForceLoot(fs, opts) {
  const id = fs.dataset.force;
  const prefix = `force-${id}-`;
  const host = fs.querySelector(".pf2edc-force-loot-host");
  const box = host?.querySelector(".pf2edc-loot");
  if (!box) return;
  const current = () => readLootFromForm(fs, opts.itemsByForce[id] ?? [], prefix);
  wireLootDropZone(box, async (ev) => {
    const row = await lootRowFromDrop(opts.getDropData(ev), opts.resolve);
    if (!row) {
      opts.warn?.();
      return;
    }
    renderForceLootSection(fs, addLootItem(current(), row.source, 1), opts);
  });
  host.querySelectorAll(".pf2edc-loot-remove").forEach((b) =>
    b.addEventListener("click", () => {
      const cur = current();
      const at = Number(b.dataset.lootIndex);
      renderForceLootSection(fs, { ...cur, items: cur.items.filter((_, i) => i !== at) }, opts);
    }),
  );
  host.querySelectorAll(`input[name^="${prefix}lootQty"]`).forEach((el) =>
    el.addEventListener("change", () => {
      opts.itemsByForce[id] = current().items;
    }),
  );
}

/** #2208: re-renders one force card's Loot section (and only it) from `loot`, then wires it. */
export function renderForceLootSection(fs, loot, opts) {
  const id = fs.dataset.force;
  const l = normalizeLoot(loot);
  opts.itemsByForce[id] = l.items;
  fs.querySelector(".pf2edc-force-loot-host").innerHTML = lootSectionHtml({ loot: l, labels: opts.labels, prefix: `force-${id}-` });
  wireForceLoot(fs, opts);
  opts.onChange?.(fs);
}

/** `lootItemsByForce`: force id -> the Loot section's in-memory rows (their quantity inputs are read live). */
export function readForcesFromForm(root, lootItemsByForce = {}) {
  const val = (name) => root.querySelector(`[name="${name}"]`)?.value ?? "";
  return Array.from(root.querySelectorAll("fieldset[data-force]")).map((fs, i) => {
    const id = fs.dataset.force;
    return normalizeForce(
      {
        id,
        name: val(`force-${id}-name`),
        hostility: val(`force-${id}-hostility`),
        retaliation: val(`force-${id}-retaliation`),
        allied: root.querySelector(`[name="force-${id}-allied"]`)?.checked === true,
        share: val(`force-${id}-share`),
        tier: val(`force-${id}-tier`),
        filters: {
          traits: readTraitField(root, `traits-${id}`),
          excludeTraits: readTraitField(root, `excludeTraits-${id}`),
          levelOffsetMin: val(`force-${id}-levelMin`),
          levelOffsetMax: val(`force-${id}-levelMax`),
          rarity: val(`force-${id}-rarity`),
          environments: readEnvironmentChecks(root, `force-${id}-environments`),
        },
        placement: { mode: val(`force-${id}-placement`) },
        pinned: readPinsFromForm(fs),
        loot: readLootFromForm(root, lootItemsByForce?.[id] ?? [], `force-${id}-`), // #2208
      },
      i,
    );
  });
}

// ---------------------------------------------------------------- #1223: presets

export function presetControlState(library) {
  return { hasPresets: (library?.presets?.length ?? 0) > 0 };
}

/** The Presets row (GM only). Disabled flags follow whether the library has presets; Save as is always enabled. */
export function presetsRowHtml({ library, labels = {}, isGM = false, selectedId = "" } = {}) {
  if (!isGM) return "";
  const { hasPresets } = presetControlState(library);
  const off = hasPresets ? "" : " disabled";
  const opts = (library?.presets ?? [])
    .map((p) => `<option value="${esc(p.id)}"${p.id === selectedId ? " selected" : ""}>${esc(p.name)}</option>`)
    .join("");
  const btn = (action, label, disabled) =>
    `<button type="button" data-preset-action="${action}"${disabled}>${esc(label)}</button>`;
  return `<div class="form-group pf2edc-presets"><label>${esc(labels.presets)}</label>
    <select name="presetId"${off}>${opts}</select>
    ${btn("load", labels.load, off)}${btn("add", labels.add, off)}${btn("saveAs", labels.saveAs, "")}${btn("rename", labels.rename, off)}${btn("delete", labels.remove, off)}
    </div>`;
}

function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => sameValue(a[k], b[k]));
}

/**
 * Preset handlers with injected I/O so they run without Foundry. Load/add
 * resolve to { forces, note? } for the dialog to render, saveAs/rename/remove
 * to { selectedId? } or null. null always means "nothing changed".
 */
export function createPresetActions({ getLibrary, setLibrary, prompt, confirm, notify, readForms, labels, makeId }) {
  const find = (id) => getLibrary().presets.find((p) => p.id === id);
  const write = async (library) => {
    try {
      await setLibrary(library);
      return true;
    } catch (err) {
      console.error("pf2e-dungeon-crawl | saving force presets failed:", err);
      notify.error(labels.saveFailed);
      return false;
    }
  };
  const nameProblem = (status) => {
    notify.warn(status === "exists" ? labels.nameExists : labels.nameInvalid);
    return null;
  };
  return {
    async load(id) {
      const preset = find(id);
      if (!preset) return null;
      if (!sameValue(readForms(), [defaultForce(0)]) && !(await confirm(labels.loadConfirm(preset.name)))) return null;
      const forces = replaceForces(preset);
      return { forces: forces.length ? forces : [defaultForce(0)] };
    },
    async add(id) {
      const preset = find(id);
      if (!preset) return null;
      const current = readForms();
      if (!preset.forces.length) return { forces: current };
      return { forces: appendForces(current, preset), note: labels.addNote };
    },
    async saveAs() {
      const name = await prompt(labels.namePrompt, "");
      if (name == null) return null;
      const forces = readForms();
      let r = savePreset(getLibrary(), name, forces, { makeId });
      if (r.status === "invalid") return nameProblem(r.status);
      if (r.status === "exists") {
        if (!(await confirm(labels.overwriteConfirm(String(name).trim())))) return null;
        r = savePreset(getLibrary(), name, forces, { overwrite: true, makeId });
      }
      if (!(await write(r.library))) return null;
      notify.info(labels.saved);
      const saved = r.library.presets.find((p) => p.name.toLowerCase() === String(name).trim().toLowerCase());
      return { selectedId: saved?.id };
    },
    async rename(id) {
      const preset = find(id);
      if (!preset) return null;
      const name = await prompt(labels.namePrompt, preset.name);
      if (name == null) return null;
      const r = renamePreset(getLibrary(), id, name);
      if (r.status !== "saved") return nameProblem(r.status);
      return (await write(r.library)) ? { selectedId: id } : null;
    },
    async remove(id) {
      const preset = find(id);
      if (!preset || !(await confirm(labels.deleteConfirm(preset.name)))) return null;
      return (await write(deletePreset(getLibrary(), id))) ? { selectedId: "" } : null;
    },
  };
}

const L = (k) => game.i18n.localize(`PF2EDC.Encounter.${k}`);

function environmentLabels() {
  return Object.fromEntries(
    ENVIRONMENTS.map((e) => [e, game.i18n.localize(`PF2EDC.Environment.${e}`)]),
  );
}

function tierNames() {
  return Object.fromEntries(TIERS.map((t) => [t, L(`Tier.${t[0].toUpperCase()}${t.slice(1)}`)]));
}

function sectionLabels(regions, partyLevel) {
  return {
    pinContext: { partyLevel },
    pinsLabel: L("PinsLabel"),
    pickCreatureLabel: L("PickCreature"),
    pinRemoveLabel: L("PinRemove"),
    pinXpLabel: L("PinXp"),
    pinCountLabel: L("PinCount"),
    pinnedSummary: L("PinnedSummary"),
    traitsLabel: L("ThemeLabel"),
    excludeTraitsLabel: L("ExcludeTraitsLabel"),
    chooseLabel: L("ChooseTraitsButton"),
    nameLabel: L("ForceNameLabel"),
    hostilityLabel: L("ForceHostilityLabel"),
    hostilityOptions: { players: L("ForceHostilityPlayers"), all: L("ForceHostilityAll") },
    alliedLabel: L("ForceAllied"),
    retaliationLabel: L("Retaliation"),
    retaliationOptions: {
      force: L("RetaliationForce"),
      attackerOnly: L("RetaliationAttackerOnly"),
      victimOnly: L("RetaliationVictimOnly"),
    },
    shareLabel: L("ForceShareLabel"),
    tierLabel: L("ForceTier"),
    tierOptions: tierNames(),
    levelMinLabel: L("ForceLevelMinLabel"),
    levelMaxLabel: L("ForceLevelMaxLabel"),
    rarityLabel: L("ForceRarityLabel"),
    environmentLabel: game.i18n.localize("PF2EDC.Environment.Label"),
    environmentOptions: environmentLabels(),
    placementLabel: L("ForcePlacementLabel"),
    nearPartyLabel: L("ForceNearParty"),
    removeLabel: L("ForceRemoveButton"),
    toggleAriaLabel: L("ForceToggleAria"),
    // #2208: the Loot section on each force card.
    lootLabels: {
      title: L("ForceLootTitle"), dropHint: L("ForceLootDropHint"), quantity: L("LootQuantity"), remove: L("LootRemove"),
      includeGear: L("LootIncludeGear"), coins: { pp: L("LootPp"), gp: L("LootGp"), sp: L("LootSp"), cp: L("LootCp") },
    },
    regions,
  };
}

/**
 * Generate Encounter dialog width (#2206): two Environment columns, no wrapped
 * label, no horizontal scroll. DERIVED, not measured live (left to the live
 * verifier): longest label "Underground ruin" (16 chars, lang/en.json) at
 * 14 px, estimated 8 px/char = 128 px + 22 px checkbox and gap = 150 px per
 * column; two columns + 12 px gap = 312 px field; the form-group label column
 * is assumed as wide as the field (both flex: 1) = 312 px; + 8 px gap + 32 px
 * content padding + 2 px border = 666 px; smallest multiple of 10 = 670.
 * tests/encounter-forces-dialog.test.mjs recomputes this from the longest label.
 */
export const ENCOUNTER_DIALOG_WIDTH = 670;

/**
 * Window options for the Generate Encounter dialog. Resizable (#1302) so a
 * tall dialog can be reshaped to reach its buttons; the CSS class caps its
 * height to the viewport and scrolls the content.
 */
export function encounterDialogWindow(title) {
  return {
    // `classes` is a top-level ApplicationV2 option; nested under `window` it is
    // silently dropped and the CSS below never matches (#1312).
    classes: ["pf2edc-encounter-dialog"],
    window: { title, resizable: true },
    position: { width: ENCOUNTER_DIALOG_WIDTH },
  };
}

/**
 * #1312: CSS max-height is relative to the viewport, but the dialog is
 * positioned by its top edge, so a dialog that grows after it opened (forces
 * added, scene options shown) extends below the viewport while still being
 * under its max-height: no scrollbar appears and the footer is off-screen.
 * Returns the top and max-height that keep the whole window inside the
 * viewport (top is pulled up when needed, never above `margin`).
 */
export function fitDialogToViewport({ top, height, viewportHeight, margin = 10 }) {
  const maxTop = Math.max(margin, viewportHeight - margin - height);
  const fittedTop = Math.min(Math.max(top, margin), maxTop);
  return { top: fittedTop, maxHeight: Math.max(0, viewportHeight - fittedTop - margin) };
}

function applyViewportFit(dialog) {
  const el = dialog.element;
  if (!el) return;
  el.style.maxHeight = "";
  const rect = el.getBoundingClientRect();
  const { top, maxHeight } = fitDialogToViewport({
    top: rect.top,
    height: rect.height,
    viewportHeight: window.innerHeight,
  });
  el.style.top = `${top}px`;
  el.style.maxHeight = `${maxHeight}px`;
}

/**
 * #1269: what an untouched dialog submits (one default force, Moderate, split
 * budget, no environments, no custom scene) -- built with the submit-time
 * normalizers so the shape is identical. The Agent seat gets this instead of
 * a dialog nobody can answer.
 */
const PREFILL_TIERS = ["trivial", "low", "moderate", "severe", "extreme"];

/**
 * #1719: initial dialog values from a journal-derived `prefill`. Pure. Boss has
 * no field in this dialog, so it is not applied (the GM sees every value here
 * before anything spawns). Without a prefill: the unfilled defaults.
 */
export function prefillInitialState(prefill) {
  const p = prefill && typeof prefill === "object" ? prefill : {};
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  return {
    difficulty: PREFILL_TIERS.includes(p.difficulty) ? p.difficulty : "moderate",
    environments: list(p.environments),
    traits: list(p.traits),
    excludeTraits: list(p.excludeTraits),
    // #1733: the journal Encounter block's pinned creatures (first force) and loot
    pins: normalizePins(p.pins),
    loot: normalizeLoot(p.loot),
  };
}

/** #1719/#1733: the first force of the builder: the prefill's trait filters and, from a journal Encounter block, its pinned creatures. */
export function prefillFirstForce(prefill) {
  const base = defaultForce(0);
  if (!prefill) return base;
  const initial = prefillInitialState(prefill);
  return defaultForce(0, { filters: { ...base.filters, traits: initial.traits, excludeTraits: initial.excludeTraits }, pinned: initial.pins });
}

/**
 * #2406/#2407: the forces after force 1 from a journal Encounter block's `prefill.forces`
 * (`[{ name, hostility, allied, filters: { traits, excludeTraits }, pins }]`), through `defaultForce` so every other field is the
 * builder's default; `allied` is set only when true, as the model stores it. Pure; junk entries are skipped.
 */
export function prefillExtraForces(prefill) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const raw = Array.isArray(prefill?.forces) ? prefill.forces : [];
  const out = [];
  for (const f of raw) {
    const name = typeof f?.name === "string" ? f.name.trim() : "";
    if (!name) continue;
    const base = defaultForce(out.length + 1);
    out.push(
      defaultForce(out.length + 1, {
        name,
        hostility: HOSTILITIES.includes(f.hostility) ? f.hostility : "players",
        filters: { ...base.filters, traits: list(f.filters?.traits), excludeTraits: list(f.filters?.excludeTraits) },
        pinned: normalizePins(f.pins),
        ...(f.allied === true ? { allied: true } : {}),
      }),
    );
  }
  return out;
}

/** #2406: the builder's initial forces: force 1 as today, then the block's extra forces, with the builder's equal shares. */
export function prefillForces(prefill) {
  const first = prefillFirstForce(prefill);
  const extra = prefillExtraForces(prefill);
  if (!extra.length) return [first];
  const shares = equalShares(extra.length + 1);
  return [first, ...extra].map((f, i) => ({ ...f, share: shares[i] }));
}

/** #1719: the small "why these values" hint list; empty when there are no reasons. */
export function prefillReasonsHtml(reasons, { header = "" } = {}) {
  if (!Array.isArray(reasons) || !reasons.length) return "";
  const items = reasons.map((r) => `<li><strong>${esc(r.value)}</strong>: ${esc(r.reason)}</li>`).join("");
  return `<div class="pf2edc-prefill-reasons"><p>${esc(header)}</p><ul>${items}</ul></div>`;
}

export function defaultEncounterResult() {
  return {
    difficulty: "moderate",
    budgetMode: normalizeBudgetMode(undefined),
    environments: [],
    scene: normalizeSceneOptions({}),
    forces: [normalizeForce(defaultForce(0), 0)],
    loot: normalizeLoot(), // #1562: the GM-less seat has no loot list
  };
}

/**
 * The multi-force Generate Encounter dialog. Resolves to
 * { difficulty, environments, scene: { enabled, mapId, start }, forces } or null if cancelled.
 * On the GM-less Agent seat (#1269) it never opens and resolves to `defaultEncounterResult()`.
 */
export async function chooseEncounterForces({ api, scene, partySize = 4, partyLevel = null, prefill = null, reasons = [] } = {}) {
  const result = await seatDialog(() => buildForcesDialogConfig({ api, scene, partySize, partyLevel, prefill, reasons }), {
    autoResult: defaultEncounterResult(),
    title: L("Title"),
    render: (config) => foundry.applications.api.DialogV2.wait(config),
  });
  return result && typeof result === "object" ? result : null;
}

async function buildForcesDialogConfig({ api, scene, partySize, partyLevel, prefill = null, reasons = [] }) {
  const { DialogV2 } = foundry.applications.api;
  const traits = await api.listCreatureTraits();
  const level = partyLevel ?? (await api.partyLevel?.()) ?? 1; // #1222: pinned-creature XP is relative to the party level
  const catalogue = await loadEncounterMaps();
  const withMaps = new Set(environmentsWithMaps(catalogue));
  const noMap = ENVIRONMENTS.filter((e) => !withMaps.has(e));
  const regions = Array.from(scene?.regions ?? []).map((r) => ({ id: r.id, name: r.name }));
  const initial = prefillInitialState(prefill);
  let forces = prefillForces(prefill);
  let nextIndex = forces.length;
  const collapsed = new Set(); // #1313: collapsed force ids, per dialog session
  let lootItems = []; // #1562: the GM's dropped loot rows (source doc + quantity), per dialog session
  const forceLootItems = {}; // #2208: each force's dropped loot rows by force id, per dialog session

  const budgetModeHtml = `
    <div class="form-group pf2edc-budget-mode"><label>${L("BudgetMode")}</label>
      <label><input type="radio" name="budgetMode" value="split" checked /> ${L("BudgetModeSplit")}</label>
      <label><input type="radio" name="budgetMode" value="perForce" /> ${L("BudgetModePerForce")}</label>
    </div>`;

  const difficultyHtml = `
    <label class="pf2edc-difficulty-field">
      ${L("DifficultyLabel")}
      <select name="difficulty">
        ${[["trivial", "Trivial"], ["low", "Low"], ["moderate", "Moderate"], ["severe", "Severe"], ["extreme", "Extreme"]]
          .map(([v, k]) => `<option value="${v}"${v === initial.difficulty ? " selected" : ""}>${L(`Difficulty.${k}`)}</option>`)
          .join("\n        ")}
      </select>
    </label>`;

  const environmentHtml = `
    <div class="form-group"><label>${game.i18n.localize("PF2EDC.Environment.Label")}</label>
      ${environmentCheckboxesHtml({ name: "environment", selected: initial.environments, labels: environmentLabels() })}</div>
    <label><input type="checkbox" name="sceneEnabled" /> ${L("CustomSceneLabel")}</label>
    <div class="pf2edc-scene-options" style="display:none">
      <label>${L("SceneLabel")}
        <select name="sceneMap">
          <option value="" selected>${L("SceneUseEnvironment")}</option>
          ${catalogue.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join("")}
        </select>
      </label>
      <label>${L("StartLabel")}
        <select name="sceneStart">
          <option value="manual" selected>${L("StartManual")}</option>
          <option value="auto">${L("StartAuto")}</option>
        </select>
      </label>
    </div>
    <p class="pf2edc-scene-warning"></p>`;

  const readScene = (root) =>
    normalizeSceneOptions({
      enabled: root.querySelector('[name="sceneEnabled"]')?.checked,
      mapId: root.querySelector('[name="sceneMap"]')?.value,
      start: root.querySelector('[name="sceneStart"]')?.value,
    });

  return {
    ...encounterDialogWindow(L("Title")),
    content: `<form>${prefillReasonsHtml(reasons, { header: game.i18n.localize("PF2EDC.JournalEncounter.ReasonsHeader") })}${budgetModeHtml}${difficultyHtml}${environmentHtml}
      <div class="pf2edc-loot-host"></div>
      <div class="pf2edc-presets-host"></div><p class="pf2edc-presets-note"></p>
      <button type="button" class="pf2edc-force-collapse-all"></button>
      <div class="pf2edc-forces"></div>
      <button type="button" class="pf2edc-force-add">${L("ForceAddButton")}</button>
      <p class="pf2edc-force-budget"></p><div class="pf2edc-force-budget-table"></div><p class="pf2edc-force-pin-budget"></p></form>`,
    render: (_event, dialog) => {
      const root = dialog.element;
      const list = root.querySelector(".pf2edc-forces");
      const budgetEl = root.querySelector(".pf2edc-force-budget");
      const budgetTableEl = root.querySelector(".pf2edc-force-budget-table");
      const pinBudgetEl = root.querySelector(".pf2edc-force-pin-budget");
      const touched = new Set(); // #1226: force ids whose tier the GM chose by hand
      const overallTier = () => root.querySelector('[name="difficulty"]')?.value ?? "moderate";
      const generate = root.querySelector('button[data-action="generate"]');

      // #1562: the Loot section. Rows live in `lootItems`; coins and the checkbox are read from the form, so a
      // re-render keeps what the GM typed.
      const lootHost = root.querySelector(".pf2edc-loot-host");
      const lootLabels = {
        title: L("LootTitle"), dropHint: L("LootDropHint"), quantity: L("LootQuantity"), remove: L("LootRemove"),
        includeGear: L("LootIncludeGear"), coins: { pp: L("LootPp"), gp: L("LootGp"), sp: L("LootSp"), cp: L("LootCp") },
      };
      const renderLoot = (loot) => {
        lootItems = loot.items;
        lootHost.innerHTML = lootSectionHtml({ loot, labels: lootLabels });
        // #1562: the whole Loot box is the drop zone (a drop on the list, a coin field or the box itself used to be ignored).
        wireLootDropZone(lootHost.querySelector(".pf2edc-loot"), async (ev) => {
          // Foundry 14 (confirmed on 14.371): TextEditor.implementation.getDragEventData(event) parses the drop to { type, uuid }.
          let data = null;
          try {
            data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
          } catch {
            data = null;
          }
          const row = await lootRowFromDrop(data, (uuid) => fromUuid(uuid));
          if (!row) {
            ui.notifications.warn(L("LootDropIgnored"));
            return;
          }
          renderLoot(addLootItem(readLootFromForm(root, lootItems), row.source, 1));
        });
        lootHost.querySelectorAll(".pf2edc-loot-remove").forEach((b) =>
          b.addEventListener("click", () => {
            const cur = readLootFromForm(root, lootItems);
            const at = Number(b.dataset.lootIndex);
            renderLoot({ ...cur, items: cur.items.filter((_, i) => i !== at) });
          }),
        );
        lootHost.querySelectorAll('input[name^="lootQty"]').forEach((el) =>
          el.addEventListener("change", () => {
            lootItems = readLootFromForm(root, lootItems).items;
          }),
        );
        applyViewportFit(dialog);
      };
      renderLoot(initial.loot); // #1733: empty unless the journal Encounter block gave loot

      const refreshBudget = () => {
        const current = readForcesFromForm(root, forceLootItems);
        const mode = readBudgetMode(root);
        const perForce = mode === "perForce";
        const shares = current.map((f) => f.share);
        const shareCheck = validateShares(shares);
        const { total } = shareCheck;
        // #1226: in perForce mode the (hidden) shares never block; caps are the tier budgets.
        const ok = perForce || shareCheck.ok;
        const tier = overallTier();
        const parts = perForce
          ? perForceCaps(current.map((f) => f.tier), partySize)
          : splitBudget(xpBudget(tier, partySize), shares);
        if (perForce) {
          budgetEl.textContent = "";
          budgetTableEl.innerHTML = budgetTableHtml(
            budgetTableModel({ forces: current, partySize, mode, difficulty: tier }),
            {
              combinedLabel: L("BudgetCombined"),
              xpLabel: "XP",
              tierNames: tierNames(),
              underText: L("BudgetUnderTrivial"),
              beyondText: (n) => game.i18n.format("PF2EDC.Encounter.BudgetBeyondExtreme", { n }),
              beyondN: xpBudget("extreme", partySize),
            },
          );
        } else {
          budgetTableEl.innerHTML = "";
          budgetEl.textContent = ok
            ? `${L("ForceBudgetLabel")}: ${xpBudget(tier, partySize)} XP (${parts.join(" / ")})`
            : game.i18n.format("PF2EDC.Encounter.ForceSharesInvalid", { total });
        }
        // #1222: per-force pinned XP and the filler budget left; over-budget only warns.
        pinBudgetEl.textContent = ok
          ? current
              .map((f, idx) => ({ f, idx, line: forceBudgetLine({ force: f, cap: parts[idx], partyLevel: level }) }))
              .filter(({ f }) => f.pinned.length)
              .map(({ f, idx, line }) =>
                game.i18n.format(line.over ? "PF2EDC.Encounter.PinOverBudget" : "PF2EDC.Encounter.PinFillerBudget", {
                  name: f.name || `#${idx + 1}`,
                  xp: line.pinnedXp,
                  cap: parts[idx],
                  filler: line.fillerXp,
                }),
              )
              .join(" ")
          : "";
        const scene = readScene(root);
        root.querySelector(".pf2edc-scene-options").style.display = scene.enabled ? "" : "none";
        root.querySelectorAll('input[name="environment"]').forEach((el) => {
          el.disabled = scene.enabled && noMap.includes(el.value);
          if (el.disabled) el.checked = false;
        });
        const sceneCheck = validateSceneChoice({ scene, environments: readEnvironmentChecks(root, "environment") });
        root.querySelector(".pf2edc-scene-warning").textContent = sceneCheck.ok ? "" : L("SceneNeedsEnvironment");
        if (generate) generate.disabled = !canGenerate({ mode, sharesOk: shareCheck.ok, sceneOk: sceneCheck.ok });
        applyViewportFit(dialog);
      };

      const fieldsets = () => Array.from(list.querySelectorAll("fieldset[data-force]"));
      const collapseAllBtn = root.querySelector(".pf2edc-force-collapse-all");
      const refreshCollapseAll = () => {
        const ids = fieldsets().map((fs) => fs.dataset.force);
        collapseAllBtn.textContent = allCollapsed(ids, collapsed) ? L("ForceExpandAll") : L("ForceCollapseAll");
      };
      const applyCollapsed = (fs, isCollapsed) => {
        fs.classList.toggle("pf2edc-force-collapsed", isCollapsed);
        const btn = fs.querySelector(".pf2edc-force-toggle");
        btn.setAttribute("aria-expanded", String(!isCollapsed));
        fs.querySelector(".pf2edc-force-chevron").textContent = isCollapsed ? "▸" : "▾";
      };
      const refreshSummary = (fs) => {
        if (!fs) return;
        const q = (suffix) => fs.querySelector(`[name$="${suffix}"]`)?.value ?? "";
        const name = q("-name").trim();
        fs.querySelector(".pf2edc-force-name").textContent = name || `#${fieldsets().indexOf(fs) + 1}`;
        fs.querySelector(".pf2edc-force-summary").textContent = forceSummaryText(
          { hostility: q("-hostility"), share: q("-share"), pinned: readPinsFromForm(fs) },
          { hostilityOptions: sectionLabels(regions, level).hostilityOptions, pinnedSummary: L("PinnedSummary") },
        );
      };

      // #1222: re-render just one force's pin group (never the whole list, so
      // other fields keep their unsaved edits) and re-wire its controls.
      const rerenderPins = (fs, pinned) => {
        const id = fs.dataset.force;
        const group = fs.querySelector(".pf2edc-force-pins-group");
        const tmp = document.createElement("div");
        tmp.innerHTML = pinGroupHtml({ id, pinned }, sectionLabels(regions, level));
        group.replaceWith(tmp.firstElementChild);
        wirePins(fs);
        refreshSummary(fs);
        refreshBudget();
      };
      function wirePins(fs) {
        fs.querySelectorAll(".pf2edc-pin-remove").forEach((b) =>
          b.addEventListener("click", () => {
            const row = b.closest("li[data-pin-index]");
            const pos = Array.from(fs.querySelectorAll("li[data-pin-index]")).indexOf(row);
            rerenderPins(fs, readPinsFromForm(fs).filter((_, i) => i !== pos));
          }),
        );
        fs.querySelector(".pf2edc-pin-pick")?.addEventListener("click", async () => {
          const entry = await pickCreature({ api, traits });
          if (!entry) return; // cancelled or a failed search: pins stay as they were
          rerenderPins(fs, addPin(readPinsFromForm(fs), entry));
        });
        fs.querySelectorAll('.pf2edc-force-pins input[type="number"]').forEach((el) =>
          el.addEventListener("input", () => {
            refreshSummary(fs);
            refreshBudget();
          }),
        );
      }

      const renderList = () => {
        list.innerHTML = forces
          .map((f, i) => forceSectionHtml(f, i, { ...sectionLabels(regions, level), collapsed: collapsed.has(f.id), tierTouched: touched.has(f.id) }))
          .join("");
        wireTraitPickerButtons(list, traits);
        list.querySelectorAll(".pf2edc-force-remove").forEach((b) =>
          b.addEventListener("click", () => {
            forces = readForcesFromForm(root, forceLootItems).filter((f) => f.id !== b.dataset.force);
            collapsed.delete(b.dataset.force);
            renderList();
          }),
        );
        list.querySelectorAll(".pf2edc-force-toggle").forEach((btn) =>
          btn.addEventListener("click", () => {
            const fs = btn.closest("fieldset[data-force]");
            applyCollapsed(fs, toggleCollapsed(collapsed, btn.dataset.force));
            refreshSummary(fs);
            refreshCollapseAll();
            applyViewportFit(dialog); // #1312: re-fit after the dialog height changes
          }),
        );
        list.querySelectorAll("input, select").forEach((el) =>
          el.addEventListener("input", () => {
            refreshSummary(el.closest("fieldset[data-force]"));
            refreshBudget();
          }),
        );
        list.querySelectorAll('select[name$="-tier"]').forEach((el) =>
          el.addEventListener("change", () => {
            el.dataset.tierTouched = "true";
            touched.add(el.closest("fieldset[data-force]").dataset.force);
          }),
        );
        list.querySelectorAll("fieldset[data-force]").forEach(wirePins);
        // #2208: each force card's own Loot section (rows kept in forceLootItems, read back by readForcesFromForm).
        const forceLootOpts = {
          labels: sectionLabels(regions, level).lootLabels,
          itemsByForce: forceLootItems,
          resolve: (uuid) => fromUuid(uuid),
          getDropData: (ev) => {
            try {
              return foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
            } catch {
              return null;
            }
          },
          warn: () => ui.notifications.warn(L("LootDropIgnored")),
          onChange: () => applyViewportFit(dialog),
        };
        list.querySelectorAll("fieldset[data-force]").forEach((fs) => {
          forceLootItems[fs.dataset.force] = forces.find((f) => f.id === fs.dataset.force)?.loot?.items ?? [];
          wireForceLoot(fs, forceLootOpts);
        });
        refreshCollapseAll();
        refreshBudget();
      };

      root.querySelector(".pf2edc-force-add").addEventListener("click", () => {
        forces = readForcesFromForm(root, forceLootItems);
        const shares = equalShares(forces.length + 1);
        forces = forces.map((f, i) => ({ ...f, share: shares[i] }));
        forces.push(defaultForce(nextIndex++, { share: shares[forces.length], tier: overallTier() }));
        renderList();
      });
      collapseAllBtn.addEventListener("click", () => {
        const fsets = fieldsets();
        const ids = fsets.map((fs) => fs.dataset.force);
        const value = !allCollapsed(ids, collapsed);
        setAllCollapsed(ids, collapsed, value);
        fsets.forEach((fs) => {
          applyCollapsed(fs, value);
          refreshSummary(fs);
        });
        refreshCollapseAll();
        applyViewportFit(dialog);
      });
      root.querySelector('[name="difficulty"]').addEventListener("change", refreshBudget);
      root.querySelectorAll('input[name="budgetMode"]').forEach((el) =>
        el.addEventListener("change", () => {
          applyBudgetMode(root, readBudgetMode(root), { difficulty: overallTier() });
          refreshBudget();
        }),
      );
      applyBudgetMode(root, "split", { difficulty: overallTier() });
      root
        .querySelectorAll('input[name="environment"], [name="sceneEnabled"], [name="sceneMap"], [name="sceneStart"]')
        .forEach((el) => el.addEventListener("change", refreshBudget));
      // #1223: presets row (GM only; nothing is rendered or wired for players).
      const presetsHost = root.querySelector(".pf2edc-presets-host");
      const presetsNote = root.querySelector(".pf2edc-presets-note");
      if (game.user?.isGM) {
        let library = readLibrary(game.settings.get(MODULE_ID, FORCE_PRESETS_SETTING));
        let selectedId = library.presets[0]?.id ?? "";
        const pl = (k) => game.i18n.localize(`PF2EDC.Encounter.Presets.${k}`);
        const pf = (k, data) => game.i18n.format(`PF2EDC.Encounter.Presets.${k}`, data);
        const presetLabels = {
          presets: pl("Label"), load: pl("Load"), add: pl("Add"), saveAs: pl("SaveAs"), rename: pl("Rename"), remove: pl("Delete"),
          namePrompt: pl("NamePrompt"), nameExists: pl("NameExists"), nameInvalid: pl("NameInvalid"), saveFailed: pl("SaveFailed"),
          saved: pl("Saved"), addNote: pl("AddNote"),
          overwriteConfirm: (name) => pf("OverwriteConfirm", { name }),
          deleteConfirm: (name) => pf("DeleteConfirm", { name }),
          loadConfirm: (name) => pf("LoadConfirm", { name }),
        };
        const actions = createPresetActions({
          getLibrary: () => library,
          setLibrary: async (next) => {
            await game.settings.set(MODULE_ID, FORCE_PRESETS_SETTING, next);
            library = next;
          },
          // #1269: these open only inside the forces dialog (never rendered on the Agent seat); still gated
          // so no DialogV2 opens unguarded -- decline (null / false) if one ever did.
          prompt: async (title, value) =>
            seatDialog(
              {
                window: { title },
                content: `<input type="text" name="presetName" value="${esc(value)}" autofocus />`,
                ok: { label: "OK", callback: (_e, button) => button.form.elements.presetName.value },
                rejectClose: false,
              },
              { autoResult: null, render: (config) => DialogV2.prompt(config) },
            ),
          confirm: async (text) =>
            seatDialog(
              { window: { title: pl("Label") }, content: `<p>${esc(text)}</p>`, rejectClose: false },
              { autoResult: false, render: (config) => DialogV2.confirm(config) },
            ),
          notify: ui.notifications,
          readForms: () => readForcesFromForm(root, forceLootItems),
          labels: presetLabels,
        });
        const renderPresets = () => {
          presetsHost.innerHTML = presetsRowHtml({ library, labels: presetLabels, isGM: true, selectedId });
          presetsHost.querySelector('[name="presetId"]')?.addEventListener("change", (e) => (selectedId = e.target.value));
          presetsHost.querySelectorAll("[data-preset-action]").forEach((b) =>
            b.addEventListener("click", async () => {
              const id = presetsHost.querySelector('[name="presetId"]')?.value ?? "";
              const run = { load: "load", add: "add", saveAs: "saveAs", rename: "rename", delete: "remove" }[b.dataset.presetAction];
              const r = await actions[run](id);
              if (!r) return;
              if (r.selectedId !== undefined) selectedId = r.selectedId || library.presets[0]?.id || "";
              else selectedId = id;
              if (r.forces) {
                forces = r.forces;
                nextIndex = forces.length;
                collapsed.clear();
                renderList();
              }
              presetsNote.textContent = r.note ?? "";
              renderPresets();
            }),
          );
        };
        renderPresets();
      }
      renderList();
    },
    buttons: [
      {
        action: "generate",
        label: L("GenerateButton"),
        default: true,
        callback: (_event, _button, dialog) => encounterResult(dialog.element, readScene(dialog.element), lootItems, forceLootItems),
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  };
}
