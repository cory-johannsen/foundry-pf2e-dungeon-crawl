/**
 * #963: patches the baked degree-of-success markup in a PF2e check message's
 * `flavor` HTML. Read from the installed system (pf2e 8.5.0): the flavor holds
 * `target-dc-result.hbs` -- `<div class="target-dc">..</div><div class="result
 * degree-of-success">{{{result.markup}}}</div>` -- where the result markup
 * wraps the degree label in elements carrying one of the four degree class
 * tokens (`criticalFailure`/`failure`/`success`/`criticalSuccess`), plus an
 * `offset` element ("by N") that is NOT touched. Uses DOM parsing and only
 * ever edits inside `.result.degree-of-success`, so the DC label sibling is
 * never changed. Returns the input unchanged when nothing matches.
 */
export const DEGREE_CLASSES = Object.freeze(["criticalFailure", "failure", "success", "criticalSuccess"]);

/** English attack-roll labels (`PF2E.Check.Result.Degree.Attack.*`). */
const DEFAULT_LABELS = Object.freeze({
  criticalFailure: "Critical Miss",
  failure: "Miss",
  success: "Hit",
  criticalSuccess: "Critical Hit",
});

/** #1392: English check/save labels (`PF2E.Check.Result.Degree.Check.*`), used for a save card. */
export const CHECK_DEGREE_LABELS = Object.freeze({
  criticalFailure: "Critical Failure",
  failure: "Failure",
  success: "Success",
  criticalSuccess: "Critical Success",
});

export function patchDegreeInFlavor(flavorHtml, newDegree, labels = DEFAULT_LABELS) {
  try {
    if (typeof flavorHtml !== "string" || !DEGREE_CLASSES.includes(newDegree)) return flavorHtml;
    const doc = new DOMParser().parseFromString(`<div id="root">${flavorHtml}</div>`, "text/html");
    const result = doc.querySelector(".result.degree-of-success");
    if (!result) return flavorHtml;
    const selector = DEGREE_CLASSES.map((c) => `.${c}`).join(",");
    const targets = Array.from(result.querySelectorAll(selector));
    if (!targets.length) return flavorHtml;
    for (const el of targets) {
      for (const cls of DEGREE_CLASSES) el.classList.remove(cls);
      el.classList.add(newDegree);
      el.textContent = labels[newDegree] ?? DEFAULT_LABELS[newDegree];
    }
    return doc.getElementById("root").innerHTML;
  } catch {
    return flavorHtml;
  }
}
