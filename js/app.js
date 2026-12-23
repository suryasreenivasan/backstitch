// The playground page: connects the buttons to the language.
"use strict";
(function () {
  const B = Backstitch;
  const $ = (id) => document.getElementById(id);
  const count = (n) => n.toLocaleString("en-US");

  let job = 0;                 // goes up whenever a run starts or stops, so an older run knows to quit
  let running = false;
  let session = null;          // the open debugger, if any
  let playing = 0;             // timer of the Play button
  let last = { source: null, seed: 1 };

  const cloth = new B.Cloth($("cloth"), $("cloth-hint"));
  const editor = new B.Editor($("editor"), () => {
    stop();
    closeDebugger();
    clearProblem();
    try { localStorage.setItem("backstitch-draft", editor.value); } catch { /* storage may be blocked */ }
    clearTimeout(editor.treeTimer);
    if (!$("tree-pane").hidden) editor.treeTimer = setTimeout(updateTree, 300);
  });

  // ---- small helpers ----
  function toast(text) {
    $("toast").textContent = text;
    $("toast").classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $("toast").classList.remove("show"), 3200);
  }
  // After a mistake stops a program from starting, whatever is on show belongs to an earlier run.
  let ranBefore = false;
  function markStale(line) {
    const stale = line !== null && ranBefore;
    $("results").classList.toggle("stale", stale);
    $("stale").hidden = !stale;
    $("stale").textContent = stale ? `This is from your last run. The new code couldn't start because of the mistake on line ${line}.` : "";
  }
  const pause = () => new Promise((go) => setTimeout(go, 0));
  function showOutput(lines) {
    const box = $("output"), text = lines.join("\n");
    if (box.textContent === text) return;
    box.textContent = text;
    box.scrollTop = box.scrollHeight;
  }

  function clearProblem() {
    $("problem").hidden = true;
    editor.mark(null);
  }
  function showProblem(err, source) {
    const box = $("problem");
    const line = (tag, text) => { const n = document.createElement(tag); n.append(...(tag === "pre" ? [text] : B.withCode(text))); return n; };
    const parts = [line("strong", `Line ${err.span.line}: ${err.message}`), line("pre", B.pointer(source, err.span))];
    if (err.hint) parts.push(line("p", "Try: " + err.hint));
    if (err.calls.length) {
      const calls = err.calls.slice(0, 4).map((c) => `${c.name} (called on line ${c.line})`).join(", in ");
      parts.push(line("p", `Happened in ${calls}${err.calls.length > 4 ? ", …" : ""}`));
    }
    box.replaceChildren(...parts);
    box.hidden = false;
    editor.mark(err.span, "error");
  }

  // Compiles the program, or shows what is wrong with it.
  function build() {
    clearProblem();
    try {
      const built = B.build(editor.value);
      markStale(null);
      ranBefore = true;
      return built;
    } catch (err) {
      if (!(err instanceof B.StitchError)) throw err;
      showProblem(err, editor.value);
      markStale(err.span.line);
      $("status").textContent = "not run";
      return null;
    }
  }

  // Runs in short slices with breaks in between, so the page keeps responding even during an endless loop.
  async function finish(vm, maxSteps, onSlice) {
    const mine = ++job;
    running = true;
    $("run").textContent = "Stop";
    let more = true;
    while (more && vm.steps < maxSteps) {
      more = vm.run(maxSteps, 14);
      if (onSlice) onSlice();
      if (more) await pause();
      if (mine !== job) return false;
    }
    stop();
    return true;
  }
  function stop() {
    job++;
    running = false;
    $("run").textContent = "Run";
  }

  async function run() {
    if (running) {
      stop();
      $("status").textContent = "stopped";
      return;
    }
    closeDebugger();
    const built = build();
    if (!built) return;
    last = { source: built.source, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
    const vm = new B.VM(built.program, { seed: last.seed });
    $("status").textContent = "running…";
    let lastDraw = -Infinity;
    const show = () => {
      if (performance.now() - lastDraw < 100) return;
      lastDraw = performance.now();
      showOutput(vm.output);
      cloth.show(vm.shapes, vm.pen);
    };
    if (!(await finish(vm, B.LIMITS.runSteps, show))) return;
    showOutput(vm.output);
    cloth.show(vm.shapes, vm.pen);
    if (vm.error) {
      showProblem(vm.error, built.source);
      $("status").textContent = "stopped by an error";
    } else {
      $("status").textContent = vm.done ? `finished in ${count(vm.steps)} steps` : `stopped after ${count(vm.steps)} steps. Is there an endless loop?`;
    }
  }

  // ---- debugger ----
  async function debug() {
    stop();
    closeDebugger();
    const built = build();
    if (!built) return;
    const seed = last.source === built.source ? last.seed : crypto.getRandomValues(new Uint32Array(1))[0];
    last = { source: built.source, seed };
    $("status").textContent = "recording…";
    const vm = new B.VM(built.program, { seed, history: true });
    if (!(await finish(vm, B.LIMITS.historySteps))) return;
    showTreePane(false);
    $("transport").hidden = false;
    $("machine").hidden = false;
    $("layout").classList.add("with-inspector");
    $("thread").max = vm.steps;
    session = new B.Debugger(built, vm, moved);
    if (!session.finished && !session.finalError) toast(`Recorded the first ${count(session.total)} steps`);
  }

  function moved({ vm, total, view }) {
    const thread = $("thread");
    const { line } = vm;
    thread.value = vm.steps;
    thread.style.setProperty("--done", total ? vm.steps / total : 1);
    thread.setAttribute("aria-valuetext", `Step ${vm.steps} of ${total}, line ${line}`);
    $("where").textContent = `Step ${count(vm.steps)} of ${count(total)}`;
    editor.setLine(line);
    showOutput(vm.output);
    cloth.show(vm.shapes, vm.pen, view);
    if (vm.error) showProblem(vm.error, editor.value); else clearProblem();
    $("status").textContent = vm.error ? "stopped by an error" : vm.done ? "finished" : `so far, at line ${line}`;
    for (const id of ["to-start", "line-back", "step-back"]) $(id).disabled = vm.steps === 0;
    for (const id of ["to-end", "line-on", "step-on"]) $(id).disabled = vm.steps === total;
  }

  function closeDebugger() {
    if (!session) return;
    pausePlaying();
    session = null;
    $("transport").hidden = true;
    $("machine").hidden = true;
    $("layout").classList.toggle("with-inspector", !$("tree-pane").hidden);
    $("status").textContent = "";
    editor.setLine(null);
  }

  function pausePlaying() {
    clearInterval(playing);
    playing = 0;
    $("play").textContent = "Play";
  }
  function play() {
    if (playing) return pausePlaying();
    if (session.vm.steps === session.total) session.seek(0);
    $("play").textContent = "Pause";
    const long = session.total > 1500;              // short programs go line by line, long ones in bigger strides
    playing = setInterval(() => {
      if (long) session.move(Math.ceil(session.total / 200)); else session.lineForward();
      if (session.vm.steps === session.total) pausePlaying();
    }, long ? 60 : 180);
  }

  const control = (id, action) => $(id).addEventListener("click", () => { pausePlaying(); action(); });
  control("to-start", () => session.seek(0));
  control("line-back", () => session.lineBack());
  control("step-back", () => session.move(-1));
  control("step-on", () => session.move(1));
  control("line-on", () => session.lineForward());
  control("to-end", () => session.seek(session.total));
  control("close-debug", () => { closeDebugger(); $("debug").focus(); });
  $("play").addEventListener("click", play);
  let wanted = null;
  $("thread").addEventListener("input", (e) => {
    pausePlaying();
    if (wanted === null) requestAnimationFrame(() => { if (session) session.seek(wanted); wanted = null; });
    wanted = Number(e.target.value);
  });

  // ---- syntax tree ----
  function showTreePane(show) {
    $("tree-pane").hidden = !show;
    $("tree").setAttribute("aria-pressed", show);
    $("layout").classList.toggle("with-inspector", show || !!session);
    if (show) updateTree(); else if ($("problem").hidden) editor.mark(null);
  }
  function updateTree() {
    try {
      const { tree } = B.build(editor.value);
      B.showTree($("tree-view"), tree, (span) => { if ($("problem").hidden) editor.mark(span, "find"); });
    } catch (err) {
      if (!(err instanceof B.StitchError)) throw err;
      $("tree-view").textContent = `No tree yet. Line ${err.span.line}: ${err.message}`;
    }
  }

  // ---- header ----
  $("run").addEventListener("click", run);
  $("debug").addEventListener("click", debug);
  $("tree").addEventListener("click", () => {
    const show = $("tree-pane").hidden;
    if (show) closeDebugger();
    showTreePane(show);
  });
  $("share").addEventListener("click", async () => {
    history.replaceState(null, "", "#code=" + B.encodeProgram(editor.value));
    try {
      await navigator.clipboard.writeText(location.href);
      toast("Link copied. The whole program is inside it.");
    } catch {
      toast("The link is in the address bar, ready to copy.");
    }
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
    if (e.key === "F10" && session) {
      e.preventDefault();
      pausePlaying();
      if (e.shiftKey) session.lineBack(); else session.lineForward();
    }
  });

  // ---- loading programs ----
  function load(source, undoable) {
    stop();
    closeDebugger();
    clearProblem();
    editor.replace(source, undoable);
    clearResults();
    if (!$("tree-pane").hidden) updateTree();
  }
  function clearResults() {
    markStale(null);
    ranBefore = false;
    showOutput([]);
    cloth.show([], B.START_PEN);
    $("status").textContent = "";
  }
  for (const ex of B.examples) $("examples").add(new Option(`${ex.title}: ${ex.about}`, ex.id));
  $("examples").addEventListener("change", (e) => {
    const ex = B.examples.find((x) => x.id === e.target.value);
    e.target.value = "";
    if (!ex) return;
    history.replaceState(null, "", "#example=" + ex.id);
    load(ex.code, true);
    toast(`Opened ${ex.title}. Ctrl+Z brings your old code back.`);
    run();
  });
  function fromAddress() {
    const [key, value] = location.hash.slice(1).split("=");
    if (key === "code" && value) {
      const source = B.decodeProgram(value);
      if (source === null) toast("That share link is damaged.");
      return source;
    }
    const ex = key === "example" && B.examples.find((x) => x.id === value);
    return ex ? ex.code : null;
  }
  addEventListener("hashchange", () => { const source = fromAddress(); if (source !== null) load(source, true); });

  // ---- taking over from start.js ----
  const start = B.start || {};
  if (start.failed) return;            // something is missing, and start.js has said so
  const linked = fromAddress();
  let draft = null;
  try { draft = localStorage.getItem("backstitch-draft"); } catch { /* fine */ }
  // Never replace what someone typed while the page was still loading.
  editor.open(start.typed ? editor.value : linked ?? (draft || B.examples[0].code));
  clearResults();
  for (const id of ["examples", "run", "debug", "tree", "share"]) $(id).disabled = false;
  start.ready = true;
  if (!start.typed && B.examples.some((ex) => ex.code === editor.value)) run();      // our own examples start right away; shared code waits
})();
