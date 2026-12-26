/* AI-Photoguard – liest die gepackten Messbox-Modelle (assets/data/…, erzeugt von _werkzeuge/messbox3d/packen.py)
   und baut daraus three.js-Netze. Benutzt von messbox.js (aktuelle Box) und versionen.js (alte Versionen). */
(function () {
  "use strict";
  const KANTE = Math.cos((34 * Math.PI) / 180); // flachere Knicke werden weich gezeichnet, steilere bleiben Kanten

  function entpacken(M) {
    if (M.pos) return M;
    const raw = atob(M.b);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    M.pos = new Int16Array(bytes.buffer, 0, M.nv * 3);
    M.idx = new Uint16Array(bytes.buffer, M.nv * 6, M.ni);
    M.b = null;
    return M;
  }

  function geometrie(THREE, M, t) {
    entpacken(M);
    const P = M.pos, I = M.idx, q = M.q, nf = t.ino / 3;
    const fn = new Float32Array(nf * 3), fl = new Float32Array(nf);
    const v = (f, k, c) => P[(t.vo + I[t.io + f * 3 + k]) * 3 + c] * q;
    const zahl = new Uint32Array(t.vn + 1);
    for (let f = 0; f < nf; f++) {
      const ax = v(f, 0, 0), ay = v(f, 0, 1), az = v(f, 0, 2);
      const ux = v(f, 1, 0) - ax, uy = v(f, 1, 1) - ay, uz = v(f, 1, 2) - az;
      const wx = v(f, 2, 0) - ax, wy = v(f, 2, 1) - ay, wz = v(f, 2, 2) - az;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1;
      fn[f * 3] = nx / l; fn[f * 3 + 1] = ny / l; fn[f * 3 + 2] = nz / l; fl[f] = l;
      for (let k = 0; k < 3; k++) zahl[I[t.io + f * 3 + k] + 1]++;
    }
    for (let i = 0; i < t.vn; i++) zahl[i + 1] += zahl[i];
    const an = new Uint32Array(nf * 3), z = zahl.slice();
    for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) an[z[I[t.io + f * 3 + k]]++] = f;
    const pos = new Float32Array(nf * 9), nor = new Float32Array(nf * 9);
    let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) {
      const i = I[t.io + f * 3 + k], o = f * 9 + k * 3;
      let x = 0, y = 0, w = 0;
      for (let j = zahl[i]; j < zahl[i + 1]; j++) {
        const g = an[j];
        if (fn[f * 3] * fn[g * 3] + fn[f * 3 + 1] * fn[g * 3 + 1] + fn[f * 3 + 2] * fn[g * 3 + 2] > KANTE) { x += fn[g * 3] * fl[g]; y += fn[g * 3 + 1] * fl[g]; w += fn[g * 3 + 2] * fl[g]; }
      }
      const l = Math.hypot(x, y, w) || 1;
      nor[o] = x / l; nor[o + 1] = y / l; nor[o + 2] = w / l;
      for (let c = 0; c < 3; c++) { const p = P[(t.vo + i) * 3 + c] * q; pos[o + c] = p; if (p < mn[c]) mn[c] = p; if (p > mx[c]) mx[c] = p; }
    }
    // Berührende Teile teilen Ebenen: Flächen 0,06 mm nach innen – kein Flimmern (nicht bei hauchdünnen Teilen).
    if (Math.min(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) > 0.9) for (let i = 0; i < pos.length; i++) pos[i] -= nor[i] * 0.06;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    return g;
  }

  // Himmel für Metall und Glas
  function himmel(THREE) {
    const faces = [];
    for (let f = 0; f < 6; f++) {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      const lg = g.createLinearGradient(0, 0, 0, 64);
      lg.addColorStop(0, "#e9edf4");
      lg.addColorStop(0.5, "#8d939e");
      lg.addColorStop(1, "#16181d");
      g.fillStyle = f === 4 ? "#f2f5fa" : f === 5 ? "#0c0d10" : lg;
      g.fillRect(0, 0, 64, 64);
      faces.push(c);
    }
    const t = new THREE.CubeTexture(faces);
    t.needsUpdate = true;
    return t;
  }

  function schlauch(THREE, k) {
    const curve = new THREE.CatmullRomCurve3(k.p.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    return new THREE.TubeGeometry(curve, Math.max(24, k.p.length * 10), Math.max(0.6, k.r), 10, false);
  }

  window.MBModell = { entpacken, geometrie, himmel, schlauch };
})();
