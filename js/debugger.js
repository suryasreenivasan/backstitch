// The debugger panel. It records a whole run once, then moves one machine forward and backward through it.
"use strict";
(function () {
  const B = Backstitch;
  const $ = (id) => document.getElementById(id);
  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }
  const short = (v) => B.format(v instanceof B.Box ? v.value : v, true, 120);

  B.Debugger = class {
    // `vm` must have been run to its end with {history: true}.
    constructor(built, vm, onMove) {
      Object.assign(this, { program: built.program, vm, onMove, total: vm.steps, shown: new Map(), listed: null });
      this.view = B.Cloth.bounds(vm.shapes);
      this.finalError = vm.error;
      this.finished = vm.done;
      this.seek(0);
    }

    // ---- moving ----
    seek(step) {
      const { vm } = this;
      step = Math.max(0, Math.min(this.total, step));
      while (vm.steps > step) vm.stepBack();
      while (vm.steps < step) vm.step();
      if (step === this.total && this.finalError) vm.step();    // walk into the mistake again, to show it
      this.render();
    }
    move(count) { this.seek(this.vm.steps + count); }

    lineForward() { this.vm.lineForward(this.total); this.seek(this.vm.steps); }
    lineBack() { this.vm.lineBack(); this.seek(this.vm.steps); }

    // ---- showing ----
    render() {
      const { vm, program } = this;
      const atEnd = vm.steps === this.total;
      let text = B.explain(program, vm.frame.proto, vm.address);
      if (vm.error) text = "The next instruction can't be done, so the program stops here.";
      else if (atEnd && !this.finished) text = "The recording ends here, but the program was still going.";
      $("explain").replaceChildren(...B.withCode(text));
      this.renderCode();
      this.renderStack();
      this.renderFrames();
      this.onMove(this);
    }

    renderCode() {
      const { vm, program } = this, { proto } = vm.frame, list = $("bytecode");
      if (this.listed !== proto) {
        this.listed = proto;
        $("code-name").textContent = this.title(proto);
        const rows = [];
        for (let a = 0; a < proto.code.length; a += 2) {
          rows.push(el("li", "", el("span", "address", String(a / 2)), el("b", "", B.OP_NAMES[proto.code[a]]), " ",
            el("span", "operand", B.operandText(program, proto, a))));
        }
        list.replaceChildren(...rows);
        this.current = null;
      }
      if (this.current) { this.current.classList.remove("now"); this.current.removeAttribute("aria-current"); }
      this.current = list.children[vm.address / 2];
      this.current.classList.add("now");
      this.current.setAttribute("aria-current", "step");
      const top = this.current.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - 48) list.scrollTop = top - list.clientHeight / 2;
    }

    title(proto) { return proto === this.program.main ? "main program" : proto.name || "function with no name"; }

    renderStack() {
      const { vm } = this, labels = [];
      vm.frames.forEach((frame) => {
        if (frame.base) labels[frame.base - 1] = "being called";
        for (const v of frame.proto.variables) {
          if (frame.ip >= v.from && frame.ip < v.to) labels[frame.base + v.slot] = v.name;
        }
      });
      const rows = [];
      const lowest = Math.max(0, vm.stack.length - 40);
      for (let i = vm.stack.length - 1; i >= lowest; i--) {
        const value = vm.stack[i];
        rows.push(el("li", labels[i] ? "named" : "", el("span", "value", short(value)),
          el("span", "label", (labels[i] || "") + (value instanceof B.Box ? " (boxed)" : ""))));
      }
      if (lowest) rows.push(el("li", "more", `and ${lowest} more below`));
      if (!rows.length) rows.push(el("li", "more", "empty"));
      $("stack").replaceChildren(...rows);
    }

    renderFrames() {
      const { vm, program } = this, before = this.shown;
      this.shown = new Map();
      const row = (key, name, value, extra) => {
        const text = short(value);
        this.shown.set(key, text);
        const changed = before.has(key) ? before.get(key) !== text : before.size > 0;
        return el("tr", changed ? "changed" : "", el("th", "", name), el("td", "", text, extra ? el("small", "", " " + extra) : ""));
      };
      const cards = [];
      const lowest = Math.max(0, vm.frames.length - 25);
      for (let i = vm.frames.length - 1; i >= lowest; i--) {
        const frame = vm.frames[i], { proto } = frame, rows = [];
        const top = i === vm.frames.length - 1;
        for (const v of proto.variables) {
          if (v.name[0] !== "(" && frame.ip >= v.from && frame.ip < v.to) rows.push(row(`${i}/${v.slot}/${v.name}`, v.name, vm.stack[frame.base + v.slot]));
        }
        proto.captures.forEach((c, k) => rows.push(row(`${i}/captured/${c.name}`, c.name, frame.boxes[k], "remembered")));
        if (i === 0) program.globals.forEach((name, g) => {
          if (vm.globals[g] !== undefined) rows.push(row(`global/${name}`, name, vm.globals[g]));
        });
        const ip = top ? vm.address : frame.ip - 2;
        const card = el("section", top ? "frame top" : "frame",
          el("h3", "", this.title(proto), el("small", "", ` ${top ? "at" : "waiting on"} line ${vm.spanAt(frame, ip).line}`)));
        if (rows.length) card.append(el("table", "", el("tbody", "", ...rows)));
        cards.push(card);
      }
      if (lowest) cards.push(el("p", "more", `and ${lowest} more frames below`));
      $("frames").replaceChildren(...cards);
    }
  };

  // ---- the syntax tree view ----
  const DETAILS = {
    Let: (n) => n.name, For: (n) => n.name, Function: (n) => `${n.name || "(no name)"}(${n.params.join(", ")})`, Name: (n) => n.name,
    Number: (n) => String(n.value), String: (n) => JSON.stringify(n.value), Boolean: (n) => String(n.value),
    Unary: (n) => n.op, Binary: (n) => n.op, Logic: (n) => n.op, Assign: (n) => n.op,
  };
  const TITLES = { ExpressionStatement: "Do", Index: "Item", Unary: "Operator", Binary: "Operator", Logic: "Operator" };
  const CHILDREN = ["test", "target", "iterable", "callee", "object", "index", "left", "from", "right", "to", "value",
    "expression", "then", "otherwise", "args", "items", "body"];

  B.showTree = function (root, tree, onPoint) {
    function node(n, role, depth) {
      const label = el("span", "node", role ? el("small", "", role + " ") : "", el("b", "", TITLES[n.type] || n.type), " ",
        el("span", "detail", DETAILS[n.type] ? DETAILS[n.type](n) : ""));
      const children = [];
      for (const key of CHILDREN) {
        const value = n[key];
        if (Array.isArray(value)) value.forEach((c) => children.push([c, key === "args" ? "input" : ""]));
        else if (value && typeof value === "object" && value.type) children.push([value, { otherwise: "else", callee: "call", test: "test" }[key] || ""]);
      }
      let item;
      if (!children.length) item = el("div", "leaf", label);
      else {
        item = el("details", "", el("summary", "", label));
        const fill = () => { if (item.children.length === 1) item.append(el("div", "inside", ...children.map(([c, r]) => node(c, r, depth + 1)))); };
        item.addEventListener("toggle", fill);        // branches are built when first opened
        if (depth < 5) { fill(); item.open = true; }
      }
      const spot = item.tagName === "DETAILS" ? item.firstChild : item;
      if (spot === item) spot.tabIndex = 0;
      for (const event of ["mouseenter", "focus"]) spot.addEventListener(event, () => onPoint(n.span));
      for (const event of ["mouseleave", "blur"]) spot.addEventListener(event, () => onPoint(null));
      return item;
    }
    root.replaceChildren(node(tree, "", 0));
  };
})();
