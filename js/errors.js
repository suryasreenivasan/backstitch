// Shared by every stage: one error type that always knows WHERE and suggests WHAT TO TRY.
"use strict";
var Backstitch = window.Backstitch || {};     // start.js or share.js may have made it already

// A span marks a piece of source code: line and col (both start at 1) plus character offsets.
class StitchError extends Error {
  constructor(stage, message, span, hint) {
    super(message);
    this.stage = stage;      // "reading", "grammar", "names" or "running"
    this.span = span;
    this.hint = hint || "";
    this.calls = [];         // for running errors: which functions we were inside
  }
}
Backstitch.StitchError = StitchError;

// The source line with a ^^^^ pointer underneath.
Backstitch.pointer = function (source, span) {
  const text = source.split("\n")[span.line - 1] || "";
  const room = Math.max(1, text.length - span.col + 1);
  const width = Math.min(room, Math.max(1, span.end - span.start));
  const label = String(span.line);
  return `${label} | ${text}\n${" ".repeat(label.length)} | ${" ".repeat(span.col - 1)}${"^".repeat(width)}`;
};

Backstitch.describeError = function (err, source) {
  let out = `Line ${err.span.line}: ${err.message}\n\n${Backstitch.pointer(source, err.span)}`;
  if (err.hint) out += `\n\nTry: ${err.hint}`;
  return out;
};

// How many single-letter edits (including swapping two neighbours) turn a into b?
function editDistance(a, b) {
  const d = [];
  for (let i = 0; i <= a.length; i++) {
    d.push([i]);
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) { d[0][j] = j; continue; }
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

// The closest known word, for "did you mean ...?". Returns null when nothing is close.
Backstitch.closest = function (word, candidates) {
  const allowed = word.length <= 3 ? 1 : 2;
  let best = null, bestDistance = allowed + 1;
  for (const c of candidates) {
    if (Math.abs(c.length - word.length) > allowed) continue;
    const dist = editDistance(word.toLowerCase(), c.toLowerCase());
    if (dist < bestDistance && dist < word.length) { best = c; bestDistance = dist; }
  }
  return best;
};
