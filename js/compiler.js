// STAGE 3: the compiler. Walks the syntax tree and writes bytecode: a flat list of tiny instructions.
//   2 + 3 * 4  ->  CONST 2, CONST 3, CONST 4, MULTIPLY, ADD
//
// Every instruction is two numbers in a row: [opcode, operand]. Each function gets its own list ("proto").
// The compiler also decides where every variable lives:
//   local    a numbered slot on the stack, inside the running function's frame
//   box      a local that an inner function also uses. It moves into a little box that outlives the frame
//   captured a box belonging to an outer function, reached through the closure
//   global   declared at the top level of the program
"use strict";
(function () {
  const { StitchError, closest } = Backstitch;

  // name: [what the operand means, plain-English explanation for the debugger]
  const OPS = {
    CONST: ["constant", "Put the constant {} on the stack."],
    NOTHING: ["", "Put `nothing` on the stack."],
    TRUE: ["", "Put `true` on the stack."],
    FALSE: ["", "Put `false` on the stack."],
    POP: ["count", "Throw away the top {} of the stack."],
    LET: ["local", "The value on top of the stack becomes the variable {}."],
    LET_BOX: ["local", "Put the top value in a box and call it {}. An inner function uses it too, so it must outlive this call."],
    GET_LOCAL: ["local", "Copy the variable {} onto the stack."],
    SET_LOCAL: ["local", "Take the top value and store it in {}."],
    GET_BOX: ["local", "Look inside the box {} and copy its value onto the stack."],
    SET_BOX: ["local", "Take the top value and store it inside the box {}."],
    GET_CAPTURED: ["captured", "Copy {}, a variable remembered from an outer function, onto the stack."],
    SET_CAPTURED: ["captured", "Take the top value and store it in {}, a variable remembered from an outer function."],
    GET_GLOBAL: ["global", "Copy the global variable {} onto the stack."],
    SET_GLOBAL: ["global", "Take the top value and store it in the global {}."],
    DEFINE_GLOBAL: ["global", "Take the top value and create the global {}."],
    GET_BUILTIN: ["constant", "Put the built-in function {} on the stack."],
    ADD: ["", "Take the top two values, add them, and put the answer back."],
    SUBTRACT: ["", "Take the top two values, subtract, and put the answer back."],
    MULTIPLY: ["", "Take the top two values, multiply them, and put the answer back."],
    DIVIDE: ["", "Take the top two values, divide, and put the answer back."],
    REMAINDER: ["", "Take the top two values and put back the remainder after dividing."],
    POWER: ["", "Take the top two values and raise the first to the power of the second."],
    EQUAL: ["", "Take the top two values and put back whether they are equal."],
    NOT_EQUAL: ["", "Take the top two values and put back whether they differ."],
    LESS: ["", "Take the top two values: is the first smaller?"],
    LESS_EQUAL: ["", "Take the top two values: is the first smaller or equal?"],
    GREATER: ["", "Take the top two values: is the first bigger?"],
    GREATER_EQUAL: ["", "Take the top two values: is the first bigger or equal?"],
    NEGATE: ["", "Flip the sign of the top value."],
    NOT: ["", "Flip the top value between true and false."],
    CHECK_BOOL: ["", "Make sure the top value is true or false."],
    RANGE: ["", "Take the two ends and build a list of every whole step between them."],
    LIST: ["count", "Take the top {} and wrap them up as a list."],
    INDEX: ["", "Take a list and an item number, and put that item on the stack."],
    SET_INDEX: ["", "Take a list, an item number and a value, and store the value in the list."],
    COPY_PAIR: ["", "Copy the top two values, because they are needed twice."],
    JUMP: ["address", "Jump to instruction {}."],
    JUMP_IF_FALSE: ["address", "Take the top value. If it is false, jump to instruction {}."],
    AND_JUMP: ["address", "If the top value is false, the whole `and` is false: jump to {}. Otherwise throw it away and check the other side."],
    OR_JUMP: ["address", "If the top value is true, the whole `or` is true: jump to {}. Otherwise throw it away and check the other side."],
    START_RANGE: ["", "Make sure both ends of the range are numbers."],
    START_LIST: ["", "Get ready to visit each item, starting from number 0."],
    NEXT_IN_RANGE: ["address", "Put the next number on the stack and count up. If we are past the end, jump to {}."],
    NEXT_IN_LIST: ["address", "Put the next item on the stack. If there are none left, jump to {}."],
    CLOSURE: ["function", "Create the function {}, remembering any outer variables it uses."],
    CALL: ["count", "Call the function sitting below its {}. A new frame starts."],
    RETURN: ["", "Finish this function: drop its frame and hand the top value back to the caller."],
    HALT: ["", "The program is finished."],
  };
  const OP_NAMES = Object.keys(OPS);
  const OP = {};
  OP_NAMES.forEach((name, i) => { OP[name] = i; });

  const BINARY = { "+": "ADD", "-": "SUBTRACT", "*": "MULTIPLY", "/": "DIVIDE", "%": "REMAINDER", "^": "POWER",
    "==": "EQUAL", "!=": "NOT_EQUAL", "<": "LESS", "<=": "LESS_EQUAL", ">": "GREATER", ">=": "GREATER_EQUAL" };
  const BOXED = { [OP.LET]: OP.LET_BOX, [OP.GET_LOCAL]: OP.GET_BOX, [OP.SET_LOCAL]: OP.SET_BOX };

  Backstitch.compile = function (tree) {
    const globals = [];          // names, in slot order
    let fn = null;               // the function being compiled right now

    const fail = (message, span, hint) => { throw new StitchError("names", message, span, hint); };

    function newFunction(name, params, span) {
      return {
        parent: fn,
        locals: [],              // variables in scope: {name, depth, slot, boxed, sites, info}
        depth: 0,
        loops: [],
        proto: {
          name, arity: params.length, span,
          code: [], spans: [], constants: [], protos: [],
          boxedParams: [],       // inputs that must be boxed when the call starts
          captures: [],          // {name, fromLocal, index}: what CLOSURE must collect
          variables: [],         // {name, slot, from, to}: which instructions each local is alive for
        },
      };
    }

    // ---- writing instructions ----
    function emit(op, operand, span) {
      const { code, spans } = fn.proto;
      code.push(OP[op], operand || 0);
      spans.push(span || spans[spans.length - 1]);   // tidy-up steps share the line before them
      return code.length - 2;
    }
    const here = () => fn.proto.code.length;
    const patch = (jump, target) => { fn.proto.code[jump + 1] = target === undefined ? here() : target; };
    function constant(value) {
      const list = fn.proto.constants;
      const found = list.indexOf(value);
      return found >= 0 ? found : list.push(value) - 1;
    }

    // ---- scopes and variables ----
    function declareLocal(name, span) {
      const clash = fn.locals.find((l) => l.name === name && l.depth === fn.depth);
      if (clash && !name.startsWith("(")) alreadyExists(name, span);
      const info = { name, slot: fn.locals.length, from: here(), to: Infinity };
      fn.proto.variables.push(info);
      const local = { name, depth: fn.depth, slot: fn.locals.length, boxed: false, sites: [], info };
      fn.locals.push(local);
      return local;
    }
    function alreadyExists(name, span) {
      fail(`\`${name}\` already exists here`, span, `drop the \`let\` to change it (\`${name} = ...\`), or pick a new name`);
    }
    // LET marks the value already on top of the stack as this variable.
    function letLocal(name, span) {
      const local = declareLocal(name, span);
      emitLocal("LET", local, span);
      local.info.from = here();
      return local;
    }
    function emitLocal(op, local, span) {
      const site = emit(op, local.slot, span);
      if (local.boxed) fn.proto.code[site] = BOXED[OP[op]];
      else local.sites.push(site);
    }
    // An inner function uses this local, so switch it to a box, including instructions already written.
    function box(state, local) {
      if (local.boxed) return;
      local.boxed = true;
      if (local.isParam) state.proto.boxedParams.push(local.slot);
      for (const site of local.sites) state.proto.code[site] = BOXED[state.proto.code[site]];
    }
    const openScope = () => { fn.depth++; };
    function closeScope(span) {
      let count = 0;
      while (fn.locals.length && fn.locals[fn.locals.length - 1].depth === fn.depth) {
        fn.locals.pop().info.to = here();
        count++;
      }
      fn.depth--;
      if (count) emit("POP", count, span);
    }

    const findLocal = (state, name) => state.locals.findLast((l) => l.name === name);
    function findCaptured(state, name) {
      if (!state.parent) return -1;
      const { captures } = state.proto;
      const known = captures.findIndex((c) => c.name === name && c.owner === ownerOf(state.parent, name));
      if (known >= 0) return known;
      const local = findLocal(state.parent, name);
      if (local) {
        box(state.parent, local);
        return captures.push({ name, owner: local, fromLocal: true, index: local.slot }) - 1;
      }
      const outer = findCaptured(state.parent, name);
      if (outer < 0) return -1;
      return captures.push({ name, owner: ownerOf(state.parent, name), fromLocal: false, index: outer }) - 1;
    }
    function ownerOf(state, name) {
      for (let s = state; s; s = s.parent) {
        const local = findLocal(s, name);
        if (local) return local;
      }
      return null;
    }

    function useVariable(mode, name, span) {
      const local = findLocal(fn, name);
      if (local) return emitLocal(mode + "_LOCAL", local, span);
      const captured = findCaptured(fn, name);
      if (captured >= 0) return emit(mode + "_CAPTURED", captured, span);
      const global = globals.indexOf(name);
      if (global >= 0) return emit(mode + "_GLOBAL", global, span);
      const isBuiltin = Object.hasOwn(Backstitch.builtins, name);
      if (isBuiltin && mode === "GET") return emit("GET_BUILTIN", constant(name), span);
      if (isBuiltin) fail(`\`${name}\` is a built-in function`, span, `use a new variable: \`let my_${name} = ...\``);

      const known = [...Object.keys(Backstitch.builtins), ...globals];
      for (let s = fn; s; s = s.parent) for (const l of s.locals) known.push(l.name);
      const near = closest(name, known.filter((n) => !n.startsWith("(")));
      if (mode === "SET") fail(`\`${name}\` doesn't exist yet`, span, near ? `did you mean \`${near}\`? To make a new variable, write \`let ${name} = ...\`` : `create it first with \`let ${name} = ...\``);
      fail(`I don't know what \`${name}\` is`, span, near ? `did you mean \`${near}\`?` : `create it first with \`let ${name} = ...\`, or put quotes around it if it's text`);
    }

    // ---- statements ----
    function block(node) {
      openScope();
      node.body.forEach(statement);
      closeScope();
    }

    function statement(node) {
      switch (node.type) {
        case "Let":
          expression(node.value);
          if (fn.parent || fn.depth > 0) letLocal(node.name, node.nameSpan);
          else emit("DEFINE_GLOBAL", globals.indexOf(node.name), node.span);
          return;
        case "Function":
          if (!fn.parent && fn.depth === 0) return;    // top-level functions were created first, below
          emit("NOTHING", 0, node.nameSpan);           // the name exists before the body, so it can call itself
          letLocal(node.name, node.nameSpan);
          functionValue(node);
          useVariable("SET", node.name, node.nameSpan);
          return;
        case "Assign": return assign(node);
        case "ExpressionStatement":
          expression(node.expression);
          emit("POP", 1, node.span);
          return;
        case "If": {
          expression(node.test);
          const skip = emit("JUMP_IF_FALSE", 0, node.test.span);
          block(node.then);
          if (!node.otherwise) return patch(skip);
          const end = emit("JUMP");
          patch(skip);
          if (node.otherwise.type === "If") statement(node.otherwise); else block(node.otherwise);
          return patch(end);
        }
        case "While": {
          const start = here();
          expression(node.test);
          const exit = emit("JUMP_IF_FALSE", 0, node.test.span);
          loopBody(node.body, start);
          patch(exit);
          return endLoop();
        }
        case "For": return forLoop(node);
        case "Return":
          if (!fn.parent) fail("`return` only works inside a function", node.span, "use it between the `{ }` of an `fn`");
          if (node.value) expression(node.value); else emit("NOTHING", 0, node.span);
          emit("RETURN", 0, node.span);
          return;
        case "Break": case "Continue": {
          const word = node.type.toLowerCase();
          const loop = fn.loops[fn.loops.length - 1];
          if (!loop) fail(`\`${word}\` only works inside a loop`, node.span, "use it inside `while` or `for`");
          const extra = fn.locals.length - loop.locals;     // drop variables made inside the loop body
          if (extra) emit("POP", extra, node.span);
          const jump = emit("JUMP", loop.start, node.span);
          if (word === "break") loop.breaks.push(jump);
          return;
        }
      }
    }

    function loopBody(body, start, beforeBody) {
      fn.loops.push({ start, breaks: [], locals: fn.locals.length });
      openScope();
      if (beforeBody) beforeBody();
      block(body);
      closeScope();
      emit("JUMP", start);
    }
    function endLoop() {
      for (const jump of fn.loops.pop().breaks) patch(jump);
    }

    function forLoop(node) {
      const it = node.iterable;
      const header = { ...node.span, end: it.span.end };
      const overRange = it.type === "Range";
      openScope();                 // two hidden variables keep track of where the loop is
      if (overRange) {             // counting doesn't need a real list, so 1..1000000 is cheap
        expression(it.from);
        declareLocal("(next)");
        expression(it.to);
        declareLocal("(last)");
        emit("START_RANGE", 0, it.span);
      } else {
        expression(it);
        declareLocal("(items)");
        emit("START_LIST", 0, it.span);
        declareLocal("(position)");
      }
      const start = here();
      const exit = emit(overRange ? "NEXT_IN_RANGE" : "NEXT_IN_LIST", 0, header);
      loopBody(node.body, start, () => letLocal(node.name, node.nameSpan));
      patch(exit);
      endLoop();
      closeScope(header);
    }

    function assign(node) {
      const { target, op } = node;
      if (target.type === "Name") {
        if (op !== "=") useVariable("GET", target.name, target.span);
        expression(node.value);
        if (op !== "=") emit(BINARY[op[0]], 0, node.span);
        useVariable("SET", target.name, target.span);
        return;
      }
      expression(target.object);
      expression(target.index);
      if (op !== "=") { emit("COPY_PAIR", 0, target.span); emit("INDEX", 0, target.span); }
      expression(node.value);
      if (op !== "=") emit(BINARY[op[0]], 0, node.span);
      emit("SET_INDEX", 0, target.span);
    }

    // ---- expressions: each one leaves exactly one value on the stack ----
    function expression(node) {
      switch (node.type) {
        case "Number": case "String": return emit("CONST", constant(node.value), node.span);
        case "Boolean": return emit(node.value ? "TRUE" : "FALSE", 0, node.span);
        case "Nothing": return emit("NOTHING", 0, node.span);
        case "Name": return useVariable("GET", node.name, node.span);
        case "List":
          node.items.forEach(expression);
          return emit("LIST", node.items.length, node.span);
        case "Unary":
          expression(node.value);
          return emit(node.op === "-" ? "NEGATE" : "NOT", 0, node.span);
        case "Binary":
          expression(node.left);
          expression(node.right);
          return emit(BINARY[node.op], 0, node.span);
        case "Logic": {            // the right side only runs when it matters
          expression(node.left);
          const skip = emit(node.op === "and" ? "AND_JUMP" : "OR_JUMP", 0, node.left.span);
          expression(node.right);
          emit("CHECK_BOOL", 0, node.right.span);
          return patch(skip);
        }
        case "Range":
          expression(node.from);
          expression(node.to);
          return emit("RANGE", 0, node.span);
        case "Index":
          expression(node.object);
          expression(node.index);
          return emit("INDEX", 0, node.span);
        case "Call":
          expression(node.callee);
          node.args.forEach(expression);
          return emit("CALL", node.args.length, node.span);
        case "Function": return functionValue(node);
      }
    }

    function functionValue(node) {
      fn = newFunction(node.name, node.params, node.span);
      for (const name of node.params) declareLocal(name, node.nameSpan).isParam = true;
      node.body.body.forEach(statement);
      const last = node.body.body[node.body.body.length - 1];
      if (!last || last.type !== "Return") {
        emit("NOTHING", 0, node.body.end);
        emit("RETURN", 0, node.body.end);
      }
      const { proto, parent } = fn;
      fn = parent;
      emit("CLOSURE", fn.proto.protos.push(proto) - 1, node.nameSpan);
    }

    // ---- the whole program ----
    fn = newFunction(null, [], tree.span);
    for (const node of tree.body) {
      if (node.type !== "Let" && node.type !== "Function") continue;
      if (globals.includes(node.name)) alreadyExists(node.name, node.nameSpan);
      globals.push(node.name);
    }
    // Top-level functions are created first, so they can be called from anywhere, like methods in Java.
    for (const node of tree.body) {
      if (node.type !== "Function") continue;
      functionValue(node);
      emit("DEFINE_GLOBAL", globals.indexOf(node.name), node.nameSpan);
    }
    tree.body.forEach(statement);
    emit("HALT", 0, tree.end);
    return { main: fn.proto, globals };
  };

  // ---- reading bytecode back, for the debugger and tests ----
  const plural = (n, word) => (n === 1 ? word : `${n} ${word}s`);

  Backstitch.operandText = function (program, proto, address) {
    const op = OP_NAMES[proto.code[address]], arg = proto.code[address + 1];
    switch (OPS[op][0]) {
      case "constant": return op === "GET_BUILTIN" ? proto.constants[arg] : JSON.stringify(proto.constants[arg]);
      case "local": {
        const v = proto.variables.find((x) => x.slot === arg && address >= x.from - 2 && address < x.to);
        return v ? v.name : `slot ${arg}`;
      }
      case "captured": return proto.captures[arg].name;
      case "global": return program.globals[arg];
      case "function": return proto.protos[arg].name || "(no name)";
      case "address": return String(arg / 2);
      case "count": return String(arg);
      default: return "";
    }
  };

  Backstitch.explain = function (program, proto, address) {
    const op = OP_NAMES[proto.code[address]], arg = proto.code[address + 1];
    let shown = Backstitch.operandText(program, proto, address);
    if (op === "CALL") shown = plural(arg, "input");
    else if (op === "POP" || op === "LIST") shown = plural(arg, "value");
    else if (OPS[op][0] !== "address" && op !== "CONST") shown = `\`${shown}\``;
    let text = OPS[op][1].replace("{}", () => shown);
    if (op === "CALL" && arg === 0) text = "Call the function on top of the stack. A new frame starts.";
    if (op === "LIST" && arg === 0) text = "Put a new empty list on the stack.";
    return text;
  };

  Backstitch.disassemble = function (program, proto) {
    const lines = [];
    for (let a = 0; a < proto.code.length; a += 2) {
      lines.push(`${OP_NAMES[proto.code[a]]} ${Backstitch.operandText(program, proto, a)}`.trim());
    }
    return lines;
  };

  // Source text in, program out. Also turns "nested far too deeply" into a friendly error.
  Backstitch.build = function (source) {
    source = source.replace(/\r\n?/g, "\n");
    try {
      const tree = Backstitch.parse(source);
      return { source, tree, program: Backstitch.compile(tree) };
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      throw new StitchError("grammar", "This program is nested too deeply for me to follow",
        { line: 1, col: 1, start: 0, end: 1 }, "split long expressions into smaller steps");
    }
  };

  Backstitch.OP = OP;
  Backstitch.OP_NAMES = OP_NAMES;
})();
