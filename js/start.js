// Loaded first, before anything is painted. Looks after the page until app.js takes over:
//   - puts the right program in the editor straight away (the HTML holds the starter program),
//   - shows and keeps anything typed while the rest is still loading,
//   - says so if some part of the page fails to load.
"use strict";
var Backstitch = {};
Backstitch.start = (function () {
  const state = { ready: false, typed: false, failed: false };
  let area = null;

  // The program as plain lines. app.js adds the colours later, without moving anything.
  function show() {
    document.querySelector("#editor .colors").replaceChildren(...area.value.split("\n").map((text) => {
      const line = document.createElement("div");
      line.className = "line";
      line.textContent = text;
      return line;
    }));
  }

  // The program this address or an earlier visit asks for, or null for the starter program.
  function wanted() {
    const [key, value] = location.hash.slice(1).split("=");
    if (key === "code" && value && Backstitch.decodeProgram) {
      const source = Backstitch.decodeProgram(value);
      if (source !== null) return source;
    }
    if (key === "example" && value && value !== "first-stitches") return "";     // app.js has the examples
    return draft || null;
  }

  // Until that is settled, keep the starter program out of sight if something else may be wanted.
  let draft = null;
  try { draft = localStorage.getItem("backstitch-draft"); } catch { /* storage may be blocked */ }
  if (location.hash || draft) document.documentElement.classList.add("opening");

  // Runs as soon as the editor's HTML has arrived, which is before the browser first draws it.
  const watcher = new MutationObserver(() => {
    if (area || !document.getElementById("problem")) return;
    area = document.querySelector("#editor .input");
    watcher.disconnect();
    const source = wanted();
    if (source !== null) { area.value = source.replace(/\r\n?/g, "\n"); show(); }
    document.documentElement.classList.remove("opening");
    area.addEventListener("input", () => {
      if (state.ready) return;
      state.typed = true;
      show();
      try { localStorage.setItem("backstitch-draft", area.value); } catch { /* storage may be blocked */ }
    });
    if (state.failed) fail();
  });
  watcher.observe(document, { childList: true, subtree: true });

  function fail() {
    state.failed = true;
    const box = document.getElementById("problem");
    if (!box) return;            // too early to show it: the watcher calls this again
    const title = document.createElement("strong"), text = document.createElement("p"), again = document.createElement("button");
    title.textContent = "Backstitch didn't finish loading";
    text.textContent = "Part of the page is missing, so programs can't run yet. Check your connection, then reload.";
    again.textContent = "Reload";
    again.addEventListener("click", () => location.reload());
    box.replaceChildren(title, text, again);
    box.hidden = false;
    const status = document.getElementById("status");
    if (status) status.textContent = "not loaded";
  }
  addEventListener("error", (e) => { if (!state.ready && e.target && e.target.tagName === "SCRIPT") fail(); }, true);
  addEventListener("load", () => { if (!state.ready) fail(); });
  return state;
})();
