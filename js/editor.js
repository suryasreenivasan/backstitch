// The code editor: a see-through <textarea> on top of a coloured copy of the same text.
"use strict";
// Text with `words` between backticks, as page nodes with those words shown as code.
Backstitch.withCode = (text) => text.split("`").map((part, i) => {
  if (i % 2 === 0) return part;
  const code = document.createElement("code");
  code.textContent = part;
  return code;
});

Backstitch.Editor = class {
  constructor(root, onInput) {
    const make = (tag, className) => {
      const node = document.createElement(tag);
      node.className = className;
      return node;
    };
    this.gutter = make("pre", "gutter");
    this.gutter.setAttribute("aria-hidden", "true");
    const sheet = make("div", "sheet");
    this.bar = make("div", "line-bar");
    this.bar.hidden = true;
    this.colors = make("pre", "colors");
    this.marks = make("pre", "marks");
    for (const layer of [this.colors, this.marks]) layer.setAttribute("aria-hidden", "true");
    this.area = make("textarea", "input");
    Object.assign(this.area, { spellcheck: false, autocapitalize: "off", autocomplete: "off", wrap: "off" });
    this.area.setAttribute("aria-label", "Program. Tab indents; press Escape then Tab to leave the editor.");
    sheet.append(this.bar, this.marks, this.colors, this.area);
    root.append(this.gutter, sheet);
    this.root = root;
    this.leaving = false;
    this.area.addEventListener("input", () => { this.paint(); onInput(); });
    this.area.addEventListener("keydown", (e) => this.key(e));
  }

  get value() { return this.area.value; }

  // Replaces everything, in a way that Ctrl+Z can undo where the browser allows it.
  replace(text, undoable) {
    this.area.focus({ preventScroll: true });
    this.area.select();
    if (!undoable || !document.execCommand("insertText", false, text) || this.area.value !== text) this.area.value = text;
    this.area.setSelectionRange(0, 0);
    this.root.scrollTo(0, 0);
    this.paint();
  }

  key(e) {
    const { area } = this;
    if (e.key === "Escape") { this.leaving = true; return; }
    if (e.key === "Tab" && !this.leaving && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.shiftKey) return document.execCommand("insertText", false, "  ");
      const start = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1;
      if (area.value.startsWith("  ", start)) {
        const caret = Math.max(start, area.selectionStart - 2);
        area.setSelectionRange(start, start + 2);
        document.execCommand("delete");
        area.setSelectionRange(caret, caret);
      }
    } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      const before = area.value.slice(area.value.lastIndexOf("\n", area.selectionStart - 1) + 1, area.selectionStart);
      const indent = before.match(/^ */)[0] + (/\{\s*$/.test(before) ? "  " : "");
      if (indent) { e.preventDefault(); document.execCommand("insertText", false, "\n" + indent); }
    } else if (e.key === "}") {
      const start = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1;
      const before = area.value.slice(start, area.selectionStart);
      if (area.selectionStart === area.selectionEnd && /^ {2,}$/.test(before)) {   // step the closing brace out one level
        e.preventDefault();
        area.setSelectionRange(area.selectionStart - 2, area.selectionStart);
        document.execCommand("insertText", false, "}");
      }
    }
    if (e.key !== "Shift") this.leaving = false;
  }

  paint() {
    const text = this.area.value;
    const nodes = [];
    let at = 0;
    for (const token of Backstitch.lex(text, { tolerant: true })) {
      const { start, end } = token.span;
      if (start > at) nodes.push(text.slice(at, start));
      const isCall = token.type === "name" && text[end] === "(";
      const span = document.createElement("span");
      span.className = "t-" + (isCall ? "call" : token.type);
      span.textContent = text.slice(start, end);
      nodes.push(span);
      at = end;
    }
    nodes.push(text.slice(at) + "\n");
    this.colors.replaceChildren(...nodes);
    const lines = text.split("\n").length;
    this.gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
  }

  // Underline (kind "error") or tint (kind "find") a piece of the code. No span clears it.
  mark(span, kind) {
    if (!span) return this.marks.replaceChildren();
    const text = this.area.value, mark = document.createElement("mark");
    mark.className = kind;
    mark.textContent = text.slice(span.start, Math.max(span.end, span.start + 1)) || " ";
    this.marks.replaceChildren(text.slice(0, span.start), mark, text.slice(span.end));
    if (kind === "error") this.reveal(span.line);
  }

  // Highlight one whole line, for the debugger. null clears it.
  setLine(line) {
    this.bar.hidden = line === null;
    if (line === null) return;
    this.bar.style.setProperty("--row", line - 1);
    this.reveal(line);
  }

  reveal(line) {
    const height = parseFloat(getComputedStyle(this.area).lineHeight), top = (line - 1) * height;
    const { root } = this;
    if (top < root.scrollTop + height || top > root.scrollTop + root.clientHeight - 3 * height) root.scrollTop = top - root.clientHeight / 2;
  }
};
