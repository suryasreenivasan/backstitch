// Light or dark. Loaded in <head> so the page never flashes the wrong one.
"use strict";
(function () {
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem("backstitch-theme"); } catch { /* storage may be blocked */ }
  root.dataset.theme = saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  addEventListener("DOMContentLoaded", () => {
    document.querySelector(".theme").addEventListener("click", () => {
      root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem("backstitch-theme", root.dataset.theme); } catch { /* fine */ }
    });
  });
})();
