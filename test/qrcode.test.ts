// The QR code of the authenticator app's link, when two-step verification is set up: Nayuki's
// generator (vendor/qrcode, MIT), served before signing in with the sign-in page's other files,
// drawn as an SVG of our own (never HTML from text), black on white in either theme.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const GEN = file("vendor/qrcode/qrcodegen.js");
const qrcodegen = new Function(`${GEN}; return qrcodegen;`)();

test("the generator: Nayuki's, MIT, with its license and where it came from; it only computes", () => {
  assert.match(file("vendor/qrcode/LICENSE"), /Copyright \(c\) Project Nayuki\. \(MIT License\)/);
  assert.match(file("vendor/qrcode/LICENSE"), /Permission is hereby granted, free of charge/);
  assert.match(file("vendor/qrcode/README"), /github\.com\/nayuki\/QR-Code-generator/);
  for (const bad of [/\bfetch\(/, /XMLHttpRequest/, /\beval\(/, /new Function/, /document\./, /window\./, /\bimport\b/, /require\(/]) assert.doesNotMatch(GEN, bad);
});

test("the generator: the smallest version that holds the link, with the three finder patterns and the timing lines of a real QR code", () => {
  const uri = "otpauth://totp/Atrium%3Amac?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Atrium&algorithm=SHA1&digits=6&period=30";
  const qr = qrcodegen.QrCode.encodeText(uri, qrcodegen.QrCode.Ecc.MEDIUM);
  assert.equal(qr.size, qr.version * 4 + 17);
  assert.equal(qr.version, 7);
  // A finder pattern: a 7×7 ring around a 3×3 block, at three corners.
  const finder = (x0: number, y0: number) => {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      assert.equal(qr.getModule(x0 + x, y0 + y), ring !== 2, `finder at ${x0},${y0}: ${x},${y}`);
    }
  };
  finder(0, 0); finder(qr.size - 7, 0); finder(0, qr.size - 7);
  for (let i = 8; i < qr.size - 8; i++) { assert.equal(qr.getModule(i, 6), i % 2 === 0); assert.equal(qr.getModule(6, i), i % 2 === 0); }
  // The same text gives the same code.
  const again = qrcodegen.QrCode.encodeText(uri, qrcodegen.QrCode.Ecc.MEDIUM);
  const bits = (q: typeof qr) => createHash("sha256").update(Array.from({ length: q.size * q.size }, (_, i) => (q.getModule(i % q.size, Math.floor(i / q.size)) ? "1" : "0")).join("")).digest("hex");
  assert.equal(bits(again), bits(qr));
});

/** qrSvg of a page, run with stand-in SVG elements; what it made. */
function svgOf(page: string, text: string) {
  const src = file(page);
  const fn = src.slice(src.indexOf("function qrSvg("), src.indexOf("\n}\n", src.indexOf("function qrSvg(")) + 2);
  const made: { tag: string; attrs: Record<string, string>; kids: unknown[] }[] = [];
  const document = { createElementNS: (_ns: string, tag: string) => { const e = { tag, attrs: {} as Record<string, string>, kids: [] as unknown[], setAttribute(k: string, v: unknown) { this.attrs[k] = String(v); }, append(...k: unknown[]) { this.kids.push(...k); } }; made.push(e); return e; } };
  const svg = new Function("document", "qrcodegen", `${fn}; return qrSvg;`)(document, qrcodegen)(text, "the link");
  return { svg, made };
}

test("the sign-in page and the office's settings draw the link as a QR code: black squares on a white ground with its quiet zone", () => {
  const uri = "otpauth://totp/Atrium%3Amac?secret=JBSWY3DPEHPK3PXP&issuer=Atrium";
  const qr = qrcodegen.QrCode.encodeText(uri, qrcodegen.QrCode.Ecc.MEDIUM), dark = Array.from({ length: qr.size * qr.size }, (_, i) => qr.getModule(i % qr.size, Math.floor(i / qr.size))).filter(Boolean).length;
  for (const page of ["login.html", "office.html"]) {
    const { svg, made } = svgOf(page, uri);
    assert.equal(svg.tag, "svg", page);
    assert.equal(svg.attrs.viewBox, `0 0 ${qr.size + 8} ${qr.size + 8}`, page);
    assert.equal(svg.attrs["aria-label"], "the link");
    const [bg, dots] = svg.kids as { attrs: Record<string, string> }[];
    assert.equal(bg.attrs.fill, "#fff");
    assert.equal(dots.attrs.fill, "#000");
    assert.equal((dots.attrs.d.match(/M/g) ?? []).length, dark, page);
    assert.equal(made.length, 3);
    const markup = file(page);
    assert.ok(markup.includes('<script src="/vendor/qrcode/qrcodegen.js"></script>'), page);
    assert.doesNotMatch(markup.match(/function qrSvg\([\s\S]*?\n\}\n/)![0], /innerHTML|insertAdjacentHTML/, page);
  }
  // Without the generator, nothing is drawn (the link and the key are still there).
  assert.equal(new Function("document", `${file("login.html").match(/function qrSvg\([\s\S]*?\n\}\n/)![0]}; return qrSvg("x", "y");`)({}), undefined);
});

test("the generator is served before signing in, like the sign-in page's other files; other vendor files stay behind the sign-in", async () => {
  const dir = tmp("atrium-qr-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("a long password");
  login.setOpen(true);
  const server = createHubHttpServer({ hub, login, uploads, hosts: new Set(["office.example"]), hubUrl: "http://127.0.0.1:0", port: 0, isLocal: () => false });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { host: "office.example" }, redirect: "manual" });
    const gen = await get("/vendor/qrcode/qrcodegen.js");
    assert.equal(gen.status, 200);
    assert.match(gen.headers.get("content-type") ?? "", /javascript/);
    assert.equal(await gen.text(), GEN);
    assert.notEqual((await get("/vendor/xterm/xterm.js")).status, 200);
  } finally {
    server.close();
    store.close();
  }
});
