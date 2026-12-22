// The built-in functions. min and max say how many inputs each one takes.
// `run` gets the virtual machine and the inputs. Anything it changes goes through the machine's own
// methods, which is what lets the debugger undo it.
"use strict";
(function () {
  const THREADS = { white: "#f4f1e8", red: "#ff6b5e", orange: "#ff9f45", gold: "#f7cf5b", green: "#7fd67a",
    teal: "#4fd1c5", blue: "#6fb1ff", purple: "#b79bff", pink: "#ff9ecb", brown: "#c99768", gray: "#a9b3c9", black: "#0b1020" };

  const { closest } = Backstitch;
  const builtins = {};
  function define(usage, min, max, about, run) {
    const name = usage.slice(0, usage.indexOf("("));
    builtins[name] = { usage, min, max, about, run };
  }
  function needNumber(vm, name, value) {
    if (typeof value !== "number") {
      vm.fail(`\`${name}\` needs a number, but got ${Backstitch.typeName(value)}`,
        typeof value === "string" ? "turn text into a number with `number(...)`" : `write it like \`${builtins[name].usage}\``);
    }
    return value;
  }
  function needList(vm, name, value) {
    if (!(value instanceof Backstitch.List)) vm.fail(`\`${name}\` needs a list, but got ${Backstitch.typeName(value)}`, `write it like \`${builtins[name].usage}\``);
    return value;
  }
  const math = (usage, about, f) => define(usage, 1, 1, about, function (vm, [n]) {
    return vm.checkNumber(f(needNumber(vm, usage.slice(0, usage.indexOf("(")), n)));
  });

  // ---- everyday ----
  define("print(value, ...)", 0, 50, "Show values in the output, with a space between them.", (vm, args) => {
    vm.print(args.map((a) => Backstitch.format(a)).join(" "));
  });
  define("len(list)", 1, 1, "How many items are in a list, or letters in some text.", (vm, [v]) => {
    if (typeof v === "string") return v.length;
    return needList(vm, "len", v).items.length;
  });
  define("push(list, item)", 2, 2, "Add an item to the end of a list.", (vm, [list, item]) => {
    needList(vm, "push", list);
    vm.count(0, 1);
    vm.addItem(list, item);
  });
  define("pop(list)", 1, 1, "Remove the last item of a list and give it back.", (vm, [list]) => {
    if (!needList(vm, "pop", list).items.length) vm.fail("There is nothing to pop: this list is empty", "check `len(list) > 0` first");
    return vm.removeItem(list);
  });
  define("slice(list, from, to)", 3, 3, "A copy of items `from` up to but not including `to`, like substring in Java.", (vm, [v, from, to]) => {
    needNumber(vm, "slice", from); needNumber(vm, "slice", to);
    const items = typeof v === "string" ? v : needList(vm, "slice", v).items;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > items.length || from > to) {
      vm.fail(`I can't slice from ${from} to ${to}: the length is ${items.length}`, "use whole numbers with 0 <= from <= to <= length");
    }
    const part = items.slice(from, to);
    return typeof v === "string" ? part : vm.newList(part);
  });
  define("text(value)", 1, 1, "Turn any value into text.", (vm, [v]) => {
    const text = Backstitch.format(v);
    vm.count(0, text.length);
    return text;
  });
  define("number(text)", 1, 1, "Turn text into a number.", (vm, [v]) => {
    if (typeof v === "number") return v;
    if (typeof v !== "string" || !/^\s*-?\d+(\.\d+)?\s*$/.test(v)) vm.fail(`I can't turn ${Backstitch.format(v, true, 40)} into a number`, "it should look like `\"42\"` or `\"3.5\"`");
    return vm.checkNumber(Number(v));
  });

  // ---- maths ----
  math("floor(n)", "Round down to a whole number.", Math.floor);
  math("round(n)", "Round to the nearest whole number.", Math.round);
  math("abs(n)", "Distance from zero: `abs(-3)` is 3.", Math.abs);
  math("sqrt(n)", "Square root.", Math.sqrt);
  // Exact at the quarter turns, where Math.sin(Math.PI) would give 0.00000000000000012.
  const sine = (degrees) => {
    const d = ((degrees % 360) + 360) % 360;
    return d % 180 === 0 ? 0 : d === 90 ? 1 : d === 270 ? -1 : Math.sin(d * Math.PI / 180);
  };
  const cosine = (degrees) => sine(degrees + 90);
  math("sin(degrees)", "Sine of an angle in degrees.", sine);
  math("cos(degrees)", "Cosine of an angle in degrees.", cosine);
  define("min(a, b)", 2, 2, "The smaller of two numbers.", (vm, [a, b]) => Math.min(needNumber(vm, "min", a), needNumber(vm, "min", b)));
  define("max(a, b)", 2, 2, "The bigger of two numbers.", (vm, [a, b]) => Math.max(needNumber(vm, "max", a), needNumber(vm, "max", b)));
  define("random(low, high)", 2, 2, "A random whole number from low to high, including both.", (vm, [low, high]) => {
    needNumber(vm, "random", low); needNumber(vm, "random", high);
    if (!Number.isInteger(low) || !Number.isInteger(high) || low > high) vm.fail(`I can't pick a whole number from ${low} to ${high}`, "write the smaller whole number first, like `random(1, 6)`");
    return low + Math.floor(vm.nextRandom() * (high - low + 1));
  });

  // ---- drawing: a needle that starts in the middle of the cloth, facing up ----
  function moveTo(vm, x, y, sew) {
    const { pen } = vm;
    x = Math.round(x * 1e9) / 1e9; y = Math.round(y * 1e9) / 1e9;    // hide tiny rounding errors
    if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) vm.fail("The needle went too far off the cloth", "keep positions under a million");
    if (sew) vm.draw({ kind: "line", x1: pen.x, y1: pen.y, x2: x, y2: y, color: pen.color, width: pen.width });
    vm.setPen({ x, y });
  }
  const ahead = (vm, distance, sew) => {
    const { x, y, facing } = vm.pen;
    moveTo(vm, x + distance * sine(facing), y + distance * cosine(facing), sew);
  };
  define("stitch(distance)", 1, 1, "Move the needle forward, sewing a line.", (vm, [d]) => ahead(vm, needNumber(vm, "stitch", d), true));
  define("hop(distance)", 1, 1, "Move the needle forward without sewing.", (vm, [d]) => ahead(vm, needNumber(vm, "hop", d), false));
  define("turn(degrees)", 1, 1, "Turn right. A negative number turns left.", (vm, [d]) => {
    vm.setPen({ facing: (((vm.pen.facing + needNumber(vm, "turn", d)) % 360) + 360) % 360 });
  });
  define("face(degrees)", 1, 1, "Point a fixed way, like a compass: 0 is up, 90 is right.", (vm, [d]) => {
    vm.setPen({ facing: ((needNumber(vm, "face", d) % 360) + 360) % 360 });
  });
  define("moveto(x, y)", 2, 2, "Jump to a point without sewing. The middle is 0, 0 and y goes up.", (vm, [x, y]) => {
    moveTo(vm, needNumber(vm, "moveto", x), needNumber(vm, "moveto", y), false);
  });
  define("knot(size)", 1, 1, "Sew a round dot where the needle is.", (vm, [size]) => {
    if (needNumber(vm, "knot", size) < 0 || size > 1000) vm.fail(`A knot can't have size ${size}`, "use a size from 0 to 1000");
    vm.draw({ kind: "knot", x: vm.pen.x, y: vm.pen.y, size, color: vm.pen.color });
  });
  define("thread(color)", 1, 1, "Change the thread: a name like \"gold\", or a number from 0 to 360 around the colour wheel.", (vm, [c]) => {
    if (typeof c === "number") return vm.setPen({ color: `hsl(${((c % 360) + 360) % 360} 85% 70%)` });
    if (typeof c === "string" && Object.hasOwn(THREADS, c)) return vm.setPen({ color: THREADS[c] });
    if (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)) return vm.setPen({ color: c });
    const near = typeof c === "string" && closest(c, Object.keys(THREADS));
    vm.fail(`I don't have ${Backstitch.format(c, true, 40)} thread`, near ? `did you mean \`"${near}"\`?` : `pick one of ${Object.keys(THREADS).join(", ")}, or a number from 0 to 360`);
  });
  define("width(size)", 1, 1, "Change how thick the thread is.", (vm, [w]) => {
    if (needNumber(vm, "width", w) <= 0 || w > 100) vm.fail(`Thread can't be ${w} wide`, "use a width from 0.5 to 100");
    vm.setPen({ width: w });
  });

  Object.assign(Backstitch, { builtins, THREADS });
})();
