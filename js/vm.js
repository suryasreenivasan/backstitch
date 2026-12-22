// STAGE 4: the virtual machine. A pretend computer that runs the bytecode one instruction at a time.
//
// Its whole state is: a stack of values, a stack of frames (one per running function call), the global
// variables, the printed output, the drawing and the pen. With {history: true} it can also run BACKWARD:
// every change to that state goes through one of the small methods under "changing the state", and each
// one first writes down how to undo itself. Stepping back replays those notes in reverse order.
"use strict";
(function () {
  const { StitchError, OP } = Backstitch;

  const LIMITS = {
    frames: 1000, listLength: 100000, textLength: 100000, prints: 5000, printed: 500000, shapes: 50000,
    memory: 30000000,             // list items and characters created over a whole run
    compare: 100000,              // items looked at by one ==
    runSteps: 20000000, historySteps: 200000,
  };

  // Kinds of undo note. Each note is four array slots: kind, a, b, c.
  const PUSHED = 0, POPPED = 1, SLOT = 2, BOX = 3, GLOBAL = 4, ITEM = 5, ITEM_ADDED = 6, ITEM_REMOVED = 7,
    FRAME_ADDED = 8, FRAME_REMOVED = 9, PRINTED = 10, SHAPE = 11, PEN = 12, RANDOM = 13, COUNTERS = 14;

  // ---- the kinds of value that aren't plain numbers, strings, booleans or null (`nothing`) ----
  class List { constructor(id, items) { this.id = id; this.items = items; } }
  class Closure { constructor(id, proto, boxes) { this.id = id; this.proto = proto; this.boxes = boxes; } }
  class Builtin { constructor(name) { this.name = name; Object.assign(this, Backstitch.builtins[name]); } }
  class Box { constructor(value) { this.value = value; } }

  const typeName = (v) => v === null ? "nothing" : typeof v === "number" ? "a number" : typeof v === "string" ? "text"
    : typeof v === "boolean" ? "true/false" : v instanceof List ? "a list" : "a function";

  // Values as text. `quoted` puts quotes around strings, as they appear inside lists and the debugger.
  function format(value, quoted, maxLength) {
    const limit = maxLength || LIMITS.textLength;
    let out = "";
    const open = [];              // lists we are inside of, so a list that contains itself can't loop forever
    (function write(v, q) {
      if (out.length > limit) return;
      if (v === null) out += "nothing";
      else if (typeof v === "string") out += q ? JSON.stringify(v) : v;
      else if (v instanceof List) {
        if (open.includes(v) || open.length > 50) { out += "[...]"; return; }
        open.push(v);
        out += "[";
        for (let i = 0; i < v.items.length && out.length <= limit; i++) {
          if (i) out += ", ";
          write(v.items[i], true);
        }
        out += "]";
        open.pop();
      } else if (v instanceof Closure) out += v.proto.name ? `<function ${v.proto.name}>` : "<function>";
      else if (v instanceof Builtin) out += `<built-in ${v.name}>`;
      else out += String(v);
    })(value, quoted);
    return out.length > limit ? out.slice(0, limit) + "…" : out;
  }

  const START_PEN = Object.freeze({ x: 0, y: 0, facing: 0, color: Backstitch.THREADS.white, width: 2 });

  class VM {
    constructor(program, options) {
      const { seed = 1, history = false } = options || {};
      this.program = program;
      this.stack = [];
      this.globals = program.globals.map(() => undefined);    // undefined = its `let` hasn't run yet
      this.output = [];
      this.shapes = [];
      this.pen = START_PEN;
      this.random = seed >>> 0;
      this.nextId = 1;
      this.memory = 0;
      this.printed = 0;
      this.steps = 0;
      this.done = false;
      this.error = null;
      this.undo = history ? [] : null;      // the undo notes
      this.marks = [];                      // per step: where its notes start, and the instruction address
      this.frame = { proto: program.main, boxes: [], base: 0, ip: 0 };
      this.frames = [this.frame];
    }

    // ---- changing the state (the only places that do) ----
    note(kind, a, b, c) { this.undo.push(kind, a, b, c); }
    push(value) {
      this.stack.push(value);
      if (this.undo) this.note(PUSHED);
    }
    pop() {
      const value = this.stack.pop();
      if (this.undo) this.note(POPPED, value);
      return value;
    }
    setSlot(index, value) {
      if (this.undo) this.note(SLOT, index, this.stack[index]);
      this.stack[index] = value;
    }
    setBox(box, value) {
      if (this.undo) this.note(BOX, box, box.value);
      box.value = value;
    }
    setGlobal(index, value) {
      if (this.undo) this.note(GLOBAL, index, this.globals[index]);
      this.globals[index] = value;
    }
    setItem(list, index, value) {
      if (this.undo) this.note(ITEM, list, index, list.items[index]);
      list.items[index] = value;
    }
    addItem(list, value) {
      if (list.items.length >= LIMITS.listLength) this.fail("This list is too long", `lists can hold ${LIMITS.listLength.toLocaleString("en-US")} items`);
      list.items.push(value);
      if (this.undo) this.note(ITEM_ADDED, list);
    }
    removeItem(list) {
      const value = list.items.pop();
      if (this.undo) this.note(ITEM_REMOVED, list, value);
      return value;
    }
    addFrame(frame) {
      this.frames.push(frame);
      this.frame = frame;
      if (this.undo) this.note(FRAME_ADDED);
    }
    removeFrame() {
      const frame = this.frames.pop();
      this.frame = this.frames[this.frames.length - 1];
      if (this.undo) this.note(FRAME_REMOVED, frame);
      return frame;
    }
    print(text) {
      if (this.output.length >= LIMITS.prints || this.printed + text.length > LIMITS.printed) {
        this.fail("This program printed too much", "is a loop printing more often than you meant?");
      }
      this.output.push(text);
      this.printed += text.length;
      if (this.undo) this.note(PRINTED);
    }
    draw(shape) {
      if (this.shapes.length >= LIMITS.shapes) this.fail("This drawing has too many stitches", `the cloth holds ${LIMITS.shapes.toLocaleString("en-US")}`);
      this.shapes.push(shape);
      if (this.undo) this.note(SHAPE);
    }
    setPen(change) {
      if (this.undo) this.note(PEN, this.pen);
      this.pen = Object.freeze({ ...this.pen, ...change });
    }
    // The next random number from 0 up to 1. The same seed always gives the same sequence (mulberry32).
    nextRandom() {
      if (this.undo) this.note(RANDOM, this.random);
      this.random = (this.random + 0x6D2B79F5) >>> 0;
      let t = this.random;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    count(newIds, newMemory) {
      if (this.undo) this.note(COUNTERS, this.nextId, this.memory);
      this.nextId += newIds;
      this.memory += newMemory;
      if (this.memory > LIMITS.memory) this.fail("This program is using too much memory", "is a loop building lists or text that it doesn't need?");
    }
    newList(items) {
      if (items.length > LIMITS.listLength) this.fail("This list is too long", `lists can hold ${LIMITS.listLength.toLocaleString("en-US")} items`);
      const id = this.nextId;
      this.count(1, items.length + 1);
      return new List(id, items);
    }

    // ---- going backward ----
    stepBack() {
      if (!this.steps) return false;
      this.error = null;
      this.done = false;
      const ip = this.marks.pop(), mark = this.marks.pop();
      this.undoTo(mark);
      this.frame.ip = ip;
      this.steps--;
      return true;
    }
    undoTo(mark) {
      const { undo, stack } = this;
      while (undo.length > mark) {
        const c = undo.pop(), b = undo.pop(), a = undo.pop(), kind = undo.pop();
        switch (kind) {
          case PUSHED: stack.pop(); break;
          case POPPED: stack.push(a); break;
          case SLOT: stack[a] = b; break;
          case BOX: a.value = b; break;
          case GLOBAL: this.globals[a] = b; break;
          case ITEM: a.items[b] = c; break;
          case ITEM_ADDED: a.items.pop(); break;
          case ITEM_REMOVED: a.items.push(b); break;
          case FRAME_ADDED: this.frames.pop(); this.frame = this.frames[this.frames.length - 1]; break;
          case FRAME_REMOVED: this.frames.push(a); this.frame = a; break;
          case PRINTED: this.printed -= this.output.pop().length; break;
          case SHAPE: this.shapes.pop(); break;
          case PEN: this.pen = a; break;
          case RANDOM: this.random = a; break;
          case COUNTERS: this.nextId = a; this.memory = b; break;
        }
      }
    }

    // ---- going forward ----
    // One instruction. Returns false when the program has finished or hit an error.
    step() {
      if (this.done || this.error) return false;
      const { frame, undo } = this;
      const ip = frame.ip, mark = undo ? undo.length : 0;
      try {
        frame.ip = ip + 2;
        this.execute(frame, frame.proto.code[ip], frame.proto.code[ip + 1]);
      } catch (err) {
        if (!(err instanceof StitchError)) throw err;
        if (undo) this.undoTo(mark);        // leave everything as it was just before the mistake
        frame.ip = ip;
        this.error = err;
        return false;
      }
      if (undo) this.marks.push(mark, ip);
      this.steps++;
      return true;
    }

    // Run until finished, out of steps, or out of time. Returns true if there is more to do.
    run(maxSteps, milliseconds) {
      const deadline = milliseconds ? performance.now() + milliseconds : Infinity;
      while (this.steps < maxSteps) {
        if (!this.step()) return false;
        if ((this.steps & 255) === 0 && performance.now() > deadline) return true;
      }
      return !this.done;
    }

    spanAt(frame, ip) { return frame.proto.spans[ip / 2]; }
    // The instruction about to run, or the final HALT once the program has finished.
    get address() { return this.done ? this.frame.ip - 2 : this.frame.ip; }
    get line() { return this.spanAt(this.frame, this.address).line; }

    // ---- moving by whole lines ----
    place() { return { depth: this.frames.length, line: this.line, address: this.address }; }
    // Did moving from place a to place b start a new line? Going round a one-line loop counts too.
    static startsLine(a, b) { return a.depth !== b.depth || a.line !== b.line || b.address < a.address; }
    lineForward(lastStep) {
      let before = this.place();
      while (this.steps < lastStep && this.step()) {
        const now = this.place();
        if (VM.startsLine(before, now)) return;
        before = now;
      }
    }
    lineBack() {
      if (!this.stepBack()) return;
      while (this.steps > 0) {
        const now = this.place();
        this.stepBack();
        if (VM.startsLine(this.place(), now)) { this.step(); return; }
      }
    }

    fail(message, hint) {
      const { frames, frame } = this;
      const err = new StitchError("running", message, this.spanAt(frame, frame.ip - 2), hint);
      for (let i = frames.length - 1; i > 0; i--) {
        err.calls.push({ name: frames[i].proto.name || "a function", line: this.spanAt(frames[i - 1], frames[i - 1].ip - 2).line });
      }
      throw err;
    }

    execute(frame, op, arg) {
      const { stack } = this;
      const { proto } = frame;
      switch (op) {
        case OP.CONST: return this.push(proto.constants[arg]);
        case OP.NOTHING: return this.push(null);
        case OP.TRUE: return this.push(true);
        case OP.FALSE: return this.push(false);
        case OP.POP: for (let i = 0; i < arg; i++) this.pop(); return;

        case OP.LET: return;                // the value is already sitting in the right slot
        case OP.LET_BOX: return this.setSlot(frame.base + arg, new Box(stack[frame.base + arg]));
        case OP.GET_LOCAL: return this.push(stack[frame.base + arg]);
        case OP.SET_LOCAL: return this.setSlot(frame.base + arg, this.pop());
        case OP.GET_BOX: return this.push(stack[frame.base + arg].value);
        case OP.SET_BOX: return this.setBox(stack[frame.base + arg], this.pop());
        case OP.GET_CAPTURED: return this.push(frame.boxes[arg].value);
        case OP.SET_CAPTURED: return this.setBox(frame.boxes[arg], this.pop());
        case OP.GET_GLOBAL: {
          if (this.globals[arg] === undefined) this.tooEarly(arg);
          return this.push(this.globals[arg]);
        }
        case OP.SET_GLOBAL: {
          if (this.globals[arg] === undefined) this.tooEarly(arg);
          return this.setGlobal(arg, this.pop());
        }
        case OP.DEFINE_GLOBAL: return this.setGlobal(arg, this.pop());
        case OP.GET_BUILTIN: return this.push(new Builtin(proto.constants[arg]));

        case OP.ADD: return this.add();
        case OP.SUBTRACT: case OP.MULTIPLY: case OP.DIVIDE: case OP.REMAINDER: case OP.POWER: return this.arithmetic(op);
        case OP.EQUAL: { const b = this.pop(), a = this.pop(); return this.push(this.equal(a, b)); }
        case OP.NOT_EQUAL: { const b = this.pop(), a = this.pop(); return this.push(!this.equal(a, b)); }
        case OP.LESS: case OP.LESS_EQUAL: case OP.GREATER: case OP.GREATER_EQUAL: return this.compare(op);
        case OP.NEGATE: {
          const v = this.pop();
          if (typeof v !== "number") this.fail(`I can't make ${typeName(v)} negative`, "`-` works on numbers");
          return this.push(-v);
        }
        case OP.NOT: return this.push(!this.truth(this.pop(), "`not`"));
        case OP.CHECK_BOOL: this.truth(stack[stack.length - 1], "`and` / `or`"); return;

        case OP.RANGE: {
          const to = this.pop(), from = this.pop();
          this.checkRange(from, to);
          const size = Math.max(0, Math.floor(to - from) + 1);
          if (size > LIMITS.listLength) this.fail("This range is too long to turn into a list", "use it directly in a loop: `for i in a..b { }`");
          return this.push(this.newList(Array.from({ length: size }, (_, i) => from + i)));
        }
        case OP.LIST: {
          const items = new Array(arg);
          for (let i = arg - 1; i >= 0; i--) items[i] = this.pop();
          return this.push(this.newList(items));
        }
        case OP.INDEX: {
          const index = this.pop(), object = this.pop();
          const items = this.checkIndex(object, index);
          return this.push(items[index]);
        }
        case OP.SET_INDEX: {
          const value = this.pop(), index = this.pop(), object = this.pop();
          if (typeof object === "string") this.fail("Text can't be changed one letter at a time", "build new text with `+` instead");
          this.checkIndex(object, index);
          return this.setItem(object, index, value);
        }
        case OP.COPY_PAIR: {
          const n = stack.length;
          this.push(stack[n - 2]);
          return this.push(stack[n - 1]);
        }

        case OP.JUMP: frame.ip = arg; return;
        case OP.JUMP_IF_FALSE: if (!this.truth(this.pop(), "This condition")) frame.ip = arg; return;
        case OP.AND_JUMP:
          if (this.truth(stack[stack.length - 1], "`and`")) this.pop(); else frame.ip = arg;
          return;
        case OP.OR_JUMP:
          if (this.truth(stack[stack.length - 1], "`or`")) frame.ip = arg; else this.pop();
          return;

        case OP.START_RANGE: return this.checkRange(stack[stack.length - 2], stack[stack.length - 1]);
        case OP.NEXT_IN_RANGE: {
          const n = stack.length, value = stack[n - 2];
          if (value > stack[n - 1]) { frame.ip = arg; return; }
          this.setSlot(n - 2, value + 1);
          return this.push(value);
        }
        case OP.START_LIST: {
          const v = stack[stack.length - 1];
          if (!(v instanceof List) && typeof v !== "string") {
            this.fail(`I can't loop over ${typeName(v)}`, typeof v === "number" ? `to count, use a range: \`for i in 1..${format(v)} { }\`` : "use a list, some text or a range like `1..10`");
          }
          return this.push(0);
        }
        case OP.NEXT_IN_LIST: {
          const n = stack.length, position = stack[n - 1], v = stack[n - 2];
          const items = v instanceof List ? v.items : v;
          if (position >= items.length) { frame.ip = arg; return; }
          this.setSlot(n - 1, position + 1);
          return this.push(items[position]);
        }

        case OP.CLOSURE: {
          const inner = proto.protos[arg];
          const boxes = inner.captures.map((c) => (c.fromLocal ? stack[frame.base + c.index] : frame.boxes[c.index]));
          const id = this.nextId;
          this.count(1, 1);
          return this.push(new Closure(id, inner, boxes));
        }
        case OP.CALL: return this.call(arg);
        case OP.RETURN: {
          const result = this.pop();
          const { base } = this.removeFrame();
          while (stack.length >= base) this.pop();      // the inputs, the locals, and the function itself
          return this.push(result);
        }
        case OP.HALT: this.done = true; return;
        default: throw new Error("unknown instruction " + op);
      }
    }

    call(count) {
      const { stack } = this;
      const callee = stack[stack.length - 1 - count];
      if (callee instanceof Builtin) {
        const { min, max, usage } = callee;
        if (count < min || count > max) this.wrongInputs(callee.name, min, max, count, usage);
        const args = stack.slice(stack.length - count);
        for (let i = 0; i <= count; i++) this.pop();
        const result = callee.run(this, args);
        return this.push(result === undefined ? null : result);
      }
      if (!(callee instanceof Closure)) {
        this.fail(`I can't call ${typeName(callee)}`, "only functions can be followed by `( )`");
      }
      const { proto } = callee;
      if (count !== proto.arity) this.wrongInputs(proto.name || "This function", proto.arity, proto.arity, count);
      if (this.frames.length >= LIMITS.frames) {
        this.fail(`\`${proto.name || "This function"}\` is ${LIMITS.frames.toLocaleString("en-US")} calls deep`, "a function that calls itself needs an `if` that stops it (a base case)");
      }
      const base = stack.length - count;
      for (const slot of proto.boxedParams) this.setSlot(base + slot, new Box(stack[base + slot]));
      this.addFrame({ proto, boxes: callee.boxes, base, ip: 0 });
    }
    wrongInputs(name, min, max, count, usage) {
      const range = min === max ? `${min}` : `${min} to ${max}`;
      this.fail(`\`${name}\` needs ${range} ${max === 1 ? "input" : "inputs"}, but got ${count}`,
        usage ? `write it like \`${usage}\`` : "match the inputs in its `fn` line");
    }

    tooEarly(index) {
      const name = this.program.globals[index];
      this.fail(`\`${name}\` is used before it has a value`, `move the \`let ${name} = ...\` line higher up`);
    }
    truth(value, what) {
      if (typeof value !== "boolean") this.fail(`${what} needs true or false, but got ${typeName(value)}`, "compare it with something, like `x > 0`");
      return value;
    }

    add() {
      const b = this.pop(), a = this.pop();
      if (typeof a === "number" && typeof b === "number") return this.push(this.checkNumber(a + b));
      if (typeof a === "string" || typeof b === "string") {
        const text = format(a) + format(b);
        if (text.length > LIMITS.textLength) this.fail("This text is too long", `text can be ${LIMITS.textLength.toLocaleString("en-US")} characters`);
        if (typeof a === "object" || typeof b === "object") this.count(0, text.length);
        return this.push(text);
      }
      if (a instanceof List && b instanceof List) return this.push(this.newList(a.items.concat(b.items)));
      const oneList = a instanceof List || b instanceof List;
      this.fail(`I can't add ${typeName(a)} and ${typeName(b)}`, oneList ? "to put one item in a list, use `push(list, item)`" : "`+` joins two numbers, two lists, or text with anything");
    }
    arithmetic(op) {
      const b = this.pop(), a = this.pop();
      if (typeof a !== "number" || typeof b !== "number") {
        const wrong = typeof a !== "number" ? a : b;
        const symbol = { [OP.SUBTRACT]: "-", [OP.MULTIPLY]: "*", [OP.DIVIDE]: "/", [OP.REMAINDER]: "%", [OP.POWER]: "^" }[op];
        this.fail(`\`${symbol}\` works on numbers, but the ${wrong === a ? "left" : "right"} side is ${typeName(wrong)}`,
          typeof wrong === "string" ? "turn text into a number with `number(...)`" : "check what is stored in it with `print`");
      }
      switch (op) {
        case OP.SUBTRACT: return this.push(this.checkNumber(a - b));
        case OP.MULTIPLY: return this.push(this.checkNumber(a * b));
        case OP.DIVIDE:
          if (b === 0) this.fail("I can't divide by zero", "check for zero first with an `if`");
          return this.push(this.checkNumber(a / b));
        case OP.REMAINDER: {
          if (b === 0) this.fail("I can't divide by zero", "check for zero first with an `if`");
          const r = a % b;                  // take the sign of b, so -1 % 12 is 11, like a clock
          return this.push(r !== 0 && (r < 0) !== (b < 0) ? r + b : r);
        }
        case OP.POWER: return this.push(this.checkNumber(a ** b));
      }
    }
    checkNumber(n) {
      if (Number.isFinite(n)) return n;
      this.fail(Number.isNaN(n) ? "This has no real-number answer" : "This number is too big for me", Number.isNaN(n) ? "a negative number can't have a square root or a fractional power" : "numbers can go up to about 10^308");
    }
    compare(op) {
      const b = this.pop(), a = this.pop();
      if (typeof a !== typeof b || (typeof a !== "number" && typeof a !== "string")) {
        this.fail(`I can't tell whether ${typeName(a)} is bigger or smaller than ${typeName(b)}`, "compare two numbers, or two pieces of text");
      }
      return this.push(op === OP.LESS ? a < b : op === OP.LESS_EQUAL ? a <= b : op === OP.GREATER ? a > b : a >= b);
    }
    // Lists are equal when their items are equal, all the way down.
    equal(a, b) {
      let looked = 0;
      const same = (x, y, depth) => {
        if (x === y) return true;
        if (x instanceof Builtin && y instanceof Builtin) return x.name === y.name;
        if (!(x instanceof List) || !(y instanceof List) || x.items.length !== y.items.length) return false;
        return x.items.every((item, i) => {
          if (++looked > LIMITS.compare || depth > 500) this.fail("These lists are too big or tangled to compare", "compare the parts you need");
          return same(item, y.items[i], depth + 1);
        });
      };
      return same(a, b, 0);
    }
    checkRange(from, to) {
      const wrong = typeof from !== "number" ? from : to;
      if (typeof wrong !== "number") this.fail(`A range needs a number at each end, but got ${typeName(wrong)}`, "write it like `1..10`");
    }
    checkIndex(object, index) {
      const isText = typeof object === "string";
      if (!isText && !(object instanceof List)) this.fail(`I can't take an item from ${typeName(object)}`, "`[ ]` works on lists and text");
      if (typeof index !== "number" || !Number.isInteger(index)) {
        this.fail(`An item number must be a whole number, but this is ${typeof index === "number" ? index : typeName(index)}`, "items are numbered 0, 1, 2, ...");
      }
      const items = isText ? object : object.items, n = items.length;
      if (index < 0 || index >= n) {
        const kind = isText ? "text" : "list";
        this.fail(n ? `There is no item ${index}: this ${kind} has ${n} ${n === 1 ? "item" : "items"}, numbered 0 to ${n - 1}` : `There is no item ${index}: this ${kind} is empty`,
          index === n && n ? "counting starts at 0, so the last item is `len(...) - 1`" : `check the length first with \`len(...)\``);
      }
      return items;
    }
  }

  Object.assign(Backstitch, { VM, List, Closure, Builtin, Box, format, typeName, LIMITS, START_PEN });
})();
