// Gives every example in the guide a link that opens it in the playground.
"use strict";
for (const block of document.querySelectorAll("pre.try")) {
  const link = document.createElement("a");
  link.className = "try-link";
  link.href = "index.html#code=" + Backstitch.encodeProgram(block.textContent);
  link.textContent = "Open this in the playground";
  block.after(link);
}
