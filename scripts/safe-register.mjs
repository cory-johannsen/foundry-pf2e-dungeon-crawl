/** #1568: runs one top-level registration so that a throw cannot abort module
 * evaluation and silently skip every registration after it. The failure is
 * logged with the registration's name and evaluation continues. */
export function safeRegister(name, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #1568: registering ${name} failed; continuing:`, err);
    return undefined;
  }
}

// #2064 live check: throwaway change to trigger the version check; this PR is closed unmerged.
