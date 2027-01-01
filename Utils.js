// The panel's shared logic: charge-type state and the row-focus walk.
//
// A charge type is the battery's active charging behaviour, one name from the
// power-supply class `charge_types` attribute - a root-owned sysfs file the
// helper in bin/ is the only thing that touches. The helper hands back its
// `list` output: one type per line, the active one in [brackets], or one of
// the failure words below. Everything here is pure and testable on any
// machine.

// What `list` prints on failure. "not-installed" comes from the panel's own
// wrapper, the other two from the helper.
var NOT_INSTALLED = "not-installed"
var UNSUPPORTED = "unsupported"
var UNKNOWN = "unknown"

// pkexec's exit code when the auth dialog was dismissed. The one non-zero exit
// that is not a failure.
var DISMISSED = 126

// The charge type the kernel spells for conservation: it stops charging early,
// at a firmware-defined cap, so the ceiling readout can hedge a typical value.
var LONG_LIFE = "Long_Life"

// Whether a write that did not succeed is worth telling the user about. 126 is
// a dismissal, not a fault: nobody typed a password on purpose, so announcing
// it would be scolding someone. Any other non-zero exit is worth a word, because
// the toggle looked like it worked and did not - and nothing is announced without
// stderr text to pass on.
function shouldNotify(exitCode, errors) {
  var code = Number(exitCode)
  if (code === 0) return false
  if (code === DISMISSED) return false

  var lines = Array.isArray(errors) ? errors : []
  return lines.some(function (line) {
    return String(line || "").trim().length > 0
  })
}

// Everything the panel needs to know, from the helper's `list` output.
//
// The three flags step down a ladder of confidence: `installed` is false for
// empty output or the wrapper's "not-installed" (a helper that was never
// installed is a setup step worth mentioning); `supported` is false for
// "unsupported" (a machine without the attribute is not broken); `known` is
// false for "unknown", or for a list that names no active entry. Unreadable
// states give a null `activeType`, deliberately not a guess: acting on a type
// nobody read would be inventing hardware.
//
// `options` is the listed names with brackets stripped, in list order; the
// bracketed entry is the active type.
function parseChargeTypes(raw) {
  var text = String(raw === null || raw === undefined ? "" : raw).trim()

  if (text === "" || text === NOT_INSTALLED) {
    return { installed: false, supported: false, known: false, activeType: null, options: [] }
  }
  if (text === UNSUPPORTED) {
    return { installed: true, supported: false, known: false, activeType: null, options: [] }
  }
  if (text === UNKNOWN) {
    return { installed: true, supported: true, known: false, activeType: null, options: [] }
  }

  // The list: one type per line from the helper, so split on any whitespace
  // and drop the empties. The kernel spells the active entry [bracketed];
  // brackets are stripped for the options, and the bracketed one is the
  // active type. A list with no bracket at all is unreadable, not "none".
  var entries = text.split(/\s+/).filter(function (entry) { return entry })
  var options = []
  var activeType = null
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i].replace(/^\[/, "").replace(/\]$/, "")
    options.push(name)
    if (entries[i] !== name) activeType = name
  }

  return {
    installed: true,
    supported: true,
    known: activeType !== null,
    activeType: activeType,
    options: options,
  };
}

// The panel-facing form of the same parse: the flags the row and the ceiling
// readout reason about, re-derived from parseChargeTypes so the two can never
// disagree.
function describe(raw) {
  return parseChargeTypes(raw)
}

// Whether a value is one this plugin will ever send to the kernel.
//
// Membership in the battery's own list, with the space/underscore duality the
// kernel accepts collapsed: "Long Life" and "Long_Life" are the same choice,
// so both are checked against the listed names the same way. This runs before
// pkexec is invoked, so the helper's own check is a second line of defence
// rather than the only one.
function isAcceptedValue(value, options) {
  var wanted = normalizeChargeType(value)
  if (wanted === "") return false

  var list = Array.isArray(options) ? options : []
  for (var i = 0; i < list.length; i++) {
    if (normalizeChargeType(list[i]) === wanted) return true
  }
  return false
}

// The one spelling a charge type compares as: whitespace becomes underscores
// and the edges are trimmed, mirroring the helper's write-side normalisation
// so the two sides of the pkexec boundary agree.
function normalizeChargeType(value) {
  var text = String(value === null || value === undefined ? "" : value)
  text = text.replace(/[\s]/g, "_")
  while (text.charAt(0) === "_") text = text.slice(1)
  while (text.charAt(text.length - 1) === "_") text = text.slice(0, -1)
  return text
}

// The panel's cursor walk over the rows in display order. `rows` is the list
// of available row names the panel shows, in display order: "limit", "topup",
// "profile", "charge". An empty or unknown focusRow means the cursor is
// unarmed. Vertical moves walk the available rows without wrapping; horizontal
// moves only change the profile index (while on the profile row, or arming onto
// it), also clamped without wrapping. From unarmed the first move selects the
// first available row in its direction: down the first row, up the last, and
// left/right the profile row when it is available.
function clampFocusIndex(index, length) {
  if (length <= 0) return 0
  var n = Number(index)
  if (n !== n) return 0
  return Math.max(0, Math.min(length - 1, n))
}

function moveFocus(focusRow, profileIndex, dx, dy, rows, profileCount) {
  var list = Array.isArray(rows) ? rows : []
  var pIdx = clampFocusIndex(profileIndex, profileCount)
  var current = list.indexOf(String(focusRow === null || focusRow === undefined ? "" : focusRow))

  if (current < 0) {
    if (dy > 0 && list.length > 0) return { focusRow: list[0], profileIndex: pIdx }
    if (dy < 0 && list.length > 0) return { focusRow: list[list.length - 1], profileIndex: pIdx }
    if (dx !== 0 && list.length > 0) {
      if (list.indexOf("profile") >= 0) {
        return { focusRow: "profile", profileIndex: clampFocusIndex(pIdx + dx, profileCount) }
      }
      return { focusRow: list[0], profileIndex: pIdx }
    }
    return { focusRow: "", profileIndex: pIdx }
  }

  if (dy !== 0) {
    var next = Math.max(0, Math.min(list.length - 1, current + (dy > 0 ? 1 : -1)))
    return { focusRow: list[next], profileIndex: pIdx }
  }

  if (dx !== 0 && list[current] === "profile") {
    pIdx = clampFocusIndex(pIdx + dx, profileCount)
  }
  return { focusRow: list[current], profileIndex: pIdx }
}

// Whether the charge row should claim the cursor when hovered. Only a row
// that could also be activated by keyboard takes the cursor, or hovering an
// unusable row would strand it there with nothing for Return to do.
function hoverClaimsFocus(available) {
  return available === true
}

// The "Charge limit" row's value. A real upstream threshold wins: the user
// set a limit, it is theirs, whatever the charge type is doing. Else the
// Long Life charge type shows the model-typical ceiling; else the
// not-measurable dash. The tilde is honest: the Long Life ceiling is
// firmware-defined (60-80%), not something we read back.
function ceilingText(threshold, activeType) {
  if (threshold) return String(threshold)
  if (activeType === LONG_LIFE) return "~80%"
  return "-"
}

// The battery service's hourly usage tallies, from its usage.json file. The
// shell's plugin facade does not expose omarchy.battery to third-party
// plugins, so the panel reads the service's state file directly as a fallback.
// Keep the parse forgiving: a missing, empty, or malformed file means no
// history yet, never a crash in the power panel.
function parseUsage(raw) {
  try {
    var parsed = JSON.parse(String(raw === null || raw === undefined ? "" : raw))
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    return {}
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    parseChargeTypes: parseChargeTypes,
    describe: describe,
    isAcceptedValue: isAcceptedValue,
    normalizeChargeType: normalizeChargeType,
    shouldNotify: shouldNotify,
    moveFocus: moveFocus,
    hoverClaimsFocus: hoverClaimsFocus,
    ceilingText: ceilingText,
    parseUsage: parseUsage,
  };
}
