// Every test. Run them with `python dev/run_tests.py`, or open dev/tests.html in a browser.
// The Python script splits them into parts (?part=1/4) that run at the same time.
"use strict";
(async function () {
  const B = Backstitch, log = [];
  const tests = [];
  const test = (name, body) => tests.push({ name, body });
  function same(actual, expected, what) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${what || "values differ"}\n      got      ${a}\n      expected ${e}`);
  }
  function run(source, options) {
    const vm = new B.VM(B.build(source).program, options);
    vm.run(B.LIMITS.runSteps);
    if (vm.error) throw vm.error;
    if (!vm.done) throw new Error("did not finish");
    return vm;
  }
  const out = (source) => run(source).output;
  function errorFrom(source) {
    try { run(source); } catch (err) { if (err instanceof B.StitchError) return err; throw err; }
    throw new Error("expected an error from: " + source);
  }

  // The whole state of a machine as text. Two machines in the same state give the same text.
  function snapshot(vm) {
    const seen = new Map();
    const show = (v) => {
      if (v === undefined) return "unset";
      if (v === null || typeof v !== "object") return Object.is(v, -0) ? "-0" : JSON.stringify(v);
      if (v instanceof B.Builtin) return "builtin " + v.name;
      if (seen.has(v)) return "@" + seen.get(v);
      seen.set(v, seen.size);
      const tag = "@" + seen.get(v) + "=";
      if (v instanceof B.List) return `${tag}list#${v.id}[${v.items.map(show)}]`;
      if (v instanceof B.Box) return `${tag}box(${show(v.value)})`;
      return `${tag}closure#${v.id}(${v.boxes.map(show)})`;
    };
    return [vm.steps, vm.done, vm.nextId, vm.memory, vm.printed, vm.random, JSON.stringify(vm.pen), JSON.stringify(vm.output),
      JSON.stringify(vm.shapes), vm.frames.map((f) => `${f.proto.name}@${f.base}:${f.ip}(${f.boxes.map(show)})`),
      vm.frames[vm.frames.length - 1] === vm.frame, vm.stack.map(show), vm.globals.map(show), vm.undo.length, vm.marks.length].join("\n");
  }

  // ---------- stage 1: lexer ----------
  const words = (s) => B.lex(s).map((t) => (t.type === "newline" ? "\\n" : t.value));
  test("lexer: names, numbers, symbols", () => same(words("let x2 = 3.5 <= 4"), ["let", "x2", "=", 3.5, "<=", 4, ""]));
  test("lexer: 1..10 is a range, not a decimal", () => same(words("1..10"), [1, "..", 10, ""]));
  test("lexer: comments vanish and escapes work", () => same(words('"a\\n\\"b" # hi'), ['a\n"b', ""]));
  test("lexer: newlines are ignored inside ( ) but not inside { }", () =>
    same(words("f(1,\n2)\nfn(){\nx}"), ["f", "(", 1, ",", 2, ")", "\\n", "fn", "(", ")", "{", "\\n", "x", "}", ""]));
  test("lexer: every token knows its line and column", () => {
    const t = B.lex("a\n  bc")[2];
    same([t.span.line, t.span.col, t.span.start, t.span.end], [2, 3, 4, 6]);
  });
  test("lexer: highlighter mode never throws", () => {
    for (const s of ['"open', "§ && ;", "3x", '"\\q"', '"\\', "'"]) B.lex(s, { tolerant: true });
  });

  // ---------- stage 2: parser ----------
  const shape = (n) => {
    switch (n.type) {
      case "Number": case "Boolean": return String(n.value);
      case "Name": return n.name;
      case "Unary": return `(${n.op} ${shape(n.value)})`;
      case "Binary": case "Logic": return `(${n.op} ${shape(n.left)} ${shape(n.right)})`;
      case "Range": return `(.. ${shape(n.from)} ${shape(n.to)})`;
      case "Call": return `(call ${[n.callee, ...n.args].map(shape).join(" ")})`;
      case "Index": return `(item ${shape(n.object)} ${shape(n.index)})`;
      default: return n.type;
    }
  };
  for (const [source, expected] of [
    ["1 + 2 * 3", "(+ 1 (* 2 3))"], ["(1 + 2) * 3", "(* (+ 1 2) 3)"], ["8 - 3 - 2", "(- (- 8 3) 2)"],
    ["2 ^ 3 ^ 2", "(^ 2 (^ 3 2))"], ["-2 ^ 2", "(- (^ 2 2))"], ["2 ^ -1", "(^ 2 (- 1))"],
    ["a or b and not c == d", "(or a (and b (not (== c d))))"], ["1..n - 1", "(.. 1 (- n 1))"],
    ["f(1)(2)[3]", "(item (call (call f 1) 2) 3)"], ["-x[0]", "(- (item x 0))"],
  ]) test(`parser: ${source}`, () => same(shape(B.parse("let r = " + source).body[0].value), expected));
  test("parser: else may start on a new line", () => same(B.parse("if a { }\n\nelse if b { }\nelse { }").body.length, 1));
  test("parser: spans cover the exact source", () => {
    const s = "let r = (a + 1) * f(2)", v = B.parse(s).body[0].value;
    same([s.slice(v.span.start, v.span.end), s.slice(v.left.span.start, v.left.span.end)], ["(a + 1) * f(2)", "(a + 1)"]);
  });

  // ---------- stage 3: compiler ----------
  const code = (s, pick) => { const { program } = B.build(s); return B.disassemble(program, pick ? pick(program.main) : program.main); };
  test("compiler: expression order", () => same(code("let r = 2 + 3 * 4"),
    ["CONST 2", "CONST 3", "CONST 4", "MULTIPLY", "ADD", "DEFINE_GLOBAL r", "HALT"]));
  test("compiler: if / else jumps", () => same(code("if true { print(1) } else { print(2) }"),
    ["TRUE", "JUMP_IF_FALSE 7", "GET_BUILTIN print", "CONST 1", "CALL 1", "POP 1", "JUMP 11", "GET_BUILTIN print", "CONST 2", "CALL 1", "POP 1", "HALT"]));
  test("compiler: plain locals stay on the stack", () => same(code("fn f(a) { let b = a\n return b }", (m) => m.protos[0]),
    ["GET_LOCAL a", "LET b", "GET_LOCAL b", "RETURN"]));
  test("compiler: a variable used by an inner function gets a box", () => {
    same(code("fn f() { let b = 1\n b = 2\n return fn() { return b } }", (m) => m.protos[0]),
      ["CONST 1", "LET_BOX b", "CONST 2", "SET_BOX b", "CLOSURE (no name)", "RETURN"]);
    same(code("fn f() { let b = 1\n return fn() { return b } }", (m) => m.protos[0].protos[0]), ["GET_CAPTURED b", "RETURN"]);
  });
  test("compiler: every instruction has a source position and an explanation", () => {
    for (const ex of B.examples) {
      const { program } = B.build(ex.code);
      (function check(proto) {
        same(proto.spans.length, proto.code.length / 2);
        for (let a = 0; a < proto.code.length; a += 2) {
          if (!proto.spans[a / 2] || /undefined|\{\}|slot \d/.test(B.explain(program, proto, a))) throw new Error(`${ex.id} instruction ${a / 2}: ${B.explain(program, proto, a)}`);
        }
        proto.protos.forEach(check);
      })(program.main);
    }
  });

  // ---------- stage 4: running programs ----------
  for (const [name, source, expected] of [
    ["text joins with anything", 'print("a" + 1 + true + [1, "b"] + nothing)', ['a1true[1, "b"]nothing']],
    ["% follows the sign of the right side", "print(7 % 3, -1 % 12, 5.5 % 2)", ["1 11 1.5"]],
    ["and / or skip the right side", "print(false and 1 / 0 > 1, true or 1 / 0 > 1)", ["false true"]],
    ["while with break and continue", "let i = 0\nwhile true {\n i += 1\n if i == 2 { continue }\n if i > 4 { break }\n print(i)\n}", ["1", "3", "4"]],
    ["break cleans up variables inside loops", "for i in 1..3 { let a = i\n for j in 1..3 { let b = j\n if b == a { break }\n print(a, b) } }\nlet z = 9\nprint(z)", ["2 1", "3 1", "3 2", "9"]],
    ["an upside-down range is empty", "for i in 5..1 { print(i) }\nprint(len(5..1), 1..4)", ["0 [1, 2, 3, 4]"]],
    ["for over lists and text", 'for x in [1, "b"] { print(x) }\nfor c in "hi" { print(c) }', ["1", "b", "h", "i"]],
    ["lists are shared, not copied", "let a = [1]\nlet b = a\npush(b, 2)\na[0] = 9\nprint(b)\nprint(pop(a), b)", ["[9, 2]", "2 [9]"]],
    ["changing list items with +=", "let a = [1, 2]\na[1] += 5\na[0] *= 3\nprint(a)", ["[3, 7]"]],
    ["lists compare by contents", "print([1, [2]] == [1, [2]], [1] == [2], [1] != [1, 2], 1 == \"1\")", ["true false true false"]],
    ["functions can be used before their line", "print(twice(4))\nfn twice(n) { return n * 2 }", ["8"]],
    ["functions can call each other", "fn even(n) { if n == 0 { return true }\n return odd(n - 1) }\nfn odd(n) { if n == 0 { return false }\n return even(n - 1) }\nprint(even(10), odd(10))", ["true false"]],
    ["a function without return gives nothing", "fn f() { }\nprint(f())", ["nothing"]],
    ["inner functions can call themselves", "fn f() { fn g(n) { if n == 0 { return 0 }\n return n + g(n - 1) }\n return g(4) }\nprint(f())", ["10"]],
    ["two closures share one variable", "fn pair() { let n = 0\n return [fn() { n += 1 }, fn() { return n }] }\nlet p = pair()\np[0]()\np[0]()\nprint(p[1](), pair()[1]())", ["2 0"]],
    ["closures remember inputs, through two levels", "fn a(x) { return fn(y) { return fn(z) { return x + y * z } } }\nprint(a(1)(2)(3))", ["7"]],
    ["each loop turn has its own variable", "let fs = []\nfor i in 1..3 { push(fs, fn() { return i }) }\nprint(fs[0](), fs[1](), fs[2]())", ["1 2 3"]],
    ["inner variables hide outer ones", "let x = 1\nif true { let x = 2\n print(x) }\nprint(x)", ["2", "1"]],
    ["a local can reuse a built-in's name", "fn f() { let max = max(1, 2)\n return max }\nprint(f())", ["2"]],
    ["a list inside itself prints safely", "let a = [1]\npush(a, a)\nprint(a)", ["[1, [...]]"]],
    ["built-ins", 'print(slice([1, 2, 3], 1, 3), slice("hello", 1, 3), number("4.5") + 1, text(5) + "!", floor(-1.5), round(2.5), abs(-3), sqrt(16), sin(30) < 0.51, cos(90), min(1, 2), max(1, 2))',
      ["[2, 3] el 5.5 5! -2 3 3 4 true 0 1 2"]],
  ]) test("runs: " + name, () => same(out(source), expected));

  test("random: same seed, same numbers, always in range", () => {
    const s = "let r = []\nfor i in 1..200 { push(r, random(1, 6)) }\nprint(r)";
    same(run(s, { seed: 7 }).output, run(s, { seed: 7 }).output);
    if (run(s, { seed: 8 }).output[0] === run(s, { seed: 7 }).output[0]) throw new Error("seed ignored");
    same([...new Set(JSON.parse(run(s, { seed: 7 }).output[0]))].sort(), [1, 2, 3, 4, 5, 6]);
  });
  test("drawing: a square ends where it began", () => {
    const vm = run('thread("red")\nfor i in 1..4 { stitch(10)\n turn(90) }');
    same([vm.pen.x, vm.pen.y, vm.pen.facing], [0, 0, 0]);
    same(vm.shapes[1], { kind: "line", x1: 0, y1: 10, x2: 10, y2: 10, color: B.THREADS.red, width: 2 });
  });

  // ---------- examples ----------
  const EXPECTED = {
    "first-stitches": { output: ["Sewed a star with 8 points"], shapes: 16 },
    fibonacci: { output: [0, 1, 1, 2, 3, 5, 8, 13].map((f, i) => `fib(${i}) = ${f}`), shapes: 0 },
    tree: { output: [], shapes: 255 },
    sorting: { last: "pass 6 [5, 7, 12, 23, 32, 34, 62]", shapes: 7 },
    closures: { output: ["1 2 3", "10 20", "ones is still at 3", "[1, 4, 9, 16, 25]"], shapes: 0 },
    primes: { output: ["17 primes up to 60", "[2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59]"], shapes: 0 },
    sashiko: { output: [], shapes: 5 * 5 * 6 * 4 },
    "random-walk": { shapes: 401 },
  };
  for (const ex of B.examples) test(`example: ${ex.title}`, () => {
    const vm = run(ex.code), want = EXPECTED[ex.id];
    if (want.output) same(vm.output, want.output);
    if (want.last) same(vm.output[vm.output.length - 1], want.last);
    same(vm.shapes.length, want.shapes, "number of stitches");
    if (vm.steps > B.LIMITS.historySteps) throw new Error("too long for the debugger");
    if (vm.stack.length) throw new Error("left values on the stack");
    return `${vm.steps} steps`;
  });

  // ---------- error messages: [program, line, text under the pointer, part of message, part of hint] ----------
  for (const [source, line, under, message, hint] of [
    ['let x = "abc', 1, '"abc', "never ends", 'closing `"`'],
    ["let a = 1\nlet b = a && a", 2, "&&", "`&&`", "`and`"],
    ["let x = 5;", 1, ";", "don't end with `;`", "delete"],
    ["let x = 3y", 1, "3y", "isn't a number or a name", "*"],
    ["print(1 + )", 1, ")", "expected a value", ""],
    ["let x =\n", 1, "=", "stops too early", "after `=`"],
    ["let x = 1\nif x = 1 { }", 2, "=", "expected `{`", "`==`"],
    ["let x = 1\nx == 2", 2, "x == 2", "does nothing", "single `=`"],
    ["let x = 1\nx++", 2, "++", "`++`", "+= 1"],
    ["let x = 1\nprint(1 < x < 5)", 2, "<", "chained", "`and`"],
    ["while true {\n print(1)", 1, "{", "never closed", "}"],
    ["print(1))", 1, ")", "line to end", ""],
    ["print((1 + 2)", 1, "(", "never closed", ")"],
    ["function add(a) { }", 1, "function", "isn't used here", "fn name()"],
    ["whlie true { }", 1, "whlie", "don't understand", "`while`"],
    ['print "hi"', 1, '"hi"', "line to end", "print(...)"],
    ["let count = 1\nprint(coutn)", 2, "coutn", "don't know what `coutn` is", "`count`"],
    ["prnt(1)", 1, "prnt", "don't know", "`print`"],
    ["total = 5", 1, "total", "doesn't exist yet", "let total"],
    ["let a = 1\nlet a = 2", 2, "a", "already exists", "drop the `let`"],
    ["fn f(a) { let a = 1 }", 1, "a", "already exists", ""],
    ["return 1", 1, "return 1", "inside a function", ""],
    ["break", 1, "break", "inside a loop", ""],
    ["fn f() { }\nfor i in 1..2 { let g = fn() { break } }", 2, "break", "inside a loop", ""],
    ["let a = [1, 2]\nprint(a[2])", 2, "a[2]", "no item 2: this list has 2 items, numbered 0 to 1", "starts at 0"],
    ["let a = []\na[0] = 1", 2, "a[0]", "empty", "len"],
    ["let n = 0\nprint(5 / n)", 2, "5 / n", "divide by zero", "if"],
    ['print("5" * 2)', 1, '"5" * 2', "left side is text", "number(...)"],
    ["print([1] + 2)", 1, "[1] + 2", "can't add a list and a number", "push"],
    ["if 1 { }", 1, "1", "needs true or false, but got a number", ""],
    ["fn add(a, b) { return a + b }\nadd(1)", 2, "add(1)", "needs 2 inputs, but got 1", ""],
    ["sqrt(1, 2)", 1, "sqrt(1, 2)", "needs 1 input, but got 2", "sqrt(n)"],
    ["let x = 5\nx()", 2, "x()", "can't call a number", ""],
    ["fn f(n) { return f(n + 1) }\nf(1)", 1, "f(n + 1)", "calls deep", "base case"],
    ["print(x)\nlet x = 1", 1, "x", "before it has a value", "higher up"],
    ["for i in 5 { }", 1, "5", "can't loop over a number", "1..5"],
    ['thread("rde")', 1, 'thread("rde")', "don't have", '"red"'],
    ["print(sqrt(-1))", 1, "sqrt(-1)", "no real-number answer", ""],
    ["print(10 ^ 400)", 1, "10 ^ 400", "too big", ""],
    ["while true { print(1) }", 1, "print(1)", "printed too much", ""],
    ["let a = [1]\nwhile true { a = a + a }", 2, "a + a", "too long", ""],
    ["let a = 1..50000\nwhile true { let b = a + [1] }", 2, "a + [1]", "too much memory", ""],
    ["(".repeat(20000), 1, "(", "nested too deeply", ""],
  ]) test(`error: ${source.replace(/\n/g, " / ").slice(0, 60)}`, () => {
    const err = errorFrom(source);
    same([err.span.line, source.slice(err.span.start, err.span.end)], [line, under], err.message);
    if (!err.message.includes(message)) throw new Error("message: " + err.message);
    if (!err.hint.includes(hint)) throw new Error("hint: " + err.hint);
    if (!err.hint) throw new Error("no suggestion");
  });
  test("error: the pointer lines up", () => same(B.pointer("let x = 1\nprint(  y)", errorFrom("let x = 1\nprint(  y)").span), "2 | print(  y)\n  |         ^"));
  test("error: lists the calls it was inside", () =>
    same(errorFrom("fn a() { return 1 / 0 }\nfn b() {\n return a()\n}\nb()").calls, [{ name: "a", line: 3 }, { name: "b", line: 5 }]));
  test("an endless loop stops at the step limit", () => {
    const vm = new B.VM(B.build("while true { }").program);
    if (!vm.run(100000)) throw new Error("stopped early");
    same([vm.steps, vm.done], [100000, false]);
  });

  // ---------- stepping back ----------
  const TRICKY = `let log = []
fn worker(name) {
  let n = 0
  fn again(k) { if k > 0 { n += k
      again(k - 1) } }
  return fn(x) { n += x
    again(2)
    log[0] = [name, n, log[0]]
    push(log, random(1, 100))
    if len(log) > 3 { pop(log) }
    return n }
}
push(log, "start")
let w = worker("w")
for i in 1..3 { for c in "ab" { let t = i
    if c == "b" { continue }
    print(c, w(t), not (t > 1 and true), -t) } }
thread(20)
width(3)
stitch(5)
knot(2)
moveto(1, 1)
log[1] += 1
print(log == [1], 1..3)`;
  const programs = [...B.examples.map((e) => [e.title, e.code]), ["tricky mix", TRICKY], ["one that ends in an error", TRICKY + "\nlet z = [1, 2][5]"]];
  for (const [name, source] of programs) test(`step back: ${name} restores every state exactly`, () => {
    const vm = new B.VM(B.build(source).program, { seed: 5, history: true });
    // Long programs are sampled: all of the first 1,500 states, then every 53rd.
    const keep = (n) => n < 1500 || n % 53 === 0;
    const states = new Map([[0, snapshot(vm)]]);
    while (vm.step()) if (keep(vm.steps)) states.set(vm.steps, snapshot(vm));
    const total = vm.steps, end = snapshot(vm), error = vm.error && vm.error.message;
    let compared = 0;
    const compare = () => {
      if (!states.has(vm.steps)) return;
      compared++;
      if (snapshot(vm) !== states.get(vm.steps)) throw new Error(`state ${vm.steps} differs\n${snapshot(vm)}\n---\n${states.get(vm.steps)}`);
    };
    while (vm.stepBack()) compare();
    same(vm.steps, 0);
    while (vm.step()) compare();           // and forward again: the future is the same too
    same([vm.steps, vm.error && vm.error.message], [total, error]);
    if (snapshot(vm) !== end) throw new Error("the end differs after a round trip");
    for (let i = 0, r = 1; i < 300; i++) { // zig-zag from the end
      r = (r * 48271) % 2147483647;
      for (let k = r % 40; k > 0; k--) (r & 64 ? vm.step() : vm.stepBack());
      compare();
    }
    return `${total} steps, ${compared} states compared`;
  });
  test("stepping by line stops at the same places in both directions", () => {
    for (const [name, source] of programs) {
      const vm = new B.VM(B.build(source).program, { seed: 5, history: true });
      vm.run(B.LIMITS.historySteps);
      const total = vm.steps;
      while (vm.stepBack());
      const forward = [0], back = [total];
      while (vm.steps < total) { vm.lineForward(total); forward.push(vm.steps); }
      while (vm.steps > 0) { vm.lineBack(); back.push(vm.steps); }
      same(back.reverse(), forward, name);
    }
  });
  test("history doesn't change what a program does", () => {
    for (const [, source] of programs.slice(0, 9)) {
      const a = run(source, { seed: 3 }), b = run(source, { seed: 3, history: true });
      same([a.steps, a.output, a.shapes], [b.steps, b.output, b.shapes]);
    }
  });

  // ---------- share links ----------
  test("share: round trip, including emoji", () => {
    for (const s of ["", "print(1)", 'print("héllo 🧵 ↶")\n\tx', ...B.examples.map((e) => e.code)]) {
      const link = B.encodeProgram(s);
      if (!/^[\w-]*$/.test(link)) throw new Error("not safe in a link: " + link);
      same(B.decodeProgram(link), s);
    }
    same(B.decodeProgram("%%%"), null);
  });

  // ---------- with help from run_tests.py ----------
  if (location.search.includes("report")) {
    const expressions = await (await fetch("expressions.json")).json();
    test(`${expressions.length} random expressions agree with Python`, () => {
      let zero = 0;
      for (const [source, answer] of expressions) {
        let ours;
        const vm = new B.VM(B.build("let answer = " + source).program);
        vm.run(1e6);
        if (vm.error) { ours = /divide by zero/.test(vm.error.message) || /too big/.test(vm.error.message) ? "divide by zero" : vm.error.message; zero++; }
        else ours = vm.globals[0];
        const close = typeof ours === "number" && typeof answer === "number" && Math.abs(ours - answer) <= 1e-9 * Math.max(1, Math.abs(answer));
        if (ours !== answer && !close) throw new Error(`${source}\n      got ${ours}, Python says ${answer}`);
      }
      return `${zero} of them divide by zero, and both say so`;
    });
    const guide = new DOMParser().parseFromString(await (await fetch("../guide.html")).text(), "text/html");
    const page = new DOMParser().parseFromString(await (await fetch("../index.html")).text(), "text/html");
    test("page: the starter program in the HTML matches the first example, colours included", () => {
      const { code } = B.examples[0];
      same(page.querySelector("#editor .input").textContent, code);
      same([...page.querySelectorAll("#editor .line")].map((l) => l.textContent).join("\n"), code);
      same([...page.querySelectorAll("#editor .colors span")].map((s) => [s.className, s.textContent]),
        B.lex(code, { tolerant: true }).map((t) => ["t-" + (t.type === "name" && code[t.span.end] === "(" ? "call" : t.type), code.slice(t.span.start, t.span.end)]));
    });
    test("guide: every example runs", () => {
      const blocks = [...guide.querySelectorAll("pre.try")];
      if (blocks.length < 5) throw new Error("only found " + blocks.length);
      for (const b of blocks) run(b.textContent);
      return `${blocks.length} snippets`;
    });
    test("guide: every built-in is listed", () => {
      const text = guide.body.textContent;
      for (const b of Object.values(B.builtins)) if (!text.includes(b.usage)) throw new Error("missing " + b.usage);
    });
  }

  // ---------- run them ----------
  const params = new URLSearchParams(location.search);
  const reporting = params.has("report");
  const [part, parts] = (params.get("part") || "1/1").split("/").map(Number);
  const post = (path, data) => fetch(path, { method: "POST", body: JSON.stringify(data) });
  let passed = 0, failed = 0;
  for (let i = part - 1; i < tests.length; i += parts) {
    const { name, body } = tests[i], start = performance.now();
    if (reporting) await post("starting", { part, name });     // so a stuck test can be named
    try {
      const extra = body();
      passed++;
      log.push(`ok    ${name}${extra ? ` (${extra})` : ""}`);
    } catch (err) {
      failed++;
      log.push(`FAIL  ${name}\n      ${err.stack || err}`);
    }
    const seconds = (performance.now() - start) / 1000;
    if (seconds > 2) log.push(`      slow: ${seconds.toFixed(1)} s`);
  }
  document.getElementById("log").textContent = log.join("\n");
  document.getElementById("summary").textContent = `${passed} passed, ${failed} failed`;
  if (reporting) await post("results", { part, log: log.join("\n"), passed, failed });
})();
