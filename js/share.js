// Share links keep the program in the part of the address after #. Browsers never send that part to a server.
"use strict";
var Backstitch = window.Backstitch || {};
Backstitch.encodeProgram = function (source) {
  let binary = "";
  for (const byte of new TextEncoder().encode(source)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
// Returns null when the link is damaged.
Backstitch.decodeProgram = function (text) {
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
};
