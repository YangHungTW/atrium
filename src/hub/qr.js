"use strict";
// A QR code drawn as an SVG, for every page that shows one (the authenticator app's link when
// two-step verification is set up): a plain script, after /vendor/qrcode/qrcodegen.js, like
// /i18n.js; modules read `qrSvg` as a global. Black on white with its quiet zone, whatever the
// theme, so that a phone's camera reads it. Served before signing in: the sign-in page needs it.

/** `text` as an SVG QR code labelled `label`; null without the generator. */
function qrSvg(text, label) {
  if (typeof qrcodegen === "undefined") return null;
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM), quiet = 4, n = qr.size + quiet * 2;
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ class: "qr", viewBox: `0 0 ${n} ${n}`, role: "img", "aria-label": label, "shape-rendering": "crispEdges" })) svg.setAttribute(k, v);
  let d = "";
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const bg = document.createElementNS(NS, "rect"), dots = document.createElementNS(NS, "path");
  for (const [k, v] of Object.entries({ width: n, height: n, fill: "#fff" })) bg.setAttribute(k, v);
  dots.setAttribute("d", d); dots.setAttribute("fill", "#000");
  svg.append(bg, dots);
  return svg;
}
