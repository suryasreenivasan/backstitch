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
  // The parts are already in index.html, so the program is visible before this script arrives.
  constructor(root, onInput) {
    this.root = root;
    this.area = root.querySelector(".input");
    this.colors = root.querySelector(".colors");
    this.marks = root.querySelector(".marks");
    this.bar = root.querySelector(".line-bar");
    this.line = null;
    this.leaving = false;
    this.area.addEventListener("input", () => { this.paint(); onInput(); });
    this.area.addEventListener("keydown", (e) => this.key(e));
    new ResizeObserver(() => this.placeBar()).observe(this.colors);     // long lines wrap on phones, which moves lines
  }

  get value() { return this.area.value; }

  // Shows a program without taking the keyboard away from whatever the reader is doing.
  open(text) {
    if (this.area.value !== text) this.area.value = text;
    this.paint();
  }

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

  // One block per line, so line numbers (drawn by the stylesheet) stay right when a long line wraps.
  paint() {
    const text = this.area.value;
    let line, at = 0;
    const lines = [];
    const newLine = () => { line = document.createElement("div"); line.className = "line"; lines.push(line); };
    const plain = (piece) => piece.split("\n").forEach((part, i) => { if (i) newLine(); if (part) line.append(part); });
    newLine();
    for (const token of Backstitch.lex(text, { tolerant: true })) {
      const { start, end } = token.span;
      plain(text.slice(at, start));
      const isCall = token.type === "name" && text[end] === "(";
      const span = document.createElement("span");
      span.className = "t-" + (isCall ? "call" : token.type);
      span.textContent = text.slice(start, end);
      line.append(span);
      at = end;
    }
    plain(text.slice(at));
    this.colors.replaceChildren(...lines);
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
    this.line = line;
    this.placeBar();
    if (line !== null) this.reveal(line);
  }
  placeBar() {
    const block = this.line === null ? null : this.colors.children[this.line - 1];
    this.bar.hidden = !block;
    if (!block) return;
    this.bar.style.setProperty("--top", this.colors.offsetTop + block.offsetTop + "px");
    this.bar.style.setProperty("--height", block.offsetHeight + "px");
  }

  reveal(line) {
    const block = this.colors.children[line - 1], { root } = this;
    if (!block) return;
    const top = block.offsetTop, height = block.offsetHeight;
    if (top < root.scrollTop + 22 || top + height > root.scrollTop + root.clientHeight - 44) root.scrollTop = top - root.clientHeight / 2;
  }
};
