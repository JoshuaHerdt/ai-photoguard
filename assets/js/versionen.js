/* AI-Photoguard – „Vergangene Versionen“: jede Messbox lässt sich drehen und auseinanderziehen.
   three.js und das jeweilige Modell werden erst beim Antippen geladen; es läuft immer nur eine Ansicht. */
(function () {
  "use strict";
  // Auseinanderziehen in mm – dieselben Werte wie in _werkzeuge/messbox3d/rendern.py
  const EX = {
    deckel: [0, 0, 110], klappe: [0, 0, 150], kopf: [0, 0, 190], modul: [0, 0, 235], vorne: [0, 130, 0], hinten: [0, -80, 0], links: [-110, 0, 0], rechts: [110, 0, 0],
    sockel: [0, 0, -90], fach: [0, 150, -90], boden: [0, 0, -35], elek: [0, -170, 0], rueck: [0, -240, 0], luft: [0, -110, 0], kabel: [0, -110, 0], klima: [0, 0, 45],
    zwilling: [0, 0, 62], probe: [0, 0, 75], geraet: [0, 0, 10], schiene: [0, 0, 45], optik: [0, 0, 45],
  };
  const UNTEN = { deckel: [0, 0, 210], klappe: [0, 0, 250], kopf: [0, 0, 105] };
  const SONDER = {
    v1: { deckel: [0, 0, 120], kopf: [0, 0, 60], vorne: [0, 120, 0], fach: [0, 210, 0] },
    v2: { deckel: [0, 0, 110], kopf: [-70, 0, 0], geraet: [0, 0, 55] }, v3: UNTEN, v4: UNTEN,
  };
  const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const lade = {};
  const skript = (u) => lade[u] || (lade[u] = new Promise((ja, nein) => {
    const s = document.createElement("script");
    s.src = u; s.onload = ja; s.onerror = () => { delete lade[u]; s.remove(); nein(new Error(u)); };
    document.head.appendChild(s);
  }));
  let R = null, aktiv = null;

  function renderer(THREE) {
    if (R) return R;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.outputEncoding = THREE.sRGBEncoding;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.className = "ver__canvas";
    return (R = { r, himmel: MBModell.himmel(THREE) });
  }

  function material(THREE, t) {
    const n = t.n, c = new THREE.Color(t.c).convertSRGBToLinear(), z = parseInt(t.c.slice(1), 16), rot = z >> 16, bl = z & 255;
    const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.62, metalness: 0, envMap: R.himmel, envMapIntensity: 0.35, side: THREE.DoubleSide }, o));
    if (/^(Küvette|Kuevette|Zwillingskuevette)/.test(n)) return std({ transparent: true, opacity: 0.24, roughness: 0.08, depthWrite: false, envMapIntensity: 1 });
    if (/Methylen|Loesung/.test(n)) return std({ color: 0x0a2bd0, emissive: 0x1238ff, emissiveIntensity: 0.55, roughness: 0.2 });
    if (/^LED$|LED-Emitter/.test(n)) return std({ emissive: 0xff2a18, emissiveIntensity: 1.6 });
    if (/Acrylstab/.test(n)) return std({ transparent: true, opacity: 0.8, emissive: 0xff3a22, emissiveIntensity: 0.7 });
    if ((rot > 180 && rot < 196 && bl > 194) || /Eckpfosten|uehler |ühlkörper/.test(n)) return std({ metalness: 0.72, roughness: 0.42, envMapIntensity: 0.95 });
    if (Math.max(rot, bl) < 145) c.multiplyScalar(0.55); // dunkler Kunststoff
    return std({ envMapIntensity: 0.2 });
  }

  function bauen(THREE, id, buehne) {
    const M = MB_MODELLE[id], ex = Object.assign({}, EX, SONDER[id] || {});
    const scene = new THREE.Scene(), welt = new THREE.Group(), gr = {};
    scene.add(welt);
    const box = new THREE.Box3(), auf = new THREE.Box3(), t3 = new THREE.Box3(), v3 = new THREE.Vector3();
    const gruppe = (g) => gr[g] || (gr[g] = welt.add(new THREE.Group()).children[welt.children.length - 1]);
    M.teile.forEach((t) => {
      const g = MBModell.geometrie(THREE, M, t), m = new THREE.Mesh(g, material(THREE, t));
      m.castShadow = !m.material.transparent; m.receiveShadow = true;
      gruppe(t.g).add(m);
      g.computeBoundingBox();
      box.union(g.boundingBox);
      auf.union(t3.copy(g.boundingBox).translate(v3.fromArray(ex[t.g] || [0, 0, 0])));
    });
    const kabel = [];
    (M.kab || []).forEach((k) => {
      const m = new THREE.Mesh(MBModell.schlauch(THREE, k), new THREE.MeshStandardMaterial({ color: new THREE.Color(k.c).convertSRGBToLinear(), roughness: 0.6, transparent: true }));
      welt.add(m); kabel.push(m);
    });
    const boden = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.35 }));
    boden.receiveShadow = true;
    scene.add(boden);
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1b1d23, 0.6));
    const l1 = new THREE.DirectionalLight(0xfff4e8, 2.1), l2 = new THREE.DirectionalLight(0xd3deff, 0.6);
    l1.position.set(-330, 420, 560); l2.position.set(420, -380, 260);
    l1.castShadow = true; l1.shadow.mapSize.set(2048, 2048); l1.shadow.bias = -0.0006; l1.shadow.normalBias = 0.6;
    Object.assign(l1.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 50, far: 1500 });
    scene.add(l1, l2);
    const cam = new THREE.PerspectiveCamera(26, 1, 10, 6000);
    cam.up.set(0, 0, 1);
    const Z = { w: 0.66, h: 0.42, zw: 0.66, zh: 0.42, a: 0.34, za: 0.34, an: true, sicht: true, frei: !ruhig, neu: true, letzte: 0 };
    const mitte = new THREE.Vector3();

    function groesse() {
      const b = buehne.clientWidth, h = buehne.clientHeight;
      R.r.setSize(b, h, false); cam.aspect = b / h; cam.updateProjectionMatrix(); Z.neu = true;
    }
    function bild(t) {
      if (!Z.an) return;
      requestAnimationFrame(bild);
      if (!Z.sicht) return;
      const dt = Math.min(50, t - Z.letzte || 16); Z.letzte = t;
      if (Z.frei) Z.zw += dt * 0.00012;
      const f = 1 - Math.pow(0.0025, dt / 1000), dw = Z.zw - Z.w, dh = Z.zh - Z.h, da = Z.za - Z.a;
      if (!Z.neu && Math.abs(dw) + Math.abs(dh) + Math.abs(da) < 0.0004) return;
      Z.neu = false;
      const k = ruhig ? 1 : f;
      Z.w += dw * k; Z.h += dh * k; Z.a += da * k;
      for (const g in gr) { const e = ex[g]; if (e) gr[g].position.set(e[0] * Z.a, e[1] * Z.a, e[2] * Z.a); }
      kabel.forEach((m) => { m.material.opacity = Math.max(0, 1 - Z.a * 9); m.visible = Z.a < 0.11; });
      const mi = t3.min.lerpVectors(box.min, auf.min, Z.a), ma = t3.max.lerpVectors(box.max, auf.max, Z.a);
      boden.position.z = mi.z - 0.6;
      mitte.addVectors(mi, ma).multiplyScalar(0.5);
      const rad = v3.subVectors(ma, mi).length() / 2, halb = (cam.fov * Math.PI) / 360;
      const frei = 1 - 66 / buehne.clientHeight; // unten liegt der Regler
      const d = (rad * 0.94) / Math.sin(Math.atan(Math.tan(halb) * Math.min(frei, cam.aspect)));
      cam.position.set(mitte.x + Math.sin(Z.w) * Math.cos(Z.h) * d, mitte.y + Math.cos(Z.w) * Math.cos(Z.h) * d, mitte.z + Math.sin(Z.h) * d);
      cam.lookAt(mitte);
      cam.translateY(-d * Math.tan(halb) * (1 - frei));
      R.r.render(scene, cam);
    }
    const ro = new ResizeObserver(groesse); ro.observe(buehne);
    const io = new IntersectionObserver((e) => { Z.sicht = e[0].isIntersecting; Z.neu = true; }); io.observe(buehne);
    const el = R.r.domElement, start = { };
    const runter = (e) => { Z.frei = false; start.x = e.clientX; start.y = e.clientY; start.id = e.pointerId; el.setPointerCapture(e.pointerId); };
    const zieh = (e) => {
      if (start.id !== e.pointerId) return;
      Z.zw -= (e.clientX - start.x) * 0.009; Z.zh = Math.max(-0.15, Math.min(1.45, Z.zh + (e.clientY - start.y) * 0.007));
      start.x = e.clientX; start.y = e.clientY;
    };
    const hoch = () => { start.id = null; };
    el.addEventListener("pointerdown", runter); el.addEventListener("pointermove", zieh);
    el.addEventListener("pointerup", hoch); el.addEventListener("pointercancel", hoch);
    groesse();
    requestAnimationFrame(bild);
    return {
      Z,
      ende() {
        Z.an = false; ro.disconnect(); io.disconnect();
        el.removeEventListener("pointerdown", runter); el.removeEventListener("pointermove", zieh); el.removeEventListener("pointerup", hoch); el.removeEventListener("pointercancel", hoch);
        scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      },
    };
  }

  function schliessen() {
    if (!aktiv) return;
    aktiv.szene.ende();
    aktiv.b.classList.remove("ist-3d");
    R.r.domElement.remove();
    aktiv.b.querySelector(".ver__regler").remove();
    aktiv = null;
  }

  async function oeffnen(b) {
    const id = b.dataset.modell, knopf = b.querySelector(".ver__start"), text = knopf.innerHTML;
    knopf.disabled = true; knopf.textContent = "Lädt …";
    try {
      await skript("assets/vendor/three.min.js");
      if (!(window.MB_MODELLE && MB_MODELLE[id])) await skript(id === "heute" ? "assets/data/messbox-heute.js" : "assets/data/versionen/" + id + ".js");
      schliessen();
      renderer(THREE);
      b.appendChild(R.r.domElement);
      const szene = bauen(THREE, id, b);
      const u = document.createElement("div");
      u.className = "ver__regler";
      u.innerHTML = '<label><span>Zu</span><input type="range" min="0" max="100" value="34" aria-label="Messbox auseinanderziehen"><span>Zerlegt</span></label><button type="button" aria-label="3D-Ansicht schließen">×</button>';
      u.querySelector("input").addEventListener("input", (e) => { szene.Z.za = e.target.value / 100; });
      u.querySelector("button").addEventListener("click", () => { schliessen(); knopf.focus({ preventScroll: true }); });
      b.appendChild(u);
      b.classList.add("ist-3d");
      aktiv = { b, szene };
      knopf.innerHTML = text;
    } catch (e) {
      knopf.textContent = "3D geht hier leider nicht";
      return;
    }
    knopf.disabled = false;
  }
  document.querySelectorAll(".ver__buehne").forEach((b) => b.querySelector(".ver__start").addEventListener("click", () => oeffnen(b)));
})();
