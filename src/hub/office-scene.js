// The office as a picture, for the web page: every agent is a coworker with a desk. Working:
// typing. Free: at the water cooler, and after ten minutes asleep on the couch. Waiting for
// the user: hand up, red screen. Just finished: cheering in confetti. New ones walk in at
// the door. A cat lives here; the windows follow the time of day and the lights go down at
// night.
//
// It is the scene of the Herdr app's Office layout, drawn again for a browser from the same
// sprites: the hub serves them from the Office mod installed in the Herdr app on its
// computer (nothing of that mod is kept in this repository), and this file places them the
// way that mod does. Without the mod there is no scene.
"use strict";
(function () {
  const WALK_SPEED = 0.16, CAT_SPEED = 0.12; // px per ms
  const NAP_AFTER = 10 * 60 * 1000, DONE_FOR = 90 * 1000;
  const COUCH_SEATS = 2, MIN_DESKS = 2, FRONT_ROW = 6, H = 272, FLOOR = 52, P = 4, S = 2;
  // A project's patch of floor, by turn.
  const RUGS = ["#4f9a7a", "#7a6bc4", "#c98a3c", "#c0607a", "#4a8fc4", "#8a9a3c"];
  // What someone at the reception is there for.
  const NEED = { plan: ["approve?", "#3d6fe0"], land: ["ready to land", "#2f9a50"], question: ["?", "#3d6fe0"], waiting: ["needs you!", "#e05252"], stuck: ["stuck", "#e05252"], pr: ["pull request", "#2f9a50"], referral: ["pass on?", "#3d6fe0"], refused: ["refused", "#c98a1b"] };
  /** In the language the page is in, where the page has one. */
  const say = (s) => (typeof I18N === "undefined" ? s : I18N.tr(s));
  const CHAT = ["…", "☕", "lgtm", "standup?", "🍩", "ship it", "nice", "brb", "tabs > spaces", "🎉", "coffee?", "hmm"];
  const CODE = ["#7fd1b9", "#f2b866", "#9aa8ff", "#e88fb0"];
  const CONFETTI = ["#e05252", "#e0b43d", "#58b368", "#3d8be0", "#9b6bdc", "#e05c8c"];
  const PICTURES = [["pic-boat", "SHIP IT"], ["pic-cat"], ["pic-rocket", "LGTM"], ["pic-rainbow"], ["pic-heart", "BE KIND TO\nYOUR AGENTS"], ["pic-sun"], ["pic-duck", "push --force?\nno."], ["pic-pizza"]];
  const WALL_FURNITURE = ["bookshelf", "fishtank", "claw", "vending", "fridge", "arcade", "lemontree", "printer", "snackcart", "coatrack", "armchair", "globe", "bonsai", "teatable", "catbox", "palm"];
  const HANGING = ["hang-ivy", "hang-pink"];
  const STATUS = { working: "#3d8be0", blocked: "#e05252", done: "#58c26b", idle: "#9aa0aa" };
  const CURTAINS = [["#f9bfd0", "#ee9db5"], ["#bfe8d4", "#98d4b9"], ["#d3c4f5", "#b7a3e8"], ["#fbe3a0", "#f0cd72"]];
  const SILL_POTS = ["pot-tulip", "pot-sunflower", "pot-succulent"];
  const BOX_W = 48, BOX_H = 60, HEAD = 48, SLOT = 48, DESK_TOP = 96, CAT_W = 38, CAT_H = 36, CAT_SCALE = 0.75;
  const DESK = { x: 26, monitor: 30, screen: [3, 23, 23, 14], lip: 5 }, CHAIR = { seat: 14, rise: 12 };
  const DESKS = ["desk-wood-xl", "desk-pink-xl", "desk-mint-xl", "desk-blue-xl", "desk-lilac-xl", "desk-butter-xl"];
  const CHAIRS = ["chair-side-pink", "chair-side-sky", "chair-side-mint", "chair-side-butter"];
  const MONITORS = ["monitor-white", "monitor-pink"];
  const TOYS = ["t-duck", "t-succulent", "t-bunny", "t-dino", "t-cactus", "t-snowglobe", "t-bear", "t-robot", "t-fishbowl", "t-sprout", "t-gumball", "t-apple", "t-alarmclock", "t-cupcake", "t-piggy", "t-globe", "t-boba", "t-candle"];
  const MUGS = { claude: "t-mug-claude", codex: "t-mug-codex", agy: "t-mug-gemini" };

  const CSS = `
.os { position: relative; overflow: hidden; background: #f8ecdb; transform-origin: 0 0; font: 10px/1.2 -apple-system, "Segoe UI", sans-serif; user-select: none; -webkit-user-select: none; }
.os * { position: absolute; box-sizing: border-box; }
.os img { image-rendering: pixelated; pointer-events: none; }
.os .walker { transition-property: left, top; transition-timing-function: ease-in-out; cursor: pointer; }
.os .bubble { height: 16px; padding: 0 5px; display: flex; align-items: center; border-radius: 8px; background: #fffdf7; border: 1px solid #5b4a5e; font-weight: 700; white-space: nowrap; }
.os .walker.picked { filter: drop-shadow(0 0 2px #ffd75e) drop-shadow(0 0 5px #ffd75e); }
.os .walker.picked::before { content: "▼"; position: absolute; left: 50%; top: -6px; transform: translateX(-50%); color: #ffd75e; font-size: 16px; text-shadow: 0 1px 0 #5b3d00, 0 0 4px #5b3d00; animation: os-bob 1s ease-in-out infinite alternate; z-index: 3; }
@keyframes os-bob { to { top: -12px; } }
.os .plate { height: 16px; padding: 0 5px; gap: 4px; border-radius: 8px; display: flex; align-items: center; background: #5b4a5e99; color: #fffaf0; white-space: nowrap; overflow: hidden; }
.os .plate * { position: static; }
.os .blink { animation: os-blink .7s ease-in-out infinite alternate; }
.os .bob { animation: os-bob .3s ease-in-out infinite alternate; }
@keyframes os-blink { from { opacity: .4 } to { opacity: 1 } }
@keyframes os-bob { from { transform: translateY(0) } to { transform: translateY(-4px) } }
@keyframes os-bar { from { width: 4px } to { width: var(--w) } }
@keyframes os-saver { from { left: 4px } to { left: 38px } }
@keyframes os-fall { from { top: var(--from) } to { top: var(--to) } }
@keyframes os-lap { from { left: var(--a) } to { left: var(--b) } }
@keyframes os-shake { from { transform: translateX(-1.5px) } to { transform: translateX(1.5px) } }
@media (prefers-reduced-motion: reduce) { .os * { animation: none !important; } .os .walker { transition-duration: 0s !important; } }
`;

  function hashOf(text) {
    let n = 2166136261;
    for (const ch of text) n = Math.imul(n ^ ch.charCodeAt(0), 16777619) >>> 0;
    return n;
  }
  function sky(hour) {
    if (hour < 5 || hour >= 21) return { top: "#141c38", bottom: "#2a3766", stars: true };
    if (hour < 7) return { top: "#9cc3e6", bottom: "#f4b98a" };
    if (hour < 17) return { top: "#7fc4f0", bottom: "#c4e6f8" };
    if (hour < 19) return { top: "#f7c98b", bottom: "#f29a6b" };
    return { top: "#3a3a6e", bottom: "#e07a5f" };
  }
  const lightsDown = (hour) => hour >= 20 || hour < 6;

  /** An element at a place: `box(x, y, w, h, css, ...kids)`; null sizes are left to the content. */
  function box(x, y, w, h, css, ...kids) {
    const el = document.createElement("div");
    const st = el.style;
    if (x != null) st.left = x + "px";
    if (y != null) st.top = y + "px";
    if (w != null) st.width = w + "px";
    if (h != null) st.height = h + "px";
    if (css) st.cssText += ";" + css;
    for (const k of kids.flat()) if (k) el.append(k);
    return el;
  }
  const text = (el, t) => { el.textContent = t; return el; };

  class OfficeScene {
    /** `host`: the element to fill. `sprites`: { SIZE, ANIM, CAST, LIVE } of the Office mod. `onPick(id)`: someone was tapped. */
    constructor(host, sprites, base, onPick) {
      Object.assign(this, sprites);
      this.host = host; this.base = base; this.onPick = onPick;
      this.desk = {}; this.who = {}; this.at = {}; this.idleSince = {}; this.people = {}; this.deskEls = {}; this.deskSig = {};
      this.list = []; this.away = []; this.started = false; this.picked = null; this.tick = 0;
      this.cat = { goal: "sit", desk: null, since: Date.now() };
      if (!document.getElementById("os-css")) document.head.append(Object.assign(document.createElement("style"), { id: "os-css", textContent: CSS }));
      this.root = box(null, null, null, H, "");
      this.root.className = "os";
      this.frame = document.createElement("div");
      this.frame.style.cssText = "overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;border-radius:12px;border:1px solid var(--line, #dfe3e8)";
      this.frame.append(this.root);
      host.replaceChildren(this.frame);
      this.resize = new ResizeObserver(() => this.draw());
      this.resize.observe(host);
      this.timers = [
        setInterval(() => this.draw(), 30000), // the clock, the sky, who has been free long enough to nap
        setInterval(() => { if (this.wanderCat()) this.draw(); }, 9000),
        setInterval(() => { this.tick++; this.chatter(); }, 2300),
      ];
    }

    destroy() { this.timers.forEach(clearInterval); this.resize.disconnect(); }

    /**
     * Who is in: [{ id, name, status: working|blocked|done|idle, title, sub, platform, group, need }].
     * `group`: the project they sit with (none: the manager). `need`: { kind, id, count } when
     * they have something for the user, which takes them to the reception.
     * `extra.board`: the whiteboard's lines, [[colour, text]]; `extra.empty`: the sign when nobody is in.
     */
    update(list, extra = {}) { this.list = list; this.board = extra.board; this.empty = extra.empty; if (this.sign && extra.empty) this.sign.textContent = extra.empty; this.draw(); }

    // ---- sprites -------------------------------------------------------------
    w(name, s = S) { return (this.SIZE[name] ?? this.SIZE[name.slice(0, -2)] ?? [0, 0])[0] * s; }
    h(name, s = S) { return (this.SIZE[name] ?? this.SIZE[name.slice(0, -2)] ?? [0, 0])[1] * s; }
    img(file, x, y, w, h) {
      const el = document.createElement("img");
      el.src = this.base + file; el.alt = ""; el.draggable = false;
      el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
      return el;
    }
    /** A still with its bottom-left corner at (x, bottom). */
    still(name, x, bottom, s = S) {
      const size = this.SIZE[name] ?? this.SIZE[name.slice(0, -2)];
      if (!size) return null;
      return this.img(`${name}.${this.LIVE.includes(name) ? "webp" : "png"}`, x, bottom - size[1] * s, size[0] * s, size[1] * s);
    }
    /** A looping animation, the point between its feet at (x, y). */
    clip(name, x, y, s = S) {
      const [cw, ch, dx, dy] = this.ANIM[name];
      return this.img(`${name}.webp`, x + dx * s, y + dy * s, cw * s, ch * s);
    }
    actor(who, doing) {
      const name = `p-${who}-${doing}`;
      if (this.ANIM[name]) return this.clip(name, (BOX_W / 2) * S, BOX_H * S);
      return this.still(`p-${who}`, ((BOX_W - this.SIZE[`p-${who}`][0]) / 2) * S, BOX_H * S);
    }
    deskOf(i) { return DESKS[i % DESKS.length]; }
    surface(i) { return (this.SIZE[this.deskOf(i)][1] - DESK.lip) * S; }

    // ---- where everything stands ------------------------------------------------
    geometry(W, deskCount, guests = 0) {
      const floorY = H - FLOOR, wallBottom = floorY - 14 * P, slot = SLOT * P;
      const front = Math.min(deskCount, FRONT_ROW), back = Math.max(0, deskCount - FRONT_ROW);
      const desksW = Math.max(front, back ? back + 0.5 : 0) * slot;
      const row = [
        ["door", this.w("door"), 6], ["umbrellas", this.w("umbrellas"), 6, 3],
        // The reception, by the door: whoever has something for the user waits there.
        ["reception", (50 + Math.max(0, guests - 1) * 38) * S, 8], ["plantL", this.w("fig"), 4],
        ["desks", desksW, 10], ["counter", this.w("counter"), 30], ["cooler", this.w("cooler"), 30],
        ["couch", this.w("couch-lavender"), 6], ["lamp", this.w("floorlamp"), 6, 2], ["tree", this.w("cattree"), 8, 1],
        ["plantR", this.w("monstera"), 0],
      ].map(([key, w, gap, drop = 0]) => ({ key, w, gap: gap * S, drop }));
      const total = () => row.reduce((n, p) => n + p.w + p.gap, 0);
      for (let d = 3; d > 0 && total() > W - 24; d--) row.splice(row.findIndex((p) => p.drop === d), 1);
      const at = {};
      let x = Math.max(12, Math.round((W - total()) / 2));
      for (const p of row) { at[p.key] = x; x += p.w + p.gap; }
      const x0 = at.desks;
      const deskPos = (i) => i < FRONT_ROW ? { x: x0 + i * slot, y: floorY, back: false } : { x: x0 + (i - FRONT_ROW) * slot + slot / 2, y: floorY - 10 * P, back: true };
      const wallBase = wallBottom + 2 * P;
      return { floorY, wallBottom, wallBase, slot, x0, deskPos, at, need: total() + 24, zoneX: at.counter, coolerX: at.cooler, couchX: at.couch, doorX: at.door, start: at.door, end: x, door: { x: at.door + this.w("door") / 2, y: wallBase + 2 * S } };
    }

    // ---- one pass ---------------------------------------------------------------
    draw() {
      const cw = this.host.clientWidth;
      if (!cw) return;
      const now = Date.now(), date = new Date(now), hour = date.getHours();
      // Desks in order: the manager's, then project by project, so that a project sits together.
      const groups = [...new Set(this.list.map((a) => a.group || ""))].sort((a, b) => Number(Boolean(a)) - Number(Boolean(b)));
      const list = [...this.list].sort((a, b) => groups.indexOf(a.group || "") - groups.indexOf(b.group || ""));
      const live = new Set(list.map((a) => a.id));
      for (const k of Object.keys(this.who)) if (!live.has(k)) { delete this.desk[k]; delete this.who[k]; delete this.at[k]; delete this.idleSince[k]; this.people[k]?.el.remove(); delete this.people[k]; }
      const cast = new Set(Object.values(this.who));
      list.forEach((a, i) => {
        this.desk[a.id] = i;
        if (!this.who[a.id]) {
          let n = hashOf(a.id) % this.CAST.length;
          for (let t = 0; t < this.CAST.length && cast.has(this.CAST[n]); t++) n = (n + 1) % this.CAST.length;
          this.who[a.id] = this.CAST[n]; cast.add(this.CAST[n]);
        }
        if (a.status !== "idle" || a.need) delete this.idleSince[a.id]; else this.idleSince[a.id] ??= now;
      });
      const deskCount = Math.max(MIN_DESKS, list.length);
      const guests = list.filter((a) => a.need);

      // The room is exactly as wide as what is in it, and shown as wide as the page: nothing
      // around it to fill, nothing to pan. Only on a screen too narrow for it does it scroll.
      const W = this.geometry(0, deskCount, guests.length).need, scale = Math.max(0.5, Math.min(1.5, cw / W));
      const g = (this.g = this.geometry(W, deskCount, guests.length));
      Object.assign(this.root.style, { width: W + "px", transform: `scale(${scale})`, marginLeft: Math.max(0, (cw - W * scale) / 2) + "px", marginRight: -(W * (1 - scale)) + "px", marginBottom: -(H * (1 - scale)) + "px" });
      this.frame.style.height = Math.round(H * scale) + 2 + "px";

      // Where everyone goes. Whoever has something for the user waits at the reception; long
      // idlers take the couch while there is room; the rest of the idle gather at the cooler.
      const place = {};
      guests.forEach((a, n) => { place[a.id] = { spot: "reception", x: g.at.reception + (16 + n * 38) * S, y: g.floorY + 3 * S, face: 1 }; });
      const idle = list.filter((a) => a.status === "idle" && !a.need).sort((a, b) => this.idleSince[a.id] - this.idleSince[b.id]);
      const nappers = idle.filter((a) => now - this.idleSince[a.id] > NAP_AFTER).slice(0, COUCH_SEATS);
      const chatters = idle.filter((a) => !nappers.includes(a));
      nappers.forEach((a, n) => { place[a.id] = { spot: "couch", x: g.couchX + (17 + n * 26) * S, y: g.floorY - 8 * S, face: 1 }; });
      const hub = { left: g.coolerX - 13 * S, right: g.coolerX + this.w("cooler") + 13 * S };
      chatters.forEach((a, n) => {
        const left = n % 2 === 0, ring = Math.floor(n / 2) * 20 * S;
        place[a.id] = { spot: "cooler", x: left ? hub.left - ring : hub.right + ring, y: g.floorY, face: left ? 1 : -1 };
      });
      for (const a of list) { const d = g.deskPos(this.desk[a.id]); place[a.id] ??= { spot: "desk", x: d.x + CHAIR.seat * S, y: d.y, face: 1 }; }
      this.away = list.filter((a) => place[a.id].spot !== "desk").map((a) => this.desk[a.id]);
      if (this.cat.goal === "sleep" && !this.away.includes(this.cat.desk)) this.wanderCat();

      const dark = lightsDown(hour);
      this.room(W, g, deskCount, hour, dark, list, guests.length);
      this.info(g, date, list);
      const sitting = new Set();
      for (const a of list) {
        const at = this.walk(a.id, place[a.id], this.started ? g.door : null);
        this.person(a, at, g, place[a.id].face);
        if (at.spot === "desk" && now >= at.until && a.status !== "done" && a.status !== "blocked") sitting.add(this.desk[a.id]);
      }
      const byDesk = {};
      for (const a of list) byDesk[this.desk[a.id]] = a;
      for (let i = 0; i < deskCount; i++) this.deskAt(i, g, byDesk[i], sitting.has(i), dark);
      for (const i of Object.keys(this.deskEls)) if (i >= deskCount) { this.deskEls[i].remove(); delete this.deskEls[i]; delete this.deskSig[i]; }
      this.kitty(g);
      this.thought(g);
      if (!this.sign) { this.sign = text(box(0, 0, 300, null, "z-index:65;padding:4px 0;border-radius:8px;background:#5b4a5e99;color:#fffaf0;font-size:11px;text-align:center"), this.empty || say("Nobody's in yet.")); this.root.append(this.sign); }
      Object.assign(this.sign.style, { display: list.length ? "none" : "block", left: W / 2 - 150 + "px", top: g.wallBottom - 34 + "px" });
      this.started = true;
    }

    /** Starts a walk when someone's place changes; returns where they are heading. */
    walk(key, to, start, speed = WALK_SPEED) {
      const now = Date.now();
      const at = this.at[key] ?? (start ? { ...start, spot: null } : null);
      if (!at) return (this.at[key] = { spot: to.spot, x: to.x, y: to.y, fromX: to.x, fromY: to.y, until: 0, dur: 0 });
      if (at.spot === to.spot && at.x === to.x && at.y === to.y) return at;
      const dur = Math.max(400, Math.hypot(to.x - at.x, to.y - at.y) / speed);
      setTimeout(() => this.draw(), dur + 40);
      return (this.at[key] = { spot: to.spot, x: to.x, y: to.y, fromX: at.x, fromY: at.y, until: now + dur, dur, face: at.face, fresh: true });
    }

    /** Puts a walker's box where it is heading; one that just set off starts from where it was. */
    move(el, at, w, h) {
      const st = el.style;
      if (at.fresh) {
        st.transitionDuration = "0s"; st.left = at.fromX - w / 2 + "px"; st.top = at.fromY - h + "px";
        void el.offsetWidth; // the start has to be drawn for the walk to be one
        at.fresh = false;
      }
      st.transitionDuration = Math.round(at.dur) + "ms"; st.left = at.x - w / 2 + "px"; st.top = at.y - h + "px";
    }

    // ---- the room -----------------------------------------------------------------
    room(W, g, deskCount, hour, dark, list = [], guests = 0) {
      const key = [W, deskCount, hour, guests > 0, list.map((a) => a.group || "").join("/")].join();
      if (key === this.roomKey) return;
      this.roomKey = key;
      this.root.querySelectorAll("[data-room]").forEach((e) => e.remove());
      const put = (el, z = 1) => { if (el) { el.dataset.room = ""; el.style.zIndex = z; this.root.append(el); } };
      const { wallBottom, zoneX, at } = g, rail = wallBottom - 9 * P, s = sky(hour), f = g.floorY;
      const planks = `repeating-linear-gradient(#0000 0 13px, #cb9c6c 13px 14px)`;
      put(box(0, rail, W, 9 * P, `background:repeating-linear-gradient(90deg, #0000 0 14px, #e6cfb0 14px 15px, #0000 15px 28px), #f0dcc2`));
      put(box(0, rail - 3, W, 3, "background:#e0c7a6"));
      put(box(0, wallBottom, W, H - wallBottom, `background:${planks}, #dcae7e`));
      put(box(0, wallBottom - 4, W, 4, "background:#b8906e"));

      const winH = Math.max(36, Math.min(96, rail - 44));
      const clockX = zoneX - this.w("clock-cat") - 16;
      const busy = [[g.doorX - 14, g.doorX + this.w("door") + (at.umbrellas == null ? 14 : this.w("umbrellas") + 6 * S + 14)], [clockX - 14, zoneX + 164]];
      const furniture = [...WALL_FURNITURE].filter((n) => this.SIZE[n]), base = g.wallBase + 2 * S;
      let pictures = 0, windows = 0;
      for (let x = 16, k = 0, side = 0; x < W - 40;) {
        const hit = busy.find(([a, b]) => x + 120 > a && x < b);
        if (hit) { x = hit[1]; continue; }
        if (x + 120 < g.start - 8 || x > g.end + 8) {
          const name = side++ % 2 === 0 ? furniture[0] : null;
          if (name && (x + this.w(name) < g.start - 8 || x > g.end + 8) && x + this.w(name) < W - 8) { put(this.still(furniture.shift(), x, base)); x += this.w(name) + 16; }
          else if (x + 120 < W - 8) { put(this.windowPane(x, 18, 120, winH, s, windows++)); x += 136; }
          else break;
          continue;
        }
        if (x + 120 > W - 8) break;
        if (k % 5 === 4) {
          const pic = PICTURES[pictures++ % PICTURES.length];
          put(this.picture(x + 60 - this.w(pic[0]) / 2, 22, pic));
        } else put(this.windowPane(x, 18, 120, winH, s, windows++));
        const gap = x + 170, hang = HANGING[k % HANGING.length];
        if (!busy.some(([a, b]) => gap + 30 > a && gap - 30 < b) && gap + 30 < g.end) put(this.still(hang, gap - this.w(hang) / 2, this.h(hang)));
        k++;
        x = x + 220 > g.end - 60 ? Math.max(x + 136, g.end + 12) : x + 220;
      }
      // Each project's patch of floor under its desks, with its name; the manager's has none.
      const names = [...new Set(list.map((a) => a.group || ""))].filter(Boolean);
      list.forEach((a, i) => {
        if (!a.group) return;
        const pos = g.deskPos(i), color = RUGS[names.indexOf(a.group) % RUGS.length], first = i === 0 || list[i - 1].group !== a.group || g.deskPos(i - 1).back !== pos.back;
        const last = i === list.length - 1 || list[i + 1].group !== a.group || g.deskPos(i + 1).back !== pos.back;
        const top = pos.back ? pos.y - 6 * S : pos.y - 9 * S, bottom = pos.back ? pos.y + 6 * S : H - 5;
        put(box(pos.x + (first ? 3 : 0), top, g.slot - (first ? 3 : 0) - (last ? 3 : 0), bottom - top, `background:${color}55;border:2px solid ${color};${first ? "" : "border-left:0;"}${last ? "" : "border-right:0;"}border-radius:${first ? 8 : 0}px ${last ? 8 : 0}px ${last ? 8 : 0}px ${first ? 8 : 0}px`), 2);
        if (first && !pos.back) put(text(box(pos.x + 10, H - 24, null, 16, `padding:0 7px;border-radius:8px;background:${color};color:#fff;font-weight:700;display:flex;align-items:center;white-space:nowrap`), a.group), 23);
      });
      // The reception: a rug by the door and a sign, lit when someone waits there.
      if (g.at.reception != null) {
        const rw = this.w("rug");
        put(this.still("rug", g.at.reception + 4 * S, g.floorY + 12 * S), 2);
        put(text(box(g.at.reception, H - 24, null, 16, `padding:0 7px;border-radius:5px;display:flex;align-items:center;font-weight:700;white-space:nowrap;${guests ? "background:#f6c445;color:#5b3d00;border:2px solid #fff3c4" : "background:#5b4a5e99;color:#fffaf0;border:2px solid #0000"}`), say(guests ? "RECEPTION · waiting for you" : "RECEPTION")));
        void rw;
      }
      // The door, with its sign.
      const dw = this.w("door"), dh = this.h("door");
      this.doorEl = box(g.doorX, g.wallBase - dh, dw, dh, "",
        text(box(dw / 2 - 22, -24, 44, 18, "border-radius:5px;background:#4fb477;border:2px solid #e9fff0;display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff"), say("EXIT")),
        this.still("door", 0, dh));
      put(this.doorEl);
      if (at.umbrellas != null) put(this.still("umbrellas", at.umbrellas, base));
      // A robot vacuum doing laps along the baseboard.
      const lapA = g.x0, lapB = Math.max(g.x0 + 60, g.zoneX - this.w("t-roomba") - 8), roomba = this.still("t-roomba", lapA, wallBottom + 8 * S);
      if (roomba) { roomba.style.cssText += `;--a:${lapA}px;--b:${lapB}px;animation:os-lap ${Math.max(20000, (lapB - lapA) * 90)}ms linear infinite alternate`; put(roomba); }
      // Chairs, behind whoever sits in them.
      for (let i = 0; i < deskCount; i++) { const pos = g.deskPos(i); put(this.still(CHAIRS[i % CHAIRS.length], pos.x, pos.y), pos.back ? 10 : 20); }
      // The kitchen and the couch corner, and the plants.
      for (const el of [
        this.still("rug", g.coolerX + this.w("cooler") / 2 - this.w("rug") / 2, f + 10 * S),
        this.still("counter", at.counter, f), this.still("cooler", at.cooler, f), this.still("couch-lavender", at.couch, f),
        at.lamp == null ? null : this.still("floorlamp", at.lamp, f),
        ...(at.tree == null ? [] : [this.still("cattree", at.tree, f), this.still("t-catbowl", at.tree - 6 * S, f + 5 * S), this.still("t-yarn", at.tree + 30 * S, f + 6 * S)]),
        this.still("monstera", at.plantR, f), this.still("fig", at.plantL, f),
      ]) put(el, 30);
      // After dark: the room dims and the floor lamp is on.
      if (dark) {
        const night = box(0, 0, W, H, "background:#1c1440;opacity:.42;pointer-events:none");
        put(night, 60);
        if (at.lamp != null) {
          const lx = at.lamp + this.w("floorlamp") / 2, ly = f - this.h("floorlamp") + 8 * S;
          put(box(lx - 34 * S, ly - 26 * S, 68 * S, 68 * S, "border-radius:50%;background:#ffd98a;opacity:.16;pointer-events:none"), 61);
          put(box(lx - 18 * S, ly - 12 * S, 36 * S, 36 * S, "border-radius:50%;background:#ffe2a0;opacity:.2;pointer-events:none"), 61);
        }
      }
    }

    windowPane(x, y, w, h, s, k) {
      const [cloth, fold] = CURTAINS[k % CURTAINS.length], pot = SILL_POTS[k % SILL_POTS.length];
      const glass = box(4, 4, w - 8, h - 8, `border-radius:3px;background:${s.bottom};overflow:hidden`,
        box(0, 0, w - 8, h * 0.55, `background:${s.top}`),
        s.stars ? [[14, 10], [70, 18], [96, 6], [40, 26]].map(([sx, sy]) => { const e = box(sx, sy, 2, 2, "background:#fff7d6"); e.className = "blink"; e.style.animationDuration = 1.8 + sx / 50 + "s"; return e; }) : null,
        box(w - 44, 8, 14, 14, `border-radius:50%;background:${s.stars ? "#f6f0d2" : "#ffe58a"}`),
        s.stars ? null : [[0, 5, 30, 9], [6, 0, 12, 12], [15, 2, 10, 10]].map(([cx, cy, cw, ch]) => box(18 + cx, 14 + cy, cw, ch, "border-radius:50%;background:#fff;opacity:.9")),
        box((w - 8) / 2 - 2, 0, 4, h - 8, "background:#fffaf2"), box(0, (h - 8) / 2 - 2, w - 8, 4, "background:#fffaf2"));
      const drape = (left) => box(left ? 4 : w - 22, 4, 18, h - 14, `background:${cloth};border-radius:0 0 9px 9px`, box(left ? 11 : 4, 0, 3, h - 14, `background:${fold};opacity:.7`));
      const valance = box(0, 0, w, 12, `border-radius:4px;background:${cloth}`, Array.from({ length: Math.floor(w / 15) }, (_, i) => box(i * 15 + (w % 15) / 2, 6, 15, 11, `border-radius:0 0 8px 8px;background:${cloth}`)));
      return box(x, y, w, h, "",
        box(0, 0, w, h, "border-radius:6px;background:#fffaf2;border:1px solid #e6d2b8"), glass, drape(true), drape(false), valance,
        box(-6, h - 4, w + 12, 7, "border-radius:3px;background:#fffaf2;border:1px solid #e6d2b8"),
        this.still(pot, w - this.w(pot) - 16, h - 3));
    }

    picture(x, y, [name, caption]) {
      const w = this.w(name), h = this.h(name);
      if (!w) return null;
      const el = box(x, y, w, h, "", this.still(name, 0, h));
      if (caption) el.append(text(box(w / 2, h + 3, null, null, "transform:translateX(-50%);padding:1px 4px;border-radius:3px;background:#f6d98a;border:1px solid #d9b45a;font-size:7px;font-weight:700;color:#6b4a1e;white-space:pre;text-align:center"), caption));
      return el;
    }

    /** The clock and the whiteboard: redrawn every pass, they are small. */
    info(g, date, list) {
      this.root.querySelectorAll("[data-info]").forEach((e) => e.remove());
      const put = (el) => { el.dataset.info = ""; el.style.zIndex = 2; this.root.append(el); };
      const x = g.zoneX - this.w("clock-cat") - 16, cw = this.w("clock-cat"), ch = this.h("clock-cat");
      if (cw) put(box(x, 16, cw, ch, "", this.still("clock-cat", 0, ch),
        text(box(3 * S, 9 * S, 17 * S, 11 * S, "display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:700;color:#5b4a5e"), `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`)));
      const count = (st) => list.filter((a) => a.status === st).length;
      const napping = list.filter((a) => this.at[a.id]?.spot === "couch").length;
      const rows = this.board ?? [["#4a90e0", `WORKING  ${count("working")}`], ["#4faa68", `DONE     ${count("done")}`], ["#e86a6a", `NEEDS YOU ${count("blocked")}`], ["#9a93a8", `ON BREAK ${count("idle") - napping}`], ...(napping ? [["#8b78d6", `NAPPING  ${napping}`]] : [])];
      const board = box(g.zoneX, 14, 150, null, "position:absolute;padding:8px 6px 6px;background:#fffdf8;border:3px solid #c9d3e6;border-radius:8px;font-weight:700;white-space:pre;font-family:ui-monospace,Menlo,monospace",
        rows.map(([color, t]) => { const r = text(document.createElement("div"), t); r.style.cssText = `position:static;color:${color}`; return r; }));
      put(board);
    }

    // ---- desks ----------------------------------------------------------------------
    deskAt(i, g, a, sitting, dark) {
      const pos = g.deskPos(i), st = a?.status, away = Boolean(a) && this.at[a.id]?.spot !== "desk", done = st === "done" && !away;
      const sig = [this.roomKey, a?.id, a?.name, a?.sub, st, away, sitting, dark, this.picked === a?.id].join("|");
      if (this.deskSig[i] === sig) return;
      this.deskSig[i] = sig;
      this.deskEls[i]?.remove();
      const floor = DESK_TOP * S, dx = DESK.x * S, surf = floor - this.surface(i), mx = dx + DESK.monitor * S;
      const top = surf - this.h(MONITORS[0]) + S, bellX = mx + S, mug = MUGS[a?.platform] && this.SIZE[MUGS[a.platform]] ? MUGS[a.platform] : "t-mug";
      const bell = this.still("t-bell", bellX, top);
      if (bell && done) bell.style.animation = "os-shake .16s ease-in-out infinite alternate";
      const el = box(pos.x, pos.y - floor, SLOT * P, floor + 28, a ? "cursor:pointer" : "",
        sitting ? this.still(`${CHAIRS[i % CHAIRS.length]}-front`, 0, floor) : null,
        this.still(this.deskOf(i), dx, floor),
        this.still(MONITORS[i % MONITORS.length], mx, surf),
        this.screen(away ? "idle" : st, away, mx, surf),
        this.still(TOYS[(i * 5 + 2) % TOYS.length], mx + 15 * S, top),
        bell, this.still("t-keyboard", dx + 2 * S, surf + S), this.still(mug, dx + 19 * S, surf + 2 * S),
        done ? [this.blinking(text(box(bellX - 6 * S, top - 24 * S, null, null, "font-weight:700;color:#d99a1e"), "ding!"), 640), ...this.confetti(a.id, floor)] : null,
        a ? this.plate(a, dx, pos.back ? top - 16 * S - 18 : floor + 6) : null,
        // After dark a busy screen glows.
        dark && a && !away && st !== "idle" ? box(mx + (DESK.screen[0] - 8) * S, surf - (DESK.screen[1] + 8) * S, (DESK.screen[2] + 16) * S, (DESK.screen[3] + 16) * S, `border-radius:${12 * S}px;opacity:.26;pointer-events:none;background:${{ working: "#8fc0ff", blocked: "#ff8a8a", done: "#8af0a8" }[st] ?? "#8fc0ff"}`) : null);
      el.style.zIndex = pos.back ? 12 : 22;
      if (a) el.addEventListener("click", () => this.pick(a.id));
      this.deskEls[i] = el;
      this.root.append(el);
    }

    blinking(el, ms) { el.className = "blink"; el.style.animationDuration = ms + "ms"; return el; }

    /** What is on the monitor at (mx, surf): its foot's left edge and the desk surface. */
    screen(st, screensaver, mx, surf) {
      const [sx, sy, sw, sh] = DESK.screen;
      const el = box(mx + sx * S, surf - sy * S, sw * S, sh * S, "overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:700");
      if (st === "working") el.append(...CODE.map((c, k) => box(S * (k % 2 === 0 ? 2 : 4), S * (1.5 + 3 * k), null, S * 1.5, `border-radius:${S}px;background:${c};--w:${S * (17 - (k % 2) * 4)}px;animation:os-bar ${700 + k * 260}ms linear infinite alternate`)));
      else if (st === "blocked") { Object.assign(el.style, { background: "#5a2233", color: "#ff8a8a", fontSize: 7 * S + "px" }); el.textContent = "!"; el.className = "blink"; }
      else if (st === "done") { Object.assign(el.style, { background: "#1f4a36", color: "#8af0a8", fontSize: 6.5 * S + "px" }); el.textContent = "✓"; }
      else if (screensaver) el.append(box(null, S * 6, S * 2, S * 2, "border-radius:50%;background:#7fb8f0;animation:os-saver 5s ease-in-out infinite alternate"));
      return el;
    }

    /** Paper falling over the desk, for as long as the news is fresh. */
    confetti(seed, floor) {
      const h = hashOf(seed);
      return Array.from({ length: 16 }, (_, k) => {
        const r = ((h >>> (k % 24)) ^ Math.imul(k + 1, 2654435761)) >>> 0, x = (10 + (r % 70)) * S;
        return box(x, null, 2 * S, k % 3 === 0 ? 4 * S : 2 * S, `border-radius:${S / 2}px;background:${CONFETTI[k % CONFETTI.length]};pointer-events:none;--from:${floor - 76 * S - (k % 5) * 8}px;--to:${floor - 2 * S}px;animation:os-fall ${1100 + ((r >>> 3) % 900)}ms linear infinite`);
      });
    }

    plate(a, left, top) {
      const el = box(left, top, null, null, `max-width:${(SLOT - 8) * P}px`);
      el.className = "plate";
      if (this.picked === a.id) Object.assign(el.style, { background: "#ffd75e", color: "#3d2c00", fontWeight: "700" });
      const dot = document.createElement("span");
      dot.style.cssText = `flex:none;width:6px;height:6px;border-radius:50%;background:${STATUS[a.status] ?? STATUS.idle}`;
      const name = text(document.createElement("span"), a.name + (a.sub ? ` · ${a.sub}` : ""));
      name.style.cssText = "overflow:hidden;text-overflow:ellipsis";
      el.append(dot, name);
      return el;
    }

    // ---- people ------------------------------------------------------------------------
    person(a, at, g, placeFace) {
      const now = Date.now(), who = this.who[a.id], walking = now < at.until, napping = at.spot === "couch", chatting = at.spot === "cooler";
      const face = walking ? Math.sign(at.x - at.fromX) || 1 : placeFace;
      at.face = face;
      const side = face < 0 ? "-l" : "", st = a.status, seated = at.spot === "desk" && !walking;
      const waiting = at.spot === "reception";
      const doing = walking ? `walk${side}` : waiting ? (a.need?.kind === "waiting" || a.need?.kind === "stuck" ? "help" : "stand") : chatting ? `drink${side}` : napping ? "nap" : st === "done" ? "cheer" : st === "blocked" ? "help" : "type";
      const lift = doing === "type" ? CHAIR.rise * S : 0;
      at.lift = lift;
      let p = this.people[a.id];
      if (!p) {
        const el = box(null, null, BOX_W * S, BOX_H * S, "");
        el.className = "walker";
        el.addEventListener("click", () => this.pick(a.id, true));
        p = this.people[a.id] = { el, pose: "", bubble: "" };
        this.root.append(el);
      }
      p.el.title = `${a.name}: ${a.title || a.status}`;
      p.el.classList.toggle("picked", this.picked === a.id);
      p.el.style.zIndex = seated ? (g.deskPos(this.desk[a.id]).back ? 11 : 21) : 40 + Math.round(at.y / 10);
      this.move(p.el, at, BOX_W * S, BOX_H * S);
      const bubble = walking ? "" : waiting ? `need:${a.need?.kind}:${a.need?.count}` : chatting ? "chat" : napping ? "nap" : st === "blocked" ? "blocked" : st === "done" ? "done" : "";
      const pose = [who, doing, bubble].join();
      if (pose === p.pose) return;
      p.pose = pose;
      const body = box(0, -lift, BOX_W * S, BOX_H * S, "", this.actor(who, doing));
      const top = (BOX_H - HEAD) * S - 20 - lift, tip = (color, t) => { const b = text(box((BOX_W * S) / 2 - 4, top, null, null, `color:${color}`), t); b.className = "bubble"; return b; };
      p.say = null;
      let b = null;
      if (waiting && bubble) {
        const [label, color] = NEED[a.need.kind] ?? ["needs you", "#e05252"];
        b = tip(color, say(label) + (a.need.count > 1 ? ` +${a.need.count - 1}` : ""));
        Object.assign(b.style, { left: "50%", transform: "translateX(-50%)", borderColor: color, borderWidth: "2px" });
        if (a.need.kind === "waiting" || a.need.kind === "stuck") b.classList.add("blink");
      } else if (bubble === "chat") { b = tip("#5b4a5e", ""); p.say = { el: b, lines: CHAT, from: hashOf(a.id) % CHAT.length }; }
      else if (bubble === "nap") { b = tip("#8b78d6", "zZz"); p.say = { el: b, lines: ["z", "zZ", "zZz", "zZ"], from: 0 }; }
      else if (bubble === "blocked") { b = tip("#e05252", "!"); b.classList.add("blink"); }
      else if (bubble === "done") { b = tip("#2f9a50", "✓"); b.style.top = top - 4 * S + "px"; }
      p.el.replaceChildren(body, ...(b ? [b] : []));
      this.chatter();
    }

    /** What the ones at the cooler are saying now, and the sleepers' z's. */
    chatter() {
      for (const p of Object.values(this.people)) if (p.say) p.say.el.textContent = p.say.lines[(p.say.from + this.tick) % p.say.lines.length];
    }

    /** Someone was tapped. Tapping a person again keeps them picked: the page closes what it opened. */
    pick(id, person) {
      this.picked = !person && this.picked === id ? null : id;
      this.draw();
      this.onPick?.(this.picked, this.list.find((a) => a.id === id)?.need && this.at[id]?.spot === "reception" ? this.list.find((a) => a.id === id).need : null);
    }

    /** The colour of the floor someone sits on (their project's); none for the manager. */
    colorOf(id) {
      const names = [...new Set(this.list.map((a) => a.group || ""))].filter(Boolean), a = this.list.find((x) => x.id === id);
      return a?.group ? RUGS[names.indexOf(a.group) % RUGS.length] : null;
    }

    /** The page says who is picked (or nobody), for the nameplate and the thought. */
    select(id) { if (this.picked !== id) { this.picked = id; this.draw(); } }

    /** What the picked one is working on, in a thought cloud over their head. */
    thought(g) {
      this.cloud?.remove();
      const a = this.list.find((x) => x.id === this.picked), at = a && this.at[a.id];
      if (!at) return;
      const x = Math.max(4, at.x - 20), y = Math.max(2, at.y - HEAD * S - (at.lift ?? 0) - 46);
      this.cloud = box(x, y, null, null, "z-index:70;pointer-events:none",
        text(box(0, 0, null, null, "position:relative;max-width:260px;padding:4px 8px;border-radius:10px;background:#fff;border:1px solid #5b4a5e;color:#5b4a5e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"), `💭 ${(a.title || a.status).replace(/\s+/g, " ").trim()}`),
        box(16, 26, 7, 7, "border-radius:50%;background:#fff;border:1px solid #5b4a5e"), box(22, 35, 4, 4, "border-radius:50%;background:#fff;border:1px solid #5b4a5e"));
      this.root.append(this.cloud);
      void g;
    }

    // ---- the cat ---------------------------------------------------------------------------
    /** Picks the cat's next stop: a nap on an empty desk, or a sit somewhere on the floor. */
    wanderCat() {
      const g = this.g, c = this.cat;
      if (!g || !this.ANIM["cat-sit"]) return false;
      if (c.goal === "sleep" && this.away.includes(c.desk) && Date.now() - c.since < 60000) return false;
      if (this.away.length && Math.random() < 0.45) this.cat = { goal: "sleep", desk: this.away[Math.floor(Math.random() * this.away.length)], since: Date.now() };
      else this.cat = { goal: "sit", desk: null, x: Math.round(g.x0 + Math.random() * (g.couchX + this.w("couch-lavender") - g.x0)), since: Date.now() };
      return true;
    }

    kitty(g) {
      if (!this.ANIM["cat-sit"]) return;
      const c = this.cat, onDesk = c.goal === "sleep", pos = onDesk ? g.deskPos(c.desk) : null;
      const x = onDesk ? pos.x + (DESK.x + 16) * S : (c.x ?? g.couchX - 20 * S), y = onDesk ? pos.y - this.surface(c.desk) + 4 * S : g.floorY + 2 * S;
      const at = this.walk("cat", { spot: `${c.goal}-${c.desk}-${c.since}`, x, y }, null, CAT_SPEED);
      const walking = Date.now() < at.until;
      if (walking) at.face = Math.sign(at.x - at.fromX) || 1;
      const pose = (walking ? "walk" : onDesk ? "sleep" : "sit") + ((at.face ?? 1) < 0 ? "-l" : "");
      if (!this.catEl) { this.catEl = box(null, null, CAT_W * S, CAT_H * S, "z-index:50;pointer-events:none"); this.catEl.className = "walker"; this.root.append(this.catEl); }
      this.move(this.catEl, at, CAT_W * S, CAT_H * S);
      if (pose !== this.catPose) { this.catPose = pose; this.catEl.replaceChildren(this.clip(`cat-${pose}`, (CAT_W / 2) * S, CAT_H * S, S * CAT_SCALE)); }
    }
  }

  window.OfficeScene = OfficeScene;
})();
