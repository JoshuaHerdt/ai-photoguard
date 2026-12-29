/* AI-Photoguard – die Messbox als 3D-Rundgang (three.js r128, lokal unter assets/vendor), v4.
   8 Stationen von außen nach innen. Weiter/Zurück, Striche, Pfeiltasten oder automatischer Rundgang;
   Ziehen dreht das Modell. Kein Scroll-Pinning – die Seite scrollt ganz normal (wichtig für Safari/iOS).
   v4: Nachtstudio statt hellem Studio; Station 5: Lichtfarbe selbst wählen; Station 6: Lichttakt in Echtzeit
   (11 s an, 6 s messen) mit Anzeige, was das Spektrometer sieht; Station 8: die ganze Box aufgeschnitten.
   Beschriftungen zeigen auf echte Bauteile – in der Explosionsansicht sinkt der Boden mit ab, damit nichts
   darin verschwindet.
   Direkt verlinkbar: messbox.html#station-5 öffnet Station 5 (praktisch für einen QR-Code an der Box).
   Modell: assets/data/messbox-heute.js (erzeugt von _werkzeuge/messbox3d/packen.py aus dem Fusion-Export der
   Messbox 13.10.26, Stand 25.12.2026), gelesen von mbmodell.js. Koordinaten wie in Fusion: x, y nach vorne, z oben, mm. */
(function () {
  "use strict";

  const section = document.querySelector(".mbx");
  if (!section) return;
  const N = 8;
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, el = section) => el.querySelector(s);
  const $$ = (s, el = section) => Array.from(el.querySelectorAll(s));
  const canvas = $(".mbx__canvas");
  const svg = $(".mbx__lines");
  const labWrap = $(".mbx__labels");
  const ui = $(".mbx__ui");
  const panels = $$(".mbx__panel");
  const dots = $$(".mbx__dots button");
  const stationBtns = $$(".mbx__stations button");
  const prevBtn = $(".mbx__btn--prev");
  const nextBtn = $(".mbx__btn--next:not(.mbx__btn--chapter)");
  const chapterBtn = $(".mbx__btn--chapter");
  const playBtn = $(".mbx__play");
  const hint = $(".mbx__hint");
  const ledBtns = $$(".ledsel button");
  const ledA = $("[data-li='a']");
  const ledE = $("[data-li='e']");
  const ledBar = $(".absbar i");
  const takt = $(".takt");
  const taktLabel = $(".takt__label");
  const taktLeft = $(".takt__left");
  const taktHead = $(".takt__bar i");
  const scopeState = $(".scope__state");
  const scopeLed = $(".scope .sc-led");

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, u) => a + (b - a) * u;
  const sio = (u) => 0.5 - 0.5 * Math.cos(Math.PI * u);
  const easeIO = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

  // ── Die vier LEDs: Farbe, Beschriftung, Absorption von Methylenblau (Literaturdaten, Quelle [18]) und Photonenenergie ──
  const LEDS = [
    { nm: 660, hex: 0xff3b2f, css: "#ff4a3d", txt: "660 nm · tiefrot", abs: 97 },
    { nm: 590, hex: 0xffa21a, css: "#ffab2e", txt: "590 nm · gelb", abs: 30 },
    { nm: 480, hex: 0x12c6d6, css: "#22cfdc", txt: "480 nm · türkis", abs: 3 },
    { nm: 450, hex: 0x4d5bff, css: "#6f7cff", txt: "450 nm · königsblau", abs: 2 },
  ];
  const fmt = (v, d) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
  let ledTarget = 0;   // gewählte Farbe
  let ledShown = 0;    // Farbe, die gerade im Modell leuchtet
  let swapT0 = -1e9;   // Beginn des letzten Modulwechsels
  let lastPick = -1e9; // letzte Auswahl von Hand (dann kein automatischer Farbwechsel im Rundgang)
  function setLedUI(i) {
    const L = LEDS[i];
    ledBtns.forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
    if (ledA) ledA.textContent = "≈ " + L.abs + " % des Maximums";
    if (ledE) ledE.textContent = fmt(1239.84 / L.nm, 2) + " eV pro Photon";
    if (ledBar) { ledBar.style.setProperty("--w", Math.max(2, L.abs) + "%"); ledBar.style.setProperty("--c", L.css); }
    if (scopeLed) {
      scopeLed.setAttribute("transform", "translate(" + (((L.nm - 660) / 350) * 300).toFixed(1) + " 0)");
      scopeLed.style.stroke = L.css;
      scopeLed.style.fill = L.css + "55";
    }
  }
  function pickLed(i, byHand) {
    if (byHand) lastPick = performance.now();
    if (i === ledTarget) return;
    ledTarget = i;
    swapT0 = performance.now();
    setLedUI(i);
    if (api) api.kick();
  }
  ledBtns.forEach((b, j) => b.addEventListener("click", () => pickLed(j, true)));
  setLedUI(0);

  // ── Station aus der Adresse (#station-1 … #station-8) ──
  const m = /station-(\d)/.exec(location.hash);
  let target = m ? Math.max(0, Math.min(N - 1, parseInt(m[1], 10) - 1)) : 0;

  // ── Bedienung (funktioniert schon, bevor das 3D-Modell geladen ist) ──
  let api = null; // wird von init() gesetzt
  function setUI(i) {
    // Das Textfeld ist nur so hoch wie der Text dieser Station; die Höhe gleitet beim Wechsel
    const pb = $(".mbx__panels"), h0 = pb ? pb.offsetHeight : 0;
    panels.forEach((p, j) => p.classList.toggle("is-on", j === i));
    const h1 = pb ? pb.offsetHeight : 0;
    if (pb && pb.animate && !REDUCED && section.classList.contains("is-gl") && Math.abs(h1 - h0) > 2)
      pb.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 480, easing: "cubic-bezier(0.22, 0.8, 0.24, 1)" }).onfinish = () => setTimeout(moreHint, 200);
    dots.forEach((d, j) => {
      d.classList.toggle("is-on", j === i);
      d.classList.toggle("is-past", j < i);
      if (j === i) d.setAttribute("aria-current", "step"); else d.removeAttribute("aria-current");
    });
    stationBtns.forEach((b, j) => b.classList.toggle("is-on", j === i));
    prevBtn.disabled = i === 0;
    // An der letzten Station führt der Knopf direkt zum nächsten Kapitel.
    const last = i === N - 1;
    nextBtn.hidden = last;
    if (chapterBtn) { if (last && chapterBtn.hidden) chapterArmed = performance.now(); chapterBtn.hidden = !last; }
    const sc = $(".mbx__panels");
    if (sc) { sc.scrollTop = 0; requestAnimationFrame(moreHint); setTimeout(moreHint, 700); }
    // Sprungmarken wie #platine nicht löschen, sonst springt der Browser nicht dorthin.
    if (i === 0 && location.hash.length > 1 && !/^#station-/.test(location.hash)) return;
    try { history.replaceState(null, "", i === 0 ? location.pathname + location.search : "#station-" + (i + 1)); } catch (e) { /* eingebettete Ansicht ohne Verlauf */ }
  }
  // Handy: Textfeld einklappen, damit das 3D-Modell mehr Platz bekommt (wird gemerkt)
  const foldBtn = $(".mbx__fold");
  function setFold(on, still) {
    section.classList.toggle("is-folded", on);
    if (foldBtn) { foldBtn.setAttribute("aria-expanded", String(!on)); foldBtn.querySelector("span").textContent = on ? "Mehr Text" : "Weniger Text"; }
    if (!still) try { localStorage.setItem("apg-mbx-fold", on ? "1" : "0"); } catch (e) { /* privat */ }
    if (typeof moreHint === "function") { requestAnimationFrame(moreHint); setTimeout(moreHint, 450); }
  }
  if (foldBtn) foldBtn.addEventListener("click", () => setFold(!section.classList.contains("is-folded")));
  // Auf dem Handy startet das Textfeld kurz (Haupttext, ohne Zusatzwissen), damit das Modell groß genug ist
  let foldWahl = null;
  try { foldWahl = localStorage.getItem("apg-mbx-fold"); } catch (e) { /* privat */ }
  if (foldWahl === "1" || (foldWahl == null && window.innerWidth < 700)) setFold(true, true);

  // Passt der Text nicht ganz ins Textfeld (Handy), blendet der untere Rand weich aus – Zeichen zum Weiterscrollen.
  const panelsBox = $(".mbx__panels");
  function moreHint() {
    if (!panelsBox) return;
    const more = panelsBox.scrollHeight - panelsBox.clientHeight - panelsBox.scrollTop > 6;
    panelsBox.classList.toggle("is-more", more);
  }
  if (panelsBox) {
    panelsBox.addEventListener("scroll", moreHint, { passive: true });
    window.addEventListener("resize", moreHint);
    setTimeout(moreHint, 400);
  }
  function go(i, fromTour) {
    i = Math.max(0, Math.min(N - 1, i));
    if (!fromTour) setTour(false);
    if (i === target && !(api && api.moving())) return;
    target = i;
    setUI(i);
    if (api) api.goTo(i);
  }
  // Erscheint „Kapitel 2“ an der Stelle von „Weiter“, zählt ein versehentlicher Doppeltipp nicht als Klick
  var chapterArmed = 0; // var: wird schon in setUI() benutzt
  if (chapterBtn) chapterBtn.addEventListener("click", (e) => { if (performance.now() - chapterArmed < 700) e.preventDefault(); });
  prevBtn.addEventListener("click", () => go(target - 1));
  nextBtn.addEventListener("click", () => go(target + 1));
  dots.forEach((d, j) => d.addEventListener("click", () => go(j)));
  stationBtns.forEach((b, j) => b.addEventListener("click", () => go(j)));
  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, textarea, select, .carousel__track")) return;
    const r = section.getBoundingClientRect();
    if (r.bottom < window.innerHeight * 0.4 || r.top > window.innerHeight * 0.6) return;
    if (e.key === "ArrowRight") { e.preventDefault(); go(target + 1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); go(target - 1); }
  });

  // Automatischer Rundgang
  let touring = false;
  let tourTimer = 0;
  function setTour(on) {
    touring = on;
    playBtn.classList.toggle("is-playing", on);
    $("span", playBtn).textContent = on ? "Pause" : "Automatisch";
    playBtn.setAttribute("aria-label", on ? "Rundgang anhalten" : "Rundgang automatisch abspielen");
    clearTimeout(tourTimer);
    if (on) {
      if (target === N - 1) go(0, true);
      else scheduleTour(api ? 600 : 7000);
    }
  }
  function scheduleTour(ms) {
    clearTimeout(tourTimer);
    tourTimer = setTimeout(() => {
      if (!touring) return;
      if (target >= N - 1) { setTour(false); return; }
      go(target + 1, true);
    }, ms);
  }
  playBtn.addEventListener("click", () => setTour(!touring));

  setUI(target);

  // ── Ohne WebGL: Stationen als Liste ──
  function goStatic(why) {
    if (why) console.warn("Messbox: Textfassung, weil", why);
    setTour(false);
    section.classList.add("is-static");
    section.classList.remove("is-gl");
    section.style.setProperty("--dark", "0");
  }

  // ── three.js und Modelldaten nachladen (beides liegt lokal – läuft auch ohne Internet) ──
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = res;
      s.onerror = () => rej(new Error("Laden fehlgeschlagen: " + src));
      document.head.appendChild(s);
    });
  }
  // Bei sehr langsamem Netz erscheint nach 20 s erst die Textfassung – kommt das Modell danach doch noch an,
  // wird automatisch auf 3D umgeschaltet.
  const slow = setTimeout(() => goStatic("das Laden dauert sehr lange"), 20000);
  const VER = (/[?&]v=([\w.]+)/.exec((document.querySelector('script[src*="messbox.js"]') || {}).src || "") || [0, "1"])[1];
  const THREE_SRC = window.APG_THREE_SRC || "assets/vendor/three.min.js";
  Promise.all([window.THREE ? Promise.resolve() : loadScript(THREE_SRC), loadScript("assets/js/mbmodell.js?v=" + VER), loadScript("assets/data/messbox-heute.js")])
    .then(() => {
      clearTimeout(slow);
      section.classList.remove("is-static");
      try { init(); } catch (e) { goStatic(e); }
    })
    .catch((e) => { clearTimeout(slow); goStatic(e); });

  // ── Szene ──
  function init() {
    const THREE = window.THREE;
    const MB = window.MBModell;
    const D = window.MB_MODELLE && window.MB_MODELLE.heute;
    if (!THREE || !MB || !D) throw new Error("Daten fehlen");

    const SX = -33.1, SY = -17.6; // optische Achse: Küvette, Acrylstab und LED stehen genau übereinander
    const TY = 56;                // Zwillingsküvette steht davor
    const small = () => window.innerWidth < 1000;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); goStatic("WebGL-Kontext verloren"); });

    // Nachtstudio (außen) und Dunkelkammer (innen): zwischen beiden wird mit --dark weich überblendet
    const NIGHT = { hemi: 0.95, hemiSky: 0xdfe3ea, hemiGround: 0x26282e, key: 0.95, fill: 0.34, rim: 0.8, fog: 0x121317, near: 1100, far: 3300, floor: 0x1a1b20, grid: 0x45484f, gridA: 0.38 };   // v6: neutral statt Nachtblau
    const DARKROOM = { hemi: 0.66, hemiSky: 0xcfd5e0, hemiGround: 0x1b1c21, key: 0.9, fill: 0.3, rim: 0.95, fog: 0x0b0c0f, near: 1100, far: 3300, floor: 0x131418, grid: 0x393c43, gridA: 0.46 };

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(NIGHT.fog, NIGHT.near, NIGHT.far);
    const camera = new THREE.PerspectiveCamera(30, 1, 20, 9000);
    camera.up.set(0, 0, 1);
    const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 400); // schneidet vorne weg (y > Wert)
    const cutSide = new THREE.Plane(new THREE.Vector3(1, 0, 0), 400);   // schneidet seitlich weg (x < −Wert)
    const CLIP = [cutPlane, cutSide];
    // Der Lichtkopf wird etwas tiefer geschnitten (durch die Mitte), damit man den Acrylstab darin sieht
    const headPlane = cutPlane.clone(), headSide = cutSide.clone();
    const CLIP_KOPF = [headPlane, headSide];

    // Licht
    const hemi = new THREE.HemisphereLight(NIGHT.hemiSky, NIGHT.hemiGround, NIGHT.hemi);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, NIGHT.key);
    key.position.set(320, 520, 640);
    key.castShadow = true;
    const sm = small() ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    Object.assign(key.shadow.camera, { left: -460, right: 460, top: 460, bottom: -460, near: 10, far: 2400 });
    key.shadow.bias = -0.0008;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xffd7b0, NIGHT.fill);
    fill.position.set(-420, 320, 220);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xc9d3e6, NIGHT.rim);
    rim.position.set(-520, -420, 300);
    scene.add(rim);
    const ledLight = new THREE.PointLight(0xff2a1f, 0, 190, 2);
    ledLight.position.set(SX, SY + 4, 62);
    scene.add(ledLight);
    const liquidLight = new THREE.PointLight(0x2e6bff, 0.9, 150, 2);
    liquidLight.position.set(SX, SY + 14, 30);
    scene.add(liquidLight);

    const FLOOR_Z = -50.8;
    const floorMat = new THREE.MeshPhongMaterial({ color: NIGHT.floor, shininess: 22, specular: 0x1c2436 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), floorMat);
    floor.position.z = FLOOR_Z;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(2400, 48, 0xffffff, 0xffffff);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = FLOOR_Z + 0.2;
    grid.material.transparent = true;
    grid.material.opacity = NIGHT.gridA;
    grid.material.color.setHex(NIGHT.grid);
    scene.add(grid);

    const ENV = MB.himmel(THREE);
    function mat(color, shin, specAmt, extra) {
      const spec = new THREE.Color(0xffffff).multiplyScalar(specAmt);
      return new THREE.MeshPhongMaterial(Object.assign({ color, specular: spec, shininess: shin, clippingPlanes: CLIP, clipShadows: true }, extra || {}));
    }
    const metal = (c, refl) => mat(c, 60, 0.45, { envMap: ENV, reflectivity: refl || 0.3, combine: THREE.MixOperation });
    const glass = (c, o) => mat(c, 120, 0.9, { side: THREE.DoubleSide, transparent: true, opacity: o, depthWrite: false, envMap: ENV, reflectivity: 0.35, combine: THREE.MixOperation });
    const liquidMat = mat(0x1747b8, 90, 0.5, { transparent: true, opacity: 0.94, emissive: 0x2a63ff, emissiveIntensity: 0.4 });
    const twinMat = mat(0x1747b8, 90, 0.5, { transparent: true, opacity: 0.94, emissive: 0x2a63ff, emissiveIntensity: 0.32 });
    const cables = [], objs = [], caps = [], NAMED = {};
    function add(obj, id, grp, shadow) {
      obj.castShadow = shadow !== false;
      obj.receiveShadow = shadow !== false;
      scene.add(obj);
      objs.push({ obj, base: obj.position.clone(), id, grp });
      return obj;
    }
    const METALL = /^(A0|K06|K13|K17|K19|K20|K32b|K32c|K37|K56|K57|N0[24])/;
    const GLAS = { K02: [0xe8f0ff, 0.2], K04: [0xe8f0ff, 0.2], K09: [0xe8f0ff, 0.3], K08: [0xfff1ec, 0.3] };
    const C0 = new THREE.Color();
    D.teile.forEach((t) => {
      const geo = MB.geometrie(THREE, D, t);
      const alu = METALL.test(t.id) && t.id !== "A06";
      let m;
      if (t.id === "K03") m = liquidMat;
      else if (t.id === "K05") m = twinMat;
      else if (GLAS[t.id]) m = glass(GLAS[t.id][0], GLAS[t.id][1]);
      else if (t.id === "K12") m = mat(0xf2f4f7, 40, 0.3, { emissive: 0xff2a1f, emissiveIntensity: 0.1 });
      else {
        C0.set(t.c);
        const hell = (C0.r + C0.g + C0.b) / 3;
        if (hell < 0.2 && !/^K5[0-3]|^K61|^A05/.test(t.id)) C0.lerp(new THREE.Color(0x8a909c), 0.16); // Schwarz etwas aufhellen, damit die Form lesbar bleibt
        else if (hell > 0.6) C0.multiplyScalar(0.66); // Alu und helles PLA nicht überstrahlen
        if (/^K4[123]$/.test(t.id)) C0.set(0x4a4d54);
        m = alu ? metal(C0.getHex(), /^A0[1-4]/.test(t.id) ? 0.22 : 0.34) : mat(C0.getHex(), 24, 0.16);
      }
      const fest = !m.transparent;
      const kopf = fest && (t.g === "kopf" || t.g === "modul") && t.id !== "K12";
      if (kopf) m.clippingPlanes = CLIP_KOPF;
      const mesh = new THREE.Mesh(geo, m);
      if (fest) {
        // Schnittflächen: Innenseiten in einer ruhigen Farbe zeichnen, dann wirken aufgeschnittene Teile massiv
        C0.copy(m.color).lerp(new THREE.Color(0xffffff), alu ? 0 : 0.1).multiplyScalar(alu ? 0.72 : 0.85);
        const cap = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: C0.getHex(), side: THREE.BackSide, clippingPlanes: kopf ? CLIP_KOPF : CLIP }));
        mesh.add(cap);
        caps.push(cap);
      }
      add(mesh, t.id, t.g, fest);
      if (t.id === "W13") cables.push({ obj: mesh, grp: t.g });
      NAMED[t.id] = mesh;
    });
    ["K03", "K05"].forEach((id) => (NAMED[id].renderOrder = 1));
    ["K02", "K04", "K08", "K09"].forEach((id) => (NAMED[id].renderOrder = 2));
    D.kab.forEach((k) => {
      C0.set(k.c);
      if ((C0.r + C0.g + C0.b) / 3 < 0.2) C0.lerp(new THREE.Color(0x8a909c), 0.14);
      const mesh = add(new THREE.Mesh(MB.schlauch(THREE, k), mat(C0.getHex(), 30, 0.2, { side: THREE.DoubleSide })), k.id, k.g);
      if (k.g !== "kopf") cables.push({ obj: mesh, grp: k.g });
    });

    // Lichteffekte
    function radialTexture(stops) {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const g = c.getContext("2d");
      const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      stops.forEach(([o, col]) => r.addColorStop(o, col));
      g.fillStyle = r;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    }
    const GLOW = radialTexture([[0, "rgba(255,255,255,1)"], [0.22, "rgba(255,255,255,0.55)"], [1, "rgba(255,255,255,0)"]]);
    const DOT = radialTexture([[0, "rgba(255,255,255,1)"], [0.35, "rgba(255,255,255,0.9)"], [0.6, "rgba(255,255,255,0.2)"], [1, "rgba(255,255,255,0)"]]);
    const additive = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const fx = (mm) => { mm.renderOrder = 3; scene.add(mm); return mm; };
    const beamCore = fx(new THREE.Mesh(new THREE.BoxGeometry(5, 5, 101), additive(0xff2a1f, 0)));
    beamCore.position.set(SX, SY, 109.6); // Licht läuft im Acrylstab nach unten
    const beamSoft = fx(new THREE.Mesh(new THREE.BoxGeometry(9.8, 9.8, 100.6), additive(0xff2a1f, 0)));
    beamSoft.position.set(SX, SY, 109.6);
    const beamFan = fx(new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 14.4, 32, 1, true), additive(0xff2a1f, 0)));
    beamFan.rotation.x = Math.PI / 2;
    beamFan.position.set(SX, SY, 52);
    const beamIn = fx(new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4, 34, 24, 1, true), additive(0xff2a1f, 0)));
    beamIn.rotation.x = Math.PI / 2;
    beamIn.position.set(SX, SY, 27.6);
    const sprite = (map, scale, color) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 }));
      s.scale.set(scale, scale, 1);
      s.renderOrder = 4;
      scene.add(s);
      return s;
    };
    const glowStar = sprite(GLOW, 52, 0xff2a1f);
    const glowMouth = sprite(GLOW, 34, 0xff2a1f);
    glowMouth.position.set(SX, SY, 58);
    const glowLiquid = sprite(GLOW, 64, 0x2a63ff);
    glowLiquid.position.set(SX, SY, 28);
    const glowTwin = sprite(GLOW, 54, 0x2a63ff);
    glowTwin.position.set(SX, TY, 22);
    const SPARK_N = 120, WEG = 116; // Lichtweg von der LED bis zur Lösung
    const sparkPos = new Float32Array(SPARK_N * 3);
    const sparkCol = new Float32Array(SPARK_N * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute("color", new THREE.BufferAttribute(sparkCol, 3));
    const sparkMat = new THREE.PointsMaterial({ map: DOT, color: 0xffb3a8, size: 2.4, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    fx(new THREE.Points(sparkGeo, sparkMat));
    const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    const measBeam = fx(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 66, 16), additive(0xfff1d6, 0)));
    measBeam.rotation.z = Math.PI / 2;
    measBeam.position.set(SX, SY, 24);
    const measSoft = fx(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 66, 16), additive(0xffe2b0, 0)));
    measSoft.rotation.z = Math.PI / 2;
    measSoft.position.set(SX, SY, 24);

    // ── Explosionsansicht ──
    const EXG = {
      vorne: [0, 150, 0], hinten: [0, -70, 0], rechts: [120, 0, 0], links: [-120, 0, 0], boden: [0, 0, -26],
      sockel: [0, 0, -78], fach: [0, 128, -78], optik: [0, 0, 34], probe: [0, 0, 74], geraet: [0, 0, 0],
      zwilling: [0, 48, 6], klima: [0, 128, 0], elek: [0, -150, 0], rueck: [0, -225, 0], luft: [0, -96, 0],
    };
    const FLOOR_DROP = 80; // so tief sinkt der Boden in der Explosionsansicht

    // ── Stationen: Kamera (Blickpunkt q, Richtung, Abstand) und Zustände ──
    const KF = [
      { p: [390, 660, 370], q: [0, -14, 58] },     // 0 außen
      { p: [-300, -640, 165], q: [20, -70, 22] },  // 1 Elektronik
      { p: [-330, 720, 520], q: [-15, -5, 140] },  // 2 Deckel
      { p: [800, 1040, 760], q: [0, 0, 112] },     // 3 Aufbau (Explosion)
      { p: [SX + 150, 470, 190], q: [SX, SY, 100] }, // 4 Lichtfarben
      { p: [SX + 40, 330, 120], q: [SX + 8, SY, 42] }, // 5 Messung
      { p: [-450, 95, 170], q: [SX, 17, 56] },     // 6 Kontrolle
      { p: [-760, 360, 350], q: [0, -26, 66] },    // 7 ganze Box, aufgeschnitten
    ];
    // Was an jeder Station ganz im Bild sein muss (Baugruppen g oder ein fester Quader b). Daraus berechnet
    // applyView() den Ausschnitt, egal wie groß der Bildschirm ist.
    const FOKUS = [
      { alles: true },
      { g: ["elek", "rueck", "luft"] },
      { g: ["kopf", "klappe", "deckel"], b: [[-100, -80, 70], [100, 80, 146]] },
      { alles: true },
      { g: ["modul", "probe"], b: [[SX - 34, SY - 10, 4], [SX + 34, SY + 10, 182]] },
      { b: [[SX - 62, SY - 8, 2], [SX + 62, SY + 8, 92]] },
      { b: [[SX - 8, SY - 28, 2], [SX + 8, TY + 26, 112]] },
      { alles: true },
    ];
    const VAL = {
      explode: [0, 0, 0, 1, 0, 0, 0, 0],
      elek: [0, 1, 0, 0, 0, 0, 0, 0],        // Rückdeckel zur Seite
      lid: [0, 0, 46, 84, 0, 0, 0, 0],       // Deckel
      klappe: [0, 0, 44, 30, 0, 0, 0, 0],    // Wechselklappe über dem Deckel
      kopf: [0, 0, 150, 192, 0, 0, 0, 0],    // Lichtkopf
      modul: [0, 0, 0, 40, 0, 0, 0, 0],      // LED-Modul über dem Lichtkopf
      cut: [400, 400, 400, 400, SY + 6.35, SY + 6.35, 400, 400],
      side: [400, 400, 400, 400, 400, 400, 6.35 - SX, 6.35 - SX],
      keyx: [320, 320, 320, 320, 320, 320, -430, -430],
      beam: [0, 0, 0, 0, 1, 1, 1, 1],
      glowL: [0, 0, 0, 0, 1, 1, 1, 1],
      twin: [0, 0, 0, 0, 0, 0, 1, 1],
      dark: [0, 0, 0, 0, 1, 1, 1, 0.6], // im Inneren: Dunkelkammer
    };
    const ST = KF.map((k, i) => {
      const v = [k.p[0] - k.q[0], k.p[1] - k.q[1], k.p[2] - k.q[2]];
      const r = Math.hypot(v[0], v[1], v[2]);
      const vals = {};
      Object.keys(VAL).forEach((n) => (vals[n] = VAL[n][i]));
      return { q: k.q.slice(), az: Math.atan2(v[1], v[0]), el: Math.asin(v[2] / r), r, b: [0, 0, 0.3, 0.3], v: vals };
    });
    const copyState = (S) => ({ q: S.q.slice(), az: S.az, el: S.el, r: S.r, b: S.b.slice(), v: Object.assign({}, S.v) });
    const angleTo = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
    // Direkte Überblendung A → B: Blickpunkt linear, Richtung auf dem kürzesten Bogen, Abstand logarithmisch.
    // Bei großen Schwenks fährt die Kamera kurz etwas zurück und höher – so bleibt sie immer außerhalb des Modells.
    function blendState(A, B, u, out) {
      const daz = angleTo(A.az, B.az);
      const arc = Math.sin(Math.PI * u);
      const swing = Math.min(1, Math.abs(daz) / Math.PI);
      out.q[0] = lerp(A.q[0], B.q[0], u); out.q[1] = lerp(A.q[1], B.q[1], u); out.q[2] = lerp(A.q[2], B.q[2], u);
      out.az = A.az + daz * u;
      out.el = lerp(A.el, B.el, u) + 0.12 * arc * Math.min(1, Math.abs(daz) / 1.2);
      out.r = Math.exp(lerp(Math.log(A.r), Math.log(B.r), u)) * (1 + (0.04 + 0.24 * swing) * arc);
      out.b[0] = lerp(A.b[0], B.b[0], u); out.b[1] = lerp(A.b[1], B.b[1], u);
      out.b[2] = Math.exp(lerp(Math.log(A.b[2]), Math.log(B.b[2]), u)); out.b[3] = Math.exp(lerp(Math.log(A.b[3]), Math.log(B.b[3]), u));
      for (const n in A.v) out.v[n] = lerp(A.v[n], B.v[n], u);
      return out;
    }
    function offsetFor(id, grp, S, ex) {
      const w = S.v;
      if (grp === "deckel") return [0, 0, w.lid];
      if (grp === "klappe") return [0, 0, w.lid + w.klappe];
      if (grp === "kopf" || grp === "kopfkabel") return [0, 0, w.kopf];
      if (grp === "modul") return [0, 0, w.kopf + w.modul];
      const v = EXG[grp] || [0, 0, 0];
      if (grp === "rueck") return [150 * w.elek, v[1] * ex - 30 * w.elek, 0];
      return [v[0] * ex, v[1] * ex, v[2] * ex];
    }

    // ── Beschriftungen an echten Bauteilpositionen (Punkt liegt auf dem Bauteil) ──
    const LABELS = [
      { st: 1, id: "K32", grp: "elek", at: [16, -123, -23], k: "Steuerung", t: "ESP32" },
      { st: 1, id: "K33", grp: "elek", at: [-23, -118.5, 45], k: "Treiber", t: "LDD-350L · 350 mA" },
      { st: 1, id: "K19", grp: "elek", at: [-78, -150, -22], k: "Luftpumpe", t: "bringt Sauerstoff", desk: true },
      { st: 1, id: "E02", grp: "rueck", at: [20, -159, 20], k: "Rückdeckel", t: "mit Speicherkarte", desk: true },
      { st: 2, id: "D11", grp: "kopf", at: [SX, SY + 20, 100], k: "Lichtkopf", t: "wird herausgehoben" },
      { st: 2, id: "D02", grp: "klappe", at: [SX - 30, 40, 145], k: "Wechselklappe", t: "hält mit Magneten" },
      { st: 2, id: "N01", grp: "deckel", at: [104, 77, 147], k: "Rändelschraube", t: "ohne Werkzeug", desk: true },
      { st: 3, id: "K13", grp: "modul", at: [SX, SY, 178], k: "Lichtkopf", t: "LED-Modul" },
      { st: 3, id: "K01", grp: "geraet", at: [50, 30, 40], k: "Spektrometer", t: "SpectroVis Plus", desk: true },
      { st: 3, id: "A04a", grp: "rechts", at: [113, 0, 90], k: "Wand", t: "Aluminium, 3 mm" },
      { st: 3, id: "A06", grp: "deckel", at: [-90, 40, 143], k: "Deckel", t: "mit Wechselöffnung", desk: true },
      { st: 3, id: "D17", grp: "fach", at: [0, 0, -36], k: "Schublade", t: "3 Ersatz-LED-Module" },
      { st: 4, id: "K12", grp: "modul", at: [SX, SY, 162], k: "LED-Modul", t: LEDS[0].txt, led: true },
      { st: 4, id: "K08", grp: "kopf", at: [SX, SY + 5, 110], k: "Acrylstab", t: "leitet das Licht" },
      { st: 4, id: "K03", grp: "probe", at: [SX, SY + 5, 30], k: "Probe", t: "Methylenblau", desk: true },
      { st: 5, id: "K03", grp: "probe", at: [SX, SY + 5, 38], k: "Probe", t: "Methylenblau" },
      { st: 5, id: "meas", grp: "geraet", at: [SX + 26, SY, 24], k: "Messstrahl", t: "quer zum Licht · 90°" },
      { st: 5, id: "D15", grp: "probe", at: [SX + 11, SY + 6, 53], k: "Schwimmende Kappe", t: "sitzt immer dicht", desk: true },
      { st: 6, id: "K03", grp: "probe", at: [SX - 5, SY, 36], k: "bestrahlt", t: "bleicht aus" },
      { st: 6, id: "K05", grp: "zwilling", at: [SX - 5, TY, 26], k: "Zwillingsküvette", t: "bleibt blau" },
      { st: 6, id: "K06", grp: "zwilling", at: [SX - 2, TY, 80], k: "Fühler", t: "misst ±0,2 °C", desk: true },
      { st: 7, id: "K12", grp: "modul", at: [SX, SY, 162], k: "Lichtkopf", t: LEDS[0].txt, led: true },
      { st: 7, id: "K03", grp: "probe", at: [SX - 5, SY, 28], k: "Probe", t: "Methylenblau" },
      { st: 7, id: "K05", grp: "zwilling", at: [SX - 5, TY, 24], k: "Kontrolle", t: "Zwillingsprobe" },
      { st: 7, id: "E04", grp: "elek", at: [-39, -112, 10], k: "Elektronik", t: "sitzt außerhalb", desk: true },
    ];
    const NS = "http://www.w3.org/2000/svg";
    LABELS.forEach((L) => {
      L.el = document.createElement("div");
      L.el.className = "mb-label";
      L.el.innerHTML = "<b>" + L.k + "</b><span>" + L.t + "</span>";
      L.txt = L.el.querySelector("span");
      labWrap.appendChild(L.el);
      L.line = document.createElementNS(NS, "line");
      L.dot = document.createElementNS(NS, "circle");
      L.dot.setAttribute("r", "3.5");
      svg.appendChild(L.line);
      svg.appendChild(L.dot);
      L.a = 0;
    });

    // ── Größe und Bildausschnitt: Modell in der freien Fläche neben/über dem Textfeld ──
    let W = 1, H = 1, uiBox = null;
    const headerH = () => (document.querySelector(".site-header") || { offsetHeight: 60 }).offsetHeight;
    function resize() {
      const w = section.clientWidth, h = section.clientHeight;
      if (Math.abs(w - W) < 2 && Math.abs(h - H) < 2 && uiBox) return;
      W = w; H = h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small() ? 2 : 1.75));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      measureUI();
      dirty = true;
    }
    function measureUI() {
      const s = section.getBoundingClientRect();
      const u = ui.getBoundingClientRect();
      uiBox = { left: u.left - s.left, right: u.right - s.left, top: u.top - s.top, bottom: u.bottom - s.top };
      const R = freeRect(); // Hinweis „Ziehen zum Drehen“ mitten in die freie Fläche
      hint.style.left = (R.x0 + R.x1) / 2 + "px"; hint.style.top = R.y0 + (R.y1 - R.y0) * 0.5 + "px";
    }
    // Freie Fläche für Modell und Beschriftungen: neben dem Textfeld (quer) oder darüber (hochkant)
    const isSide = () => uiBox.right < W * 0.66;
    function freeRect() {
      const y0 = headerH() + (W >= 1000 ? 66 : 56), rand = W < 700 ? 10 : 20;
      if (isSide()) return { x0: uiBox.right + rand, x1: W - rand, y0, y1: H - rand };
      return { x0: rand, x1: W - rand, y0, y1: Math.max(y0 + 120, uiBox.top - 12) };
    }
    // Ausdehnung der wichtigen Teile einer Station, gesehen von ihrer Kamera (Tangens-Einheiten: Mitte x, y, halbe Breite, halbe Höhe)
    function messeFokus(i) {
      const Z = ST[i], F = FOKUS[i], ex = Z.v.explode;
      const ca = Math.cos(Z.az), sa = Math.sin(Z.az), ce = Math.cos(Z.el), se = Math.sin(Z.el);
      const b = [1e9, 1e9, -1e9, -1e9];
      const pt = (x, y, z) => {
        const dx = x - Z.q[0], dy = y - Z.q[1], dz = z - Z.q[2];
        const tiefe = Z.r - (dx * ce * ca + dy * ce * sa + dz * se);
        const u = (-dx * sa + dy * ca) / tiefe, v = (-dx * se * ca - dy * se * sa + dz * ce) / tiefe;
        b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v);
      };
      const quader = (lo, hi, o) => { for (let k = 0; k < 8; k++) pt((k & 1 ? hi[0] : lo[0]) + o[0], (k & 2 ? hi[1] : lo[1]) + o[1], (k & 4 ? hi[2] : lo[2]) + o[2]); };
      if (F.b) quader(F.b[0], F.b[1], [0, 0, 0]);
      objs.forEach((o) => {
        if (!(F.alles ? o.grp !== "kopfkabel" : F.g && F.g.includes(o.grp))) return;
        if (cables.some((c) => c.obj === o.obj) && ex > 0.5) return;
        const g = o.obj.geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        const B = g.boundingBox, off = offsetFor(o.id, o.grp, Z, ex), p = o.base;
        quader([B.min.x + p.x, B.min.y + p.y, B.min.z + p.z], [B.max.x + p.x, B.max.y + p.y, B.max.z + p.z], off);
      });
      Z.b = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2];
    }
    let brenn = 1000; // Brennweite in Pixeln
    function applyView(b) {
      const R = freeRect(), w = R.x1 - R.x0, h = R.y1 - R.y0;
      // Neben dem Modell bleibt etwas Luft für die Beschriftungen; auf kleinen Flächen bekommt das Modell Vorrang
      const luftX = w > 760 ? 0.8 : w > 480 ? 0.88 : 0.94;
      brenn = Math.min((w * luftX) / (2 * b[2]), (h * 0.95) / (2 * b[3]));
      const px = (R.x0 + R.x1) / 2 - b[0] * brenn, py = (R.y0 + R.y1) / 2 + b[1] * brenn;
      camera.fov = (2 * Math.atan(H / 2 / brenn) * 180) / Math.PI;
      camera.setViewOffset(W, H, W / 2 - px, H / 2 - py, W, H); // ruft updateProjectionMatrix auf
    }

    // ── Beschriftungen verteilen ──
    // Jedes Schild steht fest an einem ruhigen Platz, nur die Linie folgt dem Bauteil. Gesucht wird der Platz, der möglichst
    // wenig vom Modell verdeckt, kein anderes Schild und keinen Punkt berührt und bei dem sich keine Linien kreuzen.
    const PROBEN = []; // Punkte auf den Oberflächen aller Teile: damit weiß die Suche, wo Modell zu sehen ist
    function sammleProben() {
      const a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();
      objs.forEach((o, oi) => {
        const pos = o.obj.geometry.attributes.position, idx = o.obj.geometry.index;
        const tri = (idx ? idx.count : pos.count) / 3, at = (k) => (idx ? idx.getX(k) : k);
        let rest = 0;
        for (let k = 0; k < tri; k++) {
          a.fromBufferAttribute(pos, at(k * 3)); c.fromBufferAttribute(pos, at(k * 3 + 1)); d.fromBufferAttribute(pos, at(k * 3 + 2));
          rest += n.subVectors(c, a).cross(d.clone().sub(a)).length() / 2 / 220;
          for (let m = 0; rest >= 1 && m < 160; m++, rest--) {
            let u = hash(oi * 97 + k * 3 + m * 17), v = hash(oi * 31 + k * 7 + m * 29 + 5);
            if (u + v > 1) { u = 1 - u; v = 1 - v; }
            PROBEN.push(oi, a.x + (c.x - a.x) * u + (d.x - a.x) * v, a.y + (c.y - a.y) * u + (d.y - a.y) * v, a.z + (c.z - a.z) * u + (d.z - a.z) * v);
          }
        }
      });
    }
    const ZELLE = 14;
    let raster = null, rw = 0, rh = 0;
    function baueRaster() {
      rw = Math.ceil(W / ZELLE) + 1; rh = Math.ceil(H / ZELLE) + 1;
      raster = new Uint8Array(rw * rh);
      for (let k = 0; k < PROBEN.length; k += 4) {
        const o = objs[PROBEN[k]];
        if (!o.obj.visible) continue;
        const p = o.obj.position, y = PROBEN[k + 2] + p.y, x = PROBEN[k + 1] + p.x;
        if (y > S.v.cut || x < -S.v.side) continue; // weggeschnitten
        V.set(x, y, PROBEN[k + 3] + p.z).project(camera);
        const cx = (((V.x + 1) / 2) * W / ZELLE) | 0, cy = (((1 - V.y) / 2) * H / ZELLE) | 0;
        if (cx >= 0 && cy >= 0 && cx < rw && cy < rh) raster[cy * rw + cx] = 1;
      }
    }
    const nah = (x, y, L, P) => [Math.max(P[0], Math.min(P[0] + L.lw, x)), Math.max(P[1], Math.min(P[1] + L.lh, y))];
    const seite = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const kreuzt = (a, b, c, d) => seite(a[0], a[1], b[0], b[1], c[0], c[1]) * seite(a[0], a[1], b[0], b[1], d[0], d[1]) < 0 && seite(c[0], c[1], d[0], d[1], a[0], a[1]) * seite(c[0], c[1], d[0], d[1], b[0], b[1]) < 0;
    // Läuft die Strecke a–b durch das Rechteck?
    function trifft(a, b, x0, y0, x1, y1) {
      let t0 = 0, t1 = 1;
      const d = [b[0] - a[0], b[1] - a[1]];
      for (const [p, q] of [[-d[0], a[0] - x0], [d[0], x1 - a[0]], [-d[1], a[1] - y0], [d[1], y1 - a[1]]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
        if (t0 > t1) return false;
      }
      return true;
    }
    function kosten(L, P, alle, R) {
      const x0 = P[0], y0 = P[1], x1 = x0 + L.lw, y1 = y0 + L.lh, A = [L.x, L.y], E = nah(L.x, L.y, L, P);
      let k = 0;
      if (x0 < R.x0 - 1 || y0 < R.y0 - 1 || x1 > R.x1 + 1 || y1 > R.y1 + 1) k += 4000;
      // verdecktes Modell
      let n = 0, z = 0;
      for (let cy = (y0 / ZELLE) | 0; cy <= ((y1 / ZELLE) | 0); cy++) for (let cx = (x0 / ZELLE) | 0; cx <= ((x1 / ZELLE) | 0); cx++) { z++; if (cx >= 0 && cy >= 0 && cx < rw && cy < rh) n += raster[cy * rw + cx]; }
      k += (n / z) * 260;
      const len = Math.hypot(E[0] - L.x, E[1] - L.y);
      k += len * 0.55 + (len < 30 ? (30 - len) * 14 : 0);
      for (const M of alle) {
        if (M === L) continue;
        if (M.x > x0 - 12 && M.x < x1 + 12 && M.y > y0 - 12 && M.y < y1 + 12) k += 900;
        if (!M.P) continue;
        const mx0 = M.P[0], my0 = M.P[1], mx1 = mx0 + M.lw, my1 = my0 + M.lh, ME = nah(M.x, M.y, M, M.P);
        if (x0 < mx1 + 10 && x1 > mx0 - 10 && y0 < my1 + 10 && y1 > my0 - 10) k += 3000;
        if (kreuzt(A, E, [M.x, M.y], ME)) k += 420;
        if (trifft(A, E, mx0 - 4, my0 - 4, mx1 + 4, my1 + 4)) k += 700;
        if (trifft([M.x, M.y], ME, x0 - 4, y0 - 4, x1 + 4, y1 + 4)) k += 700;
      }
      return k;
    }
    let platzT = 0, platzKey = "";
    function verteile(vis, now) {
      const R = freeRect(), key = target + "|" + W + "|" + H + "|" + Math.round(R.x0 / 6) + "|" + Math.round(R.y1 / 6) + "|" + vis.length;
      const neu = key !== platzKey;
      if (!neu && (now - platzT < 450 || !vis.some((L) => Math.hypot(L.x - L.px, L.y - L.py) > 14))) return;
      const frisch = vis.some((L) => !L.P);
      platzKey = key; platzT = now;
      baueRaster();
      vis.forEach((L) => { L.px = L.x; L.py = L.y; });
      const summe = () => vis.reduce((k, L) => k + kosten(L, L.P, vis, R), 0);
      const alt = vis.map((L) => L.P), altK = frisch ? Infinity : summe();
      let best = null, bestK = Infinity;
      const nx = 13, ny = 13;
      for (let start = 0; start < 3; start++) {
        const folge = vis.slice().sort((a, b) => (start === 0 ? a.y - b.y : start === 1 ? b.y - a.y : a.x - b.x));
        vis.forEach((L) => (L.P = null));
        for (let runde = 0; runde < 4; runde++) {
          let anders = false;
          folge.forEach((L) => {
            let bp = L.P, bk = bp ? kosten(L, bp, vis, R) - 0.5 : Infinity;
            for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
              const P = [R.x0 + (Math.max(0, R.x1 - R.x0 - L.lw) * i) / (nx - 1), R.y0 + (Math.max(0, R.y1 - R.y0 - L.lh) * j) / (ny - 1)];
              const k = kosten(L, P, vis, R);
              if (k < bk) { bk = k; bp = P; anders = true; }
            }
            L.P = bp;
          });
          if (!anders) break;
        }
        const k = summe();
        if (k < bestK) { bestK = k; best = vis.map((L) => L.P); }
      }
      // Nur umstellen, wenn es sich deutlich lohnt, sonst bleiben die Schilder ruhig stehen
      const nimm = neu || bestK < altK * 0.72 - 40 ? best : alt;
      vis.forEach((L, i) => (L.P = nimm[i]));
    }

    // ── Zustand ──
    const S = copyState(ST[target]); // aktueller (überblendeter) Zustand
    let tw = null;                   // laufender Übergang { from, to, t0, dur }
    let arrivedAt = performance.now();
    let dirty = true;
    let yaw = 0, pitch = 0, dragging = false, lastTouch = 0;
    let bleach = 0;
    let lastLedTxt = -1;
    let lastFrame = performance.now();
    let lastDark = -1;
    let lastSec = -1, lastOn = null;
    let uiTopS = null;

    function goTo(i) {
      const now = performance.now();
      const B = ST[i];
      const daz = Math.abs(angleTo(S.az, B.az));
      const zoom = Math.abs(Math.log(B.r / S.r));
      const explode = Math.abs(S.v.explode - B.v.explode);
      const dur = REDUCED ? 1 : Math.round(Math.min(2300, 1150 + 700 * (daz / Math.PI) + 320 * zoom + 300 * explode));
      tw = { from: copyState(S), to: i, t0: now, dur };
      lastTouch = Math.min(lastTouch, now - 2000); // Drehung beim Stationswechsel zurückführen
      lastSec = -1; lastOn = null;
      kick();
    }
    api = { goTo, moving: () => !!tw, kick: () => kick() };

    // Ziehen zum Drehen (Maus: beide Richtungen; Finger: waagerecht, senkrecht scrollt die Seite)
    let sx = 0, sy = 0, y0 = 0, p0 = 0, pid = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      pid = e.pointerId; dragging = true; sx = e.clientX; sy = e.clientY; y0 = yaw; p0 = pitch;
      canvas.classList.add("is-drag");
      try { canvas.setPointerCapture(pid); } catch (err) { /* Safari < 13 */ }
      hint.classList.remove("is-show");
      kick();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== pid) return;
      yaw = Math.max(-1.1, Math.min(1.1, y0 - (e.clientX - sx) * 0.006));
      if (e.pointerType === "mouse") pitch = Math.max(-0.35, Math.min(0.35, p0 + (e.clientY - sy) * 0.004));
      lastTouch = performance.now();
      dirty = true;
    });
    const endDrag = () => { dragging = false; pid = null; canvas.classList.remove("is-drag"); lastTouch = performance.now(); };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("lostpointercapture", endDrag);

    const V = new THREE.Vector3();
    const C = new THREE.Color();
    const CB = new THREE.Color();
    const WHITE = new THREE.Color(0xffffff);
    const DEEP = new THREE.Color(0x1747b8);
    const PALE = new THREE.Color(0xc2d8f4);
    const MB_GLOW = new THREE.Color(0x2a63ff);
    const mixHex = (tgt, a, b, u) => tgt.setHex(a).lerp(CB.setHex(b), u);

    // Nachtstudio ↔ Dunkelkammer
    function setDark(d) {
      if (d === lastDark) return;
      lastDark = d;
      hemi.intensity = lerp(NIGHT.hemi, DARKROOM.hemi, d);
      mixHex(hemi.color, NIGHT.hemiSky, DARKROOM.hemiSky, d);
      mixHex(hemi.groundColor, NIGHT.hemiGround, DARKROOM.hemiGround, d);
      key.intensity = lerp(NIGHT.key, DARKROOM.key, d);
      fill.intensity = lerp(NIGHT.fill, DARKROOM.fill, d);
      rim.intensity = lerp(NIGHT.rim, DARKROOM.rim, d);
      mixHex(scene.fog.color, NIGHT.fog, DARKROOM.fog, d);
      scene.fog.near = lerp(NIGHT.near, DARKROOM.near, d);
      scene.fog.far = lerp(NIGHT.far, DARKROOM.far, d);
      mixHex(floorMat.color, NIGHT.floor, DARKROOM.floor, d);
      mixHex(grid.material.color, NIGHT.grid, DARKROOM.grid, d);
      grid.material.opacity = lerp(NIGHT.gridA, DARKROOM.gridA, d);
      section.style.setProperty("--dark", d.toFixed(3));
    }

    function frame(now) {
      const t = now / 1000;
      const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
      lastFrame = now;
      const ease = (k) => 1 - Math.exp(-dt * k); // zeitbasiert, unabhängig von der Bildrate
      if (tw) {
        const u = clamp01((now - tw.t0) / tw.dur);
        blendState(tw.from, ST[tw.to], easeIO(u), S);
        if (u >= 1) {
          tw = null; arrivedAt = now;
          if (touring) scheduleTour(target === 4 ? 9000 : target === 5 ? 16000 : target === 6 ? 9000 : 6500);
        }
      }
      const station = tw ? -1 : target;
      const st = station >= 0 ? (now - arrivedAt) / 1000 : 0;

      // Kamera: Stationspose + Drehung durch Ziehen + leichtes Schweben; an der letzten Station langsames Pendeln
      if (!dragging && now - lastTouch > 2500) { yaw *= 1 - ease(4); pitch *= 1 - ease(4); }
      const showcase = station === 7 && !REDUCED ? 0.42 * Math.sin(st * 0.32) : 0;
      const sway = REDUCED ? 0 : 0.05 * Math.sin(t * 0.35);
      const az = S.az + yaw + sway + showcase;
      const el = Math.max(0.04, Math.min(1.4, S.el + pitch));
      camera.position.set(S.q[0] + S.r * Math.cos(el) * Math.cos(az), S.q[1] + S.r * Math.cos(el) * Math.sin(az), S.q[2] + S.r * Math.sin(el));
      // Textfeld kann je Station unterschiedlich hoch sein (Handy): Bildausschnitt gleitet weich mit
      const s0 = section.getBoundingClientRect(), u0 = ui.getBoundingClientRect();
      const topNow = u0.top - s0.top;
      uiTopS = uiTopS == null || !isFinite(uiTopS) ? topNow : uiTopS + (topNow - uiTopS) * ease(5);
      uiBox.top = uiTopS; uiBox.right = u0.right - s0.left;
      applyView(S.b);
      camera.lookAt(S.q[0], S.q[1], S.q[2]);
      camera.updateMatrixWorld();
      cutPlane.constant = S.v.cut;
      cutSide.constant = S.v.side;
      headPlane.constant = S.v.cut - 5.6;
      headSide.constant = S.v.side - 5.6;
      key.position.x = S.v.keyx;
      const offen = S.v.cut < 200 || S.v.side < 200;
      caps.forEach((c) => (c.visible = offen));
      setDark(sio(clamp01(S.v.dark)));

      const ex = sio(clamp01(S.v.explode));
      floor.position.z = FLOOR_Z - FLOOR_DROP * ex;
      grid.position.z = FLOOR_Z + 0.2 - FLOOR_DROP * ex;

      // Lichtfarbe: Im automatischen Rundgang wechselt sie in Station 5 alle 2,2 s von selbst (solange niemand wählt)
      if (station === 4 && touring && now - lastPick > 4000 && st > 0.8) {
        const want = Math.floor((st - 0.8) / 2.2) % 4;
        if (want !== ledTarget) pickLed(want, false);
      }
      // Modulwechsel: Kopf hebt ab, oben wird das Modul getauscht, dann senkt er sich wieder
      let lift = 0, swapBeam = 1;
      const su = (now - swapT0) / 1100;
      if (su >= 0 && su < 1) {
        lift = 26 * Math.sin(Math.PI * su);
        swapBeam = clamp01(Math.abs(su - 0.5) * 6 - 2);
        if (su >= 0.5) ledShown = ledTarget;
      } else ledShown = ledTarget;
      C.setHex(LEDS[ledShown].hex);

      // Lichttakt in Station 6 (Messung): in Echtzeit, 17 s – 11 s an, 6 s aus
      let chopBeam = 1, scan = 0;
      if (station === 5) {
        const ph = REDUCED ? 12 : st % 17;
        const on = ph < 11;
        if (on) chopBeam = Math.min(1, ph / 0.25, (11 - ph) / 0.25);
        else { chopBeam = 0; scan = Math.min(1, (ph - 11) / 0.3, (17 - ph) / 0.3); }
        if (takt) {
          if (taktHead) taktHead.style.left = ((ph / 17) * 100).toFixed(2) + "%";
          const sec = Math.ceil((on ? 11 : 17) - ph);
          if (on !== lastOn) {
            takt.classList.toggle("is-off", !on);
            if (taktLabel) taktLabel.textContent = on ? "LED an · Probe wird bestrahlt" : "LED aus · Spektrometer misst";
            if (scopeState) scopeState.textContent = on ? "geblendet" : "misst ✓";
            lastOn = on;
          }
          if (sec !== lastSec) { if (taktLeft) taktLeft.textContent = "noch " + sec + " s"; lastSec = sec; }
        }
      }
      const beam = clamp01(S.v.beam) * swapBeam * (station === 5 ? chopBeam : 1);

      objs.forEach((o) => {
        const off = offsetFor(o.id, o.grp, S, ex);
        o.obj.position.set(o.base.x + off[0], o.base.y + off[1], o.base.z + off[2] + (o.grp === "modul" || o.grp === "kopfkabel" ? lift : 0));
      });
      cables.forEach((c) => (c.obj.visible = c.grp === "kopfkabel" ? S.v.kopf < 4 : ex < 0.04));
      const shown = 1 - ex;

      [beamCore, beamSoft, beamFan, beamIn].forEach((mm) => mm.material.color.copy(C));
      beamCore.material.opacity = 0.9 * beam * shown;
      beamSoft.material.opacity = 0.28 * beam * shown;
      beamFan.material.opacity = 0.2 * beam * shown;
      beamIn.material.opacity = 0.34 * beam * shown;
      glowStar.material.color.copy(C);
      glowStar.position.set(SX, SY + 1, 161 + lift);
      glowStar.material.opacity = 0.9 * beam;
      glowMouth.material.color.copy(C);
      glowMouth.material.opacity = 0.9 * beam * shown;
      ledLight.color.copy(C);
      ledLight.intensity = 1.7 * beam;
      NAMED.K12.material.emissive.copy(C);
      NAMED.K12.material.emissiveIntensity = 0.1 + 1.4 * beam;
      NAMED.D24.material.color.copy(C); // Farbmarke auf dem Modul

      // Ausbleichen in Station 7 (Kontrolle); die Zwillingsprobe bleibt blau
      const want = station === 6 ? 0.74 * sio(clamp01((st - 0.4) / 6)) : 0;
      bleach = want > bleach ? want : bleach + (want - bleach) * ease(3);
      liquidMat.color.copy(DEEP).lerp(PALE, bleach);
      liquidMat.opacity = 0.94 - 0.3 * bleach;
      liquidMat.emissive.copy(MB_GLOW).lerp(C, 0.35 * beam);
      liquidMat.emissiveIntensity = 0.4 * (1 - bleach) + 0.35 * beam;
      glowLiquid.material.color.copy(MB_GLOW).lerp(C, 0.5);
      glowLiquid.material.opacity = (0.22 + 0.55 * beam) * (1 - 0.5 * bleach) * shown * clamp01(S.v.glowL);
      glowTwin.material.opacity = 0.3 * shown * clamp01(S.v.twin);
      liquidLight.intensity = 0.9 * (1 - bleach) + 0.6 * beam;
      // Der Messstrahl des Spektrometers ist immer da; hell nur, solange gemessen wird
      const measBase = station === 5 ? 0.32 : 0;
      measBeam.material.opacity = measBase + (0.9 - measBase) * scan;
      measSoft.material.opacity = measBase * 0.25 + 0.2 * scan;

      for (let i = 0; i < SPARK_N; i++) {
        const fall = (hash(i * 3) * WEG + (REDUCED ? 0 : t) * (40 + hash(i * 7) * 40)) % WEG;
        sparkPos[i * 3] = SX + (hash(i * 11) - 0.5) * 8;
        sparkPos[i * 3 + 1] = SY + (hash(i * 13) - 0.5) * 8;
        sparkPos[i * 3 + 2] = 160 - fall + lift;
        const fade = Math.min(1, fall / 8, (WEG - fall) / 8);
        sparkCol[i * 3] = sparkCol[i * 3 + 1] = sparkCol[i * 3 + 2] = fade;
      }
      sparkGeo.attributes.position.needsUpdate = true;
      sparkGeo.attributes.color.needsUpdate = true;
      sparkMat.color.copy(C).lerp(WHITE, 0.45);
      sparkMat.size = Math.max(1.5, (2.4 * brenn) / (1.866 * H)); // Funken wachsen mit dem Modell
      sparkMat.opacity = 0.95 * beam * shown;

      renderer.render(scene, camera);

      if (ledShown !== lastLedTxt) {
        LABELS.forEach((L) => L.led && (L.txt.textContent = LEDS[ledShown].txt));
        lastLedTxt = ledShown;
      }

      // Beschriftungen: erscheinen nach der Ankunft, verschwinden beim Wechsel
      const R = freeRect();
      const eng = (R.x1 - R.x0) * (R.y1 - R.y0) < 190000 || R.x1 - R.x0 < 420; // wenig Platz: nur die wichtigsten Schilder
      const vis = [];
      LABELS.forEach((L) => {
        const wantA = station === L.st && !(eng && L.desk) ? clamp01((st - 0.15) * 2.5) : 0;
        L.a += (wantA - L.a) * ease(wantA > L.a ? 10 : 14);
        if (L.a < 0.01) {
          if (L.vis) { L.el.style.opacity = "0"; L.line.setAttribute("opacity", "0"); L.dot.setAttribute("opacity", "0"); L.vis = false; }
          if (wantA === 0) { L.P = null; L.sx = null; }
          if (station !== L.st || wantA === 0) return;
        }
        L.vis = true;
        const off = L.id === "meas" ? [0, 0, 0] : offsetFor(L.id, L.grp, S, ex);
        V.set(L.at[0] + off[0], L.at[1] + off[1], L.at[2] + off[2] + (L.grp === "modul" ? lift : 0)).project(camera);
        L.x = ((V.x + 1) / 2) * W;
        L.y = ((1 - V.y) / 2) * H;
        L.lw = L.el.offsetWidth || 120;
        L.lh = L.el.offsetHeight || 40;
        vis.push(L);
      });
      if (station >= 0 && vis.length) verteile(vis.filter((L) => L.st === station), now);
      vis.forEach((L) => {
        if (!L.P) return;
        if (L.sx == null) { L.sx = L.P[0]; L.sy = L.P[1]; }
        L.sx += (L.P[0] - L.sx) * ease(7); L.sy += (L.P[1] - L.sy) * ease(7);
        const e = nah(L.x, L.y, L, [L.sx, L.sy]);
        const a = L.a.toFixed(3);
        L.line.setAttribute("x1", L.x.toFixed(1)); L.line.setAttribute("y1", L.y.toFixed(1));
        L.line.setAttribute("x2", e[0].toFixed(1)); L.line.setAttribute("y2", e[1].toFixed(1));
        L.line.setAttribute("opacity", a);
        L.dot.setAttribute("cx", L.x.toFixed(1)); L.dot.setAttribute("cy", L.y.toFixed(1));
        L.dot.setAttribute("opacity", a);
        L.el.style.transform = "translate(" + L.sx.toFixed(1) + "px," + L.sy.toFixed(1) + "px)";
        L.el.style.opacity = a;
      });
    }

    // ── Schleife: nur solange die Messbox sichtbar ist ──
    let visible = true, raf = 0;
    function loop(now) {
      raf = 0;
      if (!visible || document.hidden) return;
      const swapping = now - swapT0 < 1200;
      const busy = tw || dragging || swapping || Math.abs(yaw) > 0.001 || Math.abs(pitch) > 0.001 || target >= 4 || LABELS.some((L) => L.vis && L.a < 0.99);
      if (dirty || busy || !REDUCED) { frame(now); dirty = false; }
      if (busy || !REDUCED) raf = requestAnimationFrame(loop);
    }
    function kick() { if (!raf && visible) raf = requestAnimationFrame(loop); }
    new IntersectionObserver((es) => { visible = es[0].isIntersecting; kick(); }).observe(section);
    document.addEventListener("visibilitychange", kick);
    if ("ResizeObserver" in window) new ResizeObserver(() => { resize(); kick(); }).observe(section);
    else window.addEventListener("resize", () => { resize(); kick(); });
    window.addEventListener("orientationchange", () => setTimeout(() => { W = 0; resize(); kick(); }, 250));

    ST.forEach((_, i) => messeFokus(i));
    S.b = ST[target].b.slice();
    sammleProben();
    resize();
    frame(performance.now());
    section.classList.add("is-gl");
    // Bedienhinweis: kurz einblenden, verschwindet beim ersten Ziehen von selbst
    if (!REDUCED) {
      setTimeout(() => hint.classList.add("is-show"), 700);
      setTimeout(() => hint.classList.remove("is-show"), 6500);
    }
    kick();
  }
})();
