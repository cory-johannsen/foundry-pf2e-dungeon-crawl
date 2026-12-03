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
import { splitBudget, validateShares } from "./force-budget.mjs";
import { xpBudget } from "./encounter-roster.mjs";
import { ENVIRONMENTS, normalizeEnvironmentList } from "./environments.mjs";
import { environmentsWithMaps } from "./encounter-maps.mjs";
import { loadEncounterMaps } from "./data-loader.mjs";
import { normalizePins } from "./encounter-pins.mjs";

const HOSTILITIES = ["players", "all"];
const RARITIES = ["", "common", "uncommon", "rare", "unique"];

export function defaultForce(index, overrides = {}) {
  return {
    id: `f${index + 1}`,
    name: "",
    hostility: "players",
    share: 100,
    filters: {
      traits: [],
      excludeTraits: [],
      levelOffsetMin: null,
      levelOffsetMax: null,
      rarity: "",
      environments: [],
    },
    placement: { mode: "nearParty" },
    pinned: [],
    ...overrides,
  };
}

export function equalShares(n) {
  if (!(n > 0)) return [];
  const base = Math.floor(100 / n);
  const shares = Array(n).fill(base);
  shares[0] += 100 - base * n;
  return shares;
}

function offset(v) {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function normalizeForce(raw = {}, index = 0) {
  const f = raw.filters ?? {};
  return {
    id: raw.id ?? `f${index + 1}`,
    name: String(raw.name ?? "").trim(),
    hostility: HOSTILITIES.includes(raw.hostility) ? raw.hostility : "players",
    share: Number(raw.share),
    filters: {
      traits: f.traits ?? [],
      excludeTraits: f.excludeTraits ?? [],
      levelOffsetMin: offset(f.levelOffsetMin),
      levelOffsetMax: offset(f.levelOffsetMax),
      rarity: RARITIES.includes(f.rarity) ? f.rarity : "",
      environments: normalizeEnvironmentList(f.environments) ?? [],
    },
    placement: { mode: raw.placement?.mode || "nearParty" },
    pinned: normalizePins(raw.pinned),
  };
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function options(values, selected, labels = {}) {
  return values
    .map((v) => `<option value="${v}"${v === selected ? " selected" : ""}>${labels[v] ?? (v || "—")}</option>`)
    .join("");
}

/**
 * One checkbox per Environment in ENVIRONMENTS order (#1296). `disabled` is a
 * Set of environments that cannot be ticked.
 */
export function environmentCheckboxesHtml({ name, selected = [], labels = {}, disabled = new Set() } = {}) {
  const sel = new Set(selected ?? []);
  return ENVIRONMENTS.map(
    (e) =>
      `<label class="pf2edc-env-check"><input type="checkbox" name="${name}" value="${e}"${sel.has(e) ? " checked" : ""}${disabled?.has(e) ? " disabled" : ""} /> ${labels[e] ?? e}</label>`,
  ).join("");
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
  return `${label} · ${force.share}%`;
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

/** `labels` are pre-localized by the caller so this stays pure. */
export function forceSectionHtml(force, index, labels = {}) {
  const {
    traitsLabel = "Traits to favor",
    excludeTraitsLabel = "Traits to exclude",
    chooseLabel = "Choose traits…",
    nameLabel = "Force name",
    hostilityLabel = "Hostile to",
    hostilityOptions = { players: "Party only", all: "Everyone" },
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
      <div class="form-group"><label>${shareLabel}</label><input type="number" min="1" max="100" step="1" name="force-${id}-share" value="${force.share}" /></div>
      ${traitFieldHtml({ name: `traits-${id}`, label: traitsLabel, buttonLabel: chooseLabel, selected: f.traits ?? [] })}
      ${traitFieldHtml({ name: `excludeTraits-${id}`, label: excludeTraitsLabel, buttonLabel: chooseLabel, selected: f.excludeTraits ?? [] })}
      <div class="form-group"><label>${levelMinLabel}</label><input type="number" step="1" name="force-${id}-levelMin" value="${f.levelOffsetMin ?? ""}" /></div>
      <div class="form-group"><label>${levelMaxLabel}</label><input type="number" step="1" name="force-${id}-levelMax" value="${f.levelOffsetMax ?? ""}" /></div>
      <div class="form-group"><label>${rarityLabel}</label><select name="force-${id}-rarity">${options(RARITIES, f.rarity ?? "")}</select></div>
      <div class="form-group"><label>${environmentLabel}</label>${environmentCheckboxesHtml({ name: `force-${id}-environments`, selected: f.environments ?? [], labels: environmentOptions })}</div>
      <div class="form-group"><label>${placementLabel}</label><select name="force-${id}-placement">${placementOptions}</select></div>
      </div>
    </fieldset>`;
}

export function readForcesFromForm(root) {
  const val = (name) => root.querySelector(`[name="${name}"]`)?.value ?? "";
  return Array.from(root.querySelectorAll("fieldset[data-force]")).map((fs, i) => {
    const id = fs.dataset.force;
    return normalizeForce(
      {
        id,
        name: val(`force-${id}-name`),
        hostility: val(`force-${id}-hostility`),
        share: val(`force-${id}-share`),
        filters: {
          traits: readTraitField(root, `traits-${id}`),
          excludeTraits: readTraitField(root, `excludeTraits-${id}`),
          levelOffsetMin: val(`force-${id}-levelMin`),
          levelOffsetMax: val(`force-${id}-levelMax`),
          rarity: val(`force-${id}-rarity`),
          environments: readEnvironmentChecks(root, `force-${id}-environments`),
        },
        placement: { mode: val(`force-${id}-placement`) },
      },
      i,
    );
  });
}

const L = (k) => game.i18n.localize(`PF2EDC.Encounter.${k}`);

function environmentLabels() {
  return Object.fromEntries(
    ENVIRONMENTS.map((e) => [e, game.i18n.localize(`PF2EDC.Environment.${e}`)]),
  );
}

function sectionLabels(regions) {
  return {
    traitsLabel: L("ThemeLabel"),
    excludeTraitsLabel: L("ExcludeTraitsLabel"),
    chooseLabel: L("ChooseTraitsButton"),
    nameLabel: L("ForceNameLabel"),
    hostilityLabel: L("ForceHostilityLabel"),
    hostilityOptions: { players: L("ForceHostilityPlayers"), all: L("ForceHostilityAll") },
    shareLabel: L("ForceShareLabel"),
    levelMinLabel: L("ForceLevelMinLabel"),
    levelMaxLabel: L("ForceLevelMaxLabel"),
    rarityLabel: L("ForceRarityLabel"),
    environmentLabel: game.i18n.localize("PF2EDC.Environment.Label"),
    environmentOptions: environmentLabels(),
    placementLabel: L("ForcePlacementLabel"),
    nearPartyLabel: L("ForceNearParty"),
    removeLabel: L("ForceRemoveButton"),
    toggleAriaLabel: L("ForceToggleAria"),
    regions,
  };
}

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
    position: { width: 520 },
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
 * The multi-force Generate Encounter dialog. Resolves to
 * { difficulty, environments, scene: { enabled, mapId, start }, forces } or null if cancelled.
 */
export async function chooseEncounterForces({ api, scene, partySize = 4 } = {}) {
  const { DialogV2 } = foundry.applications.api;
  const traits = await api.listCreatureTraits();
  const catalogue = await loadEncounterMaps();
  const withMaps = new Set(environmentsWithMaps(catalogue));
  const noMap = ENVIRONMENTS.filter((e) => !withMaps.has(e));
  const regions = Array.from(scene?.regions ?? []).map((r) => ({ id: r.id, name: r.name }));
  let forces = [defaultForce(0)];
  let nextIndex = 1;
  const collapsed = new Set(); // #1313: collapsed force ids, per dialog session

  const difficultyHtml = `
    <label>
      ${L("DifficultyLabel")}
      <select name="difficulty">
        <option value="trivial">${L("Difficulty.Trivial")}</option>
        <option value="low">${L("Difficulty.Low")}</option>
        <option value="moderate" selected>${L("Difficulty.Moderate")}</option>
        <option value="severe">${L("Difficulty.Severe")}</option>
        <option value="extreme">${L("Difficulty.Extreme")}</option>
      </select>
    </label>`;

  const environmentHtml = `
    <div class="form-group"><label>${game.i18n.localize("PF2EDC.Environment.Label")}</label>
      ${environmentCheckboxesHtml({ name: "environment", selected: [], labels: environmentLabels() })}</div>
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

  return DialogV2.wait({
    ...encounterDialogWindow(L("Title")),
    content: `<form>${difficultyHtml}${environmentHtml}
      <button type="button" class="pf2edc-force-collapse-all"></button>
      <div class="pf2edc-forces"></div>
      <button type="button" class="pf2edc-force-add">${L("ForceAddButton")}</button>
      <p class="pf2edc-force-budget"></p></form>`,
    render: (_event, dialog) => {
      const root = dialog.element;
      const list = root.querySelector(".pf2edc-forces");
      const budgetEl = root.querySelector(".pf2edc-force-budget");
      const generate = root.querySelector('button[data-action="generate"]');

      const refreshBudget = () => {
        const current = readForcesFromForm(root);
        const shares = current.map((f) => f.share);
        const { ok, total } = validateShares(shares);
        const tier = root.querySelector('[name="difficulty"]')?.value ?? "moderate";
        const parts = splitBudget(xpBudget(tier, partySize), shares);
        budgetEl.textContent = ok
          ? `${L("ForceBudgetLabel")}: ${xpBudget(tier, partySize)} XP (${parts.join(" / ")})`
          : game.i18n.format("PF2EDC.Encounter.ForceSharesInvalid", { total });
        const scene = readScene(root);
        root.querySelector(".pf2edc-scene-options").style.display = scene.enabled ? "" : "none";
        root.querySelectorAll('input[name="environment"]').forEach((el) => {
          el.disabled = scene.enabled && noMap.includes(el.value);
          if (el.disabled) el.checked = false;
        });
        const sceneCheck = validateSceneChoice({ scene, environments: readEnvironmentChecks(root, "environment") });
        root.querySelector(".pf2edc-scene-warning").textContent = sceneCheck.ok ? "" : L("SceneNeedsEnvironment");
        if (generate) generate.disabled = !ok || !sceneCheck.ok;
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
          { hostility: q("-hostility"), share: q("-share") },
          { hostilityOptions: sectionLabels(regions).hostilityOptions },
        );
      };

      const renderList = () => {
        list.innerHTML = forces
          .map((f, i) => forceSectionHtml(f, i, { ...sectionLabels(regions), collapsed: collapsed.has(f.id) }))
          .join("");
        wireTraitPickerButtons(list, traits);
        list.querySelectorAll(".pf2edc-force-remove").forEach((b) =>
          b.addEventListener("click", () => {
            forces = readForcesFromForm(root).filter((f) => f.id !== b.dataset.force);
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
        refreshCollapseAll();
        refreshBudget();
      };

      root.querySelector(".pf2edc-force-add").addEventListener("click", () => {
        forces = readForcesFromForm(root);
        const shares = equalShares(forces.length + 1);
        forces = forces.map((f, i) => ({ ...f, share: shares[i] }));
        forces.push(defaultForce(nextIndex++, { share: shares[forces.length] }));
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
      root
        .querySelectorAll('input[name="environment"], [name="sceneEnabled"], [name="sceneMap"], [name="sceneStart"]')
        .forEach((el) => el.addEventListener("change", refreshBudget));
      renderList();
    },
    buttons: [
      {
        action: "generate",
        label: L("GenerateButton"),
        default: true,
        callback: (_event, _button, dialog) => ({
          difficulty: dialog.element.querySelector('[name="difficulty"]')?.value ?? "moderate",
          environments: readEnvironmentChecks(dialog.element, "environment"),
          scene: readScene(dialog.element),
          forces: readForcesFromForm(dialog.element),
        }),
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  }).then((r) => (r && typeof r === "object" ? r : null));
}
