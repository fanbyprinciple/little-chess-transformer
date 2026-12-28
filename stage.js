// The board. createStage() returns a WebGL board, or a flat one when WebGL is unavailable.
// Both answer to the same calls:
//   setPieces(list, opts)  list: [{ id, type, color, square|null }]  ids are stable through a game
//   setMarks({ squares, last, check, selected, targets, cursor })
//   setArcs([{ from, to, p, best }], seconds)   clearArcs()
//   setSide('w'|'b')  setView('angle'|'top')  sway(on)
import * as T from './vendor/three.js';
const { gsap } = window;

const NAVY = 0x1b2b38, PALE = 0xd9e2e6, SLATE = 0x7f98a8, MARIGOLD = 0xf4b62a, VERMILION = 0xe8542f, BLUE = 0x2b4bc4;
const FILES = 'abcdefgh';
const pos = sq => [FILES.indexOf(sq[0]) - 3.5, 4.5 - Number(sq[1])];
const squareAt = (x, z) => {
  const f = Math.floor(x + 4), r = Math.floor(4 - z);
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? FILES[f] + (r + 1) : null;
};

// ---- the set: turned profiles as [radius, height], plus a carved knight -------------------------
const BASE = [[0, 0], [.35, 0], [.365, .03], [.365, .09], [.33, .13], [.31, .15], [.32, .18], [.29, .22]];
const PROFILE = {
  p: [[0, 0], [.29, 0], [.305, .03], [.305, .08], [.27, .12], [.25, .14], [.255, .17], [.2, .22], [.135, .33], [.105, .47], [.1, .53], [.185, .56], [.19, .585], [.12, .61], [.115, .625], [.158, .67], [.178, .735], [.165, .8], [.12, .86], [.06, .89], [0, .9]],
  r: [...BASE, [.24, .28], [.2, .4], [.185, .62], [.19, .72], [.27, .77], [.275, .8], [.275, 1.0], [.205, 1.0], [.205, .9], [0, .9]],
  b: [...BASE, [.22, .3], [.145, .48], [.115, .72], [.115, .8], [.21, .835], [.215, .86], [.13, .89], [.13, .91], [.175, .97], [.19, 1.05], [.165, 1.16], [.105, 1.26], [.05, 1.31], [.04, 1.32], [.062, 1.355], [.055, 1.4], [0, 1.42]],
  q: [...BASE, [.235, .3], [.16, .5], [.12, .82], [.118, .96], [.22, 1.0], [.225, 1.025], [.135, 1.06], [.135, 1.08], [.165, 1.18], [.235, 1.36], [.24, 1.385], [.2, 1.375], [.13, 1.42], [.06, 1.45], [.05, 1.46], [.075, 1.5], [.065, 1.55], [0, 1.57]],
  k: [...BASE, [.245, .3], [.17, .5], [.13, .86], [.128, 1.03], [.235, 1.07], [.24, 1.1], [.145, 1.13], [.145, 1.15], [.175, 1.24], [.23, 1.42], [.23, 1.45], [.15, 1.5], [.06, 1.53], [0, 1.54]],
};
function geometry(type) {
  const flat = g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
  if (type !== 'n') {
    const body = flat(new T.LatheGeometry(PROFILE[type].map(([r, y]) => new T.Vector2(r, y)), 44));
    const parts = [body];
    if (type === 'k') {
      for (const [w, h, y] of [[.085, .34, 1.68], [.25, .09, 1.71]]) { const g = new T.RoundedBoxGeometry(w, h, .07, 2, .015); g.translate(0, y, 0); parts.push(flat(g)); }
    }
    return T.mergeGeometries(parts);
  }
  const base = flat(new T.LatheGeometry([...BASE, [.25, .25], [0, .26]].map(([r, y]) => new T.Vector2(r, y)), 44));
  const s = new T.Shape();                                   // a horse's head in profile, facing +x
  s.moveTo(-.2, .22); s.lineTo(.2, .22);
  s.bezierCurveTo(.25, .4, .14, .5, .06, .62);               // chest up to the throat
  s.bezierCurveTo(.13, .66, .18, .63, .23, .62);             // jaw
  s.bezierCurveTo(.3, .6, .36, .66, .345, .74);              // muzzle
  s.bezierCurveTo(.3, .84, .23, .92, .15, 1.03);             // nose to brow
  s.lineTo(.115, 1.19); s.lineTo(.03, 1.07);                 // ear
  s.bezierCurveTo(-.2, 1.04, -.31, .74, -.25, .5);           // mane
  s.bezierCurveTo(-.235, .38, -.22, .3, -.2, .22);
  const head = new T.ExtrudeGeometry(s, { depth: .13, bevelEnabled: true, bevelThickness: .055, bevelSize: .035, bevelSegments: 5, curveSegments: 14 });
  head.translate(0, 0, -.065);
  return T.mergeGeometries([base, flat(head)]);
}

function createStage3D(host, { onSquare }) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  host.append(renderer.domElement);
  const canvas = renderer.domElement; canvas.setAttribute('aria-hidden', 'true');

  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new T.RoomEnvironment(), .04).texture; scene.environmentIntensity = .55;
  const sun = new T.DirectionalLight(0xffffff, 2.5); sun.position.set(-6, 11, 3.5); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
  scene.add(sun);

  // board
  const mat = (color, roughness, extra) => new T.MeshStandardMaterial({ color, roughness, ...extra });
  const frame = new T.Mesh(new T.RoundedBoxGeometry(9.1, .46, 9.1, 4, .07), mat(0x14202b, .42));
  frame.position.y = -.25; frame.receiveShadow = frame.castShadow = true; scene.add(frame);
  const tile = new T.BoxGeometry(1, .04, 1), m4 = new T.Matrix4();
  for (const odd of [0, 1]) {
    const mesh = new T.InstancedMesh(tile, mat(odd ? PALE : SLATE, .6), 32); let i = 0;
    for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) if ((f + r) % 2 === odd) mesh.setMatrixAt(i++, m4.makeTranslation(f - 3.5, -.02, 3.5 - r));
    mesh.receiveShadow = true; scene.add(mesh);
  }
  const ground = new T.Mesh(new T.PlaneGeometry(60, 60), new T.ShadowMaterial({ color: 0x5a3600, opacity: .34 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -.48; ground.receiveShadow = true; scene.add(ground);

  // coordinates, printed on the frame so they stay readable from either side
  const coords = new T.Group(); scene.add(coords);
  const glyph = ch => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'); g.fillStyle = '#b9c8d1'; g.font = '700 46px "Familjen Grotesk", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 32, 35);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
  };
  function drawCoords() {
    coords.clear(); const g = new T.PlaneGeometry(.34, .34);
    const put = (ch, x, z) => { const m = new T.Mesh(g, new T.MeshBasicMaterial({ map: glyph(ch), transparent: true })); m.rotation.x = -Math.PI / 2; m.rotation.z = side === 'b' ? Math.PI : 0; m.position.set(x, .004, z); coords.add(m); };
    const k = side === 'b' ? -1 : 1;
    for (let i = 0; i < 8; i++) { put(FILES[i], i - 3.5, 4.27 * k); put(String(i + 1), -4.27 * k, 3.5 - i); }
    invalidate();
  }

  // pieces
  const geo = {}; for (const t of 'pnbrqk') geo[t] = geometry(t);
  const wood = { w: new T.MeshPhysicalMaterial({ color: 0xf3f6f6, roughness: .38, clearcoat: .35, clearcoatRoughness: .4 }), b: new T.MeshPhysicalMaterial({ color: NAVY, roughness: .34, clearcoat: .5, clearcoatRoughness: .35 }) };
  const pieces = new Map();
  function pieceFor({ id, type, color }) {
    let p = pieces.get(id);
    if (!p) {
      const pivot = new T.Group(), mesh = new T.Mesh(geo[type], wood[color]);
      mesh.castShadow = mesh.receiveShadow = true; pivot.add(mesh); scene.add(pivot);
      p = { pivot, mesh, type: null, square: undefined }; pieces.set(id, p);
    }
    if (p.type !== type) { p.mesh.geometry = geo[type]; p.type = type; p.mesh.rotation.y = type === 'n' ? (color === 'w' ? .75 : Math.PI + .75) : 0; }
    return p;
  }

  // marks on squares
  const marks = new T.Group(); scene.add(marks);
  const disc = new T.CircleGeometry(.5, 48), ring = new T.RingGeometry(.4, .47, 48), quad = new T.PlaneGeometry(1, 1);
  const flatMat = (color, opacity = 1) => new T.MeshStandardMaterial({ color, opacity, transparent: opacity < 1, roughness: .8, polygonOffset: true, polygonOffsetFactor: -2 });
  const M = { attn: flatMat(VERMILION), last: flatMat(MARIGOLD, .75), sel: flatMat(MARIGOLD), dot: flatMat(0x14202b), check: flatMat(0xb3123a), cursor: flatMat(BLUE) };
  const discs = new Map();
  let dynamic = [];
  const lay = (g, m, sq, y, s = 1) => { const o = new T.Mesh(g, m); const [x, z] = pos(sq); o.rotation.x = -Math.PI / 2; o.position.set(x, y, z); o.scale.setScalar(s); o.receiveShadow = true; marks.add(o); return o; };

  // candidate moves as arcs
  const arcs = new T.Group(); scene.add(arcs);
  let arcTween = null;

  // camera
  const camera = new T.PerspectiveCamera(30, 1, .1, 200), target = new T.Vector3(0, .1, 0);
  const controls = new T.OrbitControls(camera, canvas);
  Object.assign(controls, { enablePan: false, enableZoom: false, enableDamping: true, dampingFactor: .08, minPolarAngle: .02, maxPolarAngle: 1.28, rotateSpeed: .7 });
  controls.target.copy(target); canvas.style.touchAction = 'pan-y';
  let side = 'w', view = 'angle', dist = 20, swayTween = null, touched = false;
  const cam = { theta: .42, phi: .92 };
  const place = () => { camera.position.setFromSphericalCoords(dist, cam.phi, cam.theta).add(target); camera.lookAt(target); controls.update(); invalidate(); };
  const readCam = () => { const s = new T.Spherical().setFromVector3(camera.position.clone().sub(target)); cam.theta = s.theta; cam.phi = s.phi; };
  const home = () => ({ theta: (view === 'top' ? 0 : fit.narrow ? .16 : .42) + (side === 'b' ? Math.PI : 0), phi: view === 'top' ? .02 : fit.narrow ? .72 : .88 });
  controls.addEventListener('start', () => { touched = true; stopSway(); gsap.killTweensOf(cam); });
  controls.addEventListener('change', () => invalidate());
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function fly(seconds = 1.6) {
    stopSway(); readCam(); const h = home();
    while (h.theta - cam.theta > Math.PI) h.theta -= 2 * Math.PI; while (cam.theta - h.theta > Math.PI + .001) h.theta += 2 * Math.PI;
    const d0 = dist, o0 = { ...shift }, d = fitDistance(h), o1 = offset();
    gsap.killTweensOf(cam);
    gsap.to(cam, { ...h, duration: reduced.matches ? 0 : seconds, ease: 'glide', onUpdate() { const t = this.ratio; dist = d0 + (d - d0) * t; aim(o0.x + (o1.x - o0.x) * t, o0.y + (o1.y - o0.y) * t); place(); } });
  }
  function stopSway() { if (swayTween) { swayTween.kill(); swayTween = null; } }

  // fit: the box on the page the board has to stay inside, as fractions of the canvas
  const fit = { l: 0, r: 1, t: 0, b: 1, narrow: false };
  function fitDistance(h) {
    const probe = camera.clone(), v = new T.Vector3(); let lo = 8, hi = 90;
    probe.clearViewOffset(); probe.updateProjectionMatrix();
    for (let i = 0; i < 24; i++) {
      const d = (lo + hi) / 2; probe.position.setFromSphericalCoords(d, h.phi, h.theta).add(target); probe.lookAt(target); probe.updateMatrixWorld();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const x of [-4.55, 4.55]) for (const z of [-4.55, 4.55]) for (const y of [-.45, 1.1]) { v.set(x, y, z).project(probe); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      ((x1 - x0) / 2 <= fit.r - fit.l && (y1 - y0) / 2 <= fit.b - fit.t) ? hi = d : lo = d;
      if (hi - lo < .02) { fit.cx = (x0 + x1) / 2; fit.cy = (y0 + y1) / 2; fit.low = y0; }
    }
    return hi;
  }
  // slide the picture so the board sits in the middle of that box
  const shift = { x: 0, y: 0 };
  const offset = () => ({ x: (fit.l + fit.r) / 2 - .5 - (fit.cx || 0) / 2, y: fit.narrow ? (fit.t + fit.b) / 2 - .5 + (fit.cy || 0) / 2 : fit.b - .5 + (fit.low || 0) / 2 }); // resting on the lower edge
  function aim(x, y) { shift.x = x; shift.y = y; const w = host.clientWidth, h = host.clientHeight; camera.setViewOffset(w, h, -x * w, -y * h, w, h); }
  function resize(box) {
    if (box) Object.assign(fit, box);
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.clearViewOffset(); camera.updateProjectionMatrix();
    const H = home(); dist = fitDistance(H);
    const o = offset(); aim(o.x, o.y);
    if (!touched && !gsap.isTweening(cam)) Object.assign(cam, H); else readCam();
    place();
  }

  // draw only when something changed
  let dirty = true; function invalidate() { dirty = true; }
  gsap.ticker.add(() => { if (document.hidden) return; controls.update(); if (dirty) { dirty = false; renderer.render(scene, camera); } });

  // picking: a click, not the end of a drag
  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), 0), hit = new T.Vector3(); let down = null;
  const pick = e => {
    const r = canvas.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    const shown = [...pieces.values()].filter(p => p.square), h = ray.intersectObjects(shown.map(p => p.mesh), false)[0];
    if (h) return shown.find(p => p.mesh === h.object).square;
    return ray.ray.intersectPlane(plane, hit) ? squareAt(hit.x, hit.z) : null;
  };
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) onSquare(pick(e)); down = null; });

  addEventListener('resize', () => resize());
  document.fonts?.ready.then(drawCoords);

  return {
    kind: '3d', resize, invalidate,
    setPieces(list, { duration = 0, delay = 0 } = {}) {
      const live = new Set(list.map(p => p.id));
      for (const [id, p] of pieces) if (!live.has(id)) { gsap.killTweensOf([p.pivot.position, p.pivot.scale, p.pivot.rotation]); scene.remove(p.pivot); pieces.delete(id); }
      const tl = gsap.timeline({ onUpdate: invalidate, onComplete: invalidate });
      for (const s of list) {
        const p = pieceFor(s), { pivot } = p, fresh = p.square === undefined, was = p.square;
        if (!fresh && was === s.square) { if (s.square && !gsap.isTweening(pivot.position)) { const [x, z] = pos(s.square); pivot.position.set(x, 0, z); } if (s.square && pivot.rotation.z && !s.fallen) pivot.rotation.z = 0; continue; }
        p.square = s.square; gsap.killTweensOf([pivot.position, pivot.scale, pivot.rotation]);
        if (s.square === null) {                              // captured: knocked over as the attacker lands
          if (fresh || !duration) { pivot.visible = false; pivot.scale.setScalar(.001); continue; }
          tl.to(pivot.rotation, { z: s.color === 'w' ? 1.25 : -1.25, duration: duration * .45, ease: 'power2.in' }, delay + duration * .55)
            .to(pivot.scale, { x: .001, y: .001, z: .001, duration: duration * .4, ease: 'power2.in', onComplete() { pivot.visible = false; } }, delay + duration * .8);
          continue;
        }
        const [x, z] = pos(s.square); pivot.visible = true;
        if (fresh || !was || !duration) { pivot.position.set(x, 0, z); pivot.rotation.z = 0; if (was === null && duration) tl.fromTo(pivot.scale, { x: .001, y: .001, z: .001 }, { x: 1, y: 1, z: 1, duration: duration * .7, ease: 'power3.out' }, delay + duration * .3); else pivot.scale.setScalar(1); continue; }
        pivot.rotation.z = 0; pivot.scale.setScalar(1);
        const far = Math.hypot(x - pivot.position.x, z - pivot.position.z), lift = s.type === 'n' ? 1.3 : .22 + far * .05;
        tl.to(pivot.position, { x, z, duration, ease: 'glide' }, delay)
          .to(pivot.position, { y: lift, duration: duration * .45, ease: 'power2.out' }, delay)
          .to(pivot.position, { y: 0, duration: duration * .5, ease: 'power2.in' }, delay + duration * .5);
      }
      invalidate(); return tl;
    },
    topple(id) { const p = pieces.get(id); if (p) gsap.timeline({ onUpdate: invalidate }).to(p.pivot.rotation, { z: -1.42, duration: .9, ease: 'power2.in' }).to(p.pivot.position, { y: .3, duration: .9, ease: 'power2.in' }, 0).to(p.pivot.rotation, { z: -1.34, duration: .16, yoyo: true, repeat: 1, ease: 'power1.out' }); },
    setMarks({ squares = {}, last = [], check = null, selected = null, targets = [], cursor = null, seconds = .5 }) {
      for (const o of dynamic) marks.remove(o); dynamic = [];
      for (const sq of last) dynamic.push(lay(quad, M.last, sq, .004));
      if (selected) dynamic.push(lay(quad, M.sel, selected, .006));
      if (check) dynamic.push(lay(ring, M.check, check, .016));
      for (const t of targets) dynamic.push(t.occupied ? lay(ring, M.dot, t.square, .014) : lay(disc, M.dot, t.square, .014, .28));
      if (cursor) dynamic.push(lay(ring, M.cursor, cursor, .02, 1.04));
      const all = new Set([...discs.keys(), ...Object.keys(squares)]);
      for (const sq of all) {
        let d = discs.get(sq); const s = squares[sq] || 0;
        if (!d) { d = lay(disc, M.attn, sq, .01, .001); discs.set(sq, d); }
        gsap.to(d.scale, { x: Math.max(s, .001), y: Math.max(s, .001), duration: reduced.matches ? 0 : seconds, ease: 'power3.out', overwrite: true, onUpdate: invalidate, onComplete: invalidate });
      }
      invalidate();
    },
    setArcs(list, seconds = .8) {
      this.clearArcs();
      arcTween = gsap.timeline({ onUpdate: invalidate, onComplete: invalidate });
      const TALL = { p: .95, n: 1.24, b: 1.46, r: 1.05, q: 1.6, k: 1.88 }, on = Object.fromEntries([...pieces.values()].filter(p => p.square).map(p => [p.square, p.type]));
      list.forEach((a, i) => {
        const y0 = TALL[on[a.from]] ?? .5, y1 = on[a.to] ? TALL[on[a.to]] : .08;  // from above the piece to above whatever it would take
        const [x0, z0] = pos(a.from), [x1, z1] = pos(a.to), d = Math.hypot(x1 - x0, z1 - z0);
        const c = new T.QuadraticBezierCurve3(new T.Vector3(x0, y0, z0), new T.Vector3((x0 + x1) / 2, Math.max(y0, y1) + .9 + d * .34, (z0 + z1) / 2), new T.Vector3(x1, y1, z1));
        const g = new T.TubeGeometry(c, 56, .022 + .075 * a.p, 12), n = g.index.count;
        const o = new T.Mesh(g, new T.MeshStandardMaterial({ color: BLUE, roughness: .45, transparent: !a.best, opacity: a.best ? 1 : .5 })); o.castShadow = a.best;
        const tip = new T.Mesh(new T.SphereGeometry(.05 + .1 * a.p, 20, 14), o.material); tip.position.set(x1, y1, z1);
        if (a.best) { const box = new T.Mesh(new T.RingGeometry(.61, .7, 4, 1, Math.PI / 4), new T.MeshBasicMaterial({ color: BLUE, polygonOffset: true, polygonOffsetFactor: -3 })); box.rotation.x = -Math.PI / 2; box.position.set(x1, .018, z1); arcs.add(box); } tip.scale.setScalar(.001);
        g.setDrawRange(0, 0); arcs.add(o, tip); const k = { t: 0 };
        arcTween.to(k, { t: 1, duration: seconds, ease: 'power2.inOut', onUpdate() { g.setDrawRange(0, Math.floor(k.t * n / 3) * 3); } }, i * seconds * .18).to(tip.scale, { x: 1, y: 1, z: 1, duration: .2, ease: 'power3.out' }, i * seconds * .18 + seconds * .92);
      });
      if (reduced.matches || !seconds) arcTween.progress(1);
      invalidate();
    },
    clearArcs() { arcTween?.kill(); for (const o of [...arcs.children]) { arcs.remove(o); o.geometry.dispose(); o.material.dispose(); } invalidate(); },
    setSide(s) { if (s === side) return; side = s; touched = false; drawCoords(); fly(1.8); },
    setView(v) { view = v; touched = false; fly(1.2); },
    intro() { if (reduced.matches) return; const h = home(); cam.theta = h.theta - .75; cam.phi = .35; place(); fly(2.4); },
    sway(on) {
      if (!on) return stopSway();
      if (swayTween || touched || reduced.matches || view === 'top' || gsap.isTweening(cam)) return;
      const t = home().theta; swayTween = gsap.timeline({ repeat: -1 }).to(cam, { theta: t + .22, duration: 14, ease: 'sine.inOut', onUpdate: place }).to(cam, { theta: t - .22, duration: 28, ease: 'sine.inOut', onUpdate: place }).to(cam, { theta: t, duration: 14, ease: 'sine.inOut', onUpdate: place });
    },
    screenOf(sq) { const [x, z] = pos(sq), v = new T.Vector3(x, 0, z); camera.updateMatrixWorld(); v.project(camera); const r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
  };
}

// ---- no WebGL: the same information on a flat board -------------------------------------------
function createStage2D(host, { onSquare }) {
  // the same turned profiles, seen from the side
  const art = t => {
    if (t === 'n') return 'M-.35 0H.35V.1L.2 .22C.25 .4 .14 .5 .06 .62C.13 .66 .18 .63 .23 .62C.3 .6 .36 .66 .345 .74C.3 .84 .23 .92 .15 1.03L.115 1.19L.03 1.07C-.2 1.04 -.31 .74 -.25 .5C-.235 .38 -.22 .3 -.2 .22L-.35 .1Z';
    const p = PROFILE[t].slice(1), pts = [...p, ...p.map(([r, y]) => [-r, y]).reverse()];
    return 'M' + pts.map(q => q.join(' ')).join('L') + 'Z' + (t === 'k' ? 'M-.045 1.5H.045V1.85H-.045ZM-.13 1.66H.13V1.75H-.13Z' : '');
  };
  const SIZE = { p: 1.25, r: 1.4, n: 1.5, b: 1.7, q: 1.82, k: 2.08 };
  const el = document.createElement('div'); el.className = 'flat'; el.setAttribute('aria-hidden', 'true'); host.append(el);
  let side = 'w', pieces = [], marks = {}, best = null;
  const draw = () => {
    const at = Object.fromEntries(pieces.filter(p => p.square).map(p => [p.square, p]));
    const ranks = side === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8], files = side === 'w' ? [...FILES] : [...FILES].reverse();
    el.replaceChildren(...ranks.flatMap(r => files.map(f => {
      const sq = f + r, d = document.createElement('div'), p = at[sq]; d.dataset.sq = sq;
      d.className = `fs ${(FILES.indexOf(f) + r) % 2 ? 'dark' : 'light'}` + (marks.last?.includes(sq) ? ' last' : '') + (marks.selected === sq ? ' sel' : '') + (marks.check === sq ? ' check' : '') + (marks.cursor === sq ? ' cur' : '') + (marks.targets?.some(t => t.square === sq) ? ' target' : '') + (best?.includes(sq) ? ' best' : '');
      const a = marks.squares?.[sq]; if (a) { const i = document.createElement('i'); i.style.scale = a; d.append(i); }
      if (p) { d.insertAdjacentHTML('beforeend', `<svg class="${p.color}" viewBox="${-SIZE[p.type] / 2} ${.12 - SIZE[p.type]} ${SIZE[p.type]} ${SIZE[p.type]}"><path transform="scale(1 -1)" d="${art(p.type)}"/></svg>`); }
      if (f === files[0]) d.insertAdjacentHTML('beforeend', `<b class="rk">${r}</b>`); if (r === ranks[7]) d.insertAdjacentHTML('beforeend', `<b class="fl">${f}</b>`);
      return d;
    })));
  };
  el.addEventListener('click', e => onSquare(e.target.closest('.fs')?.dataset.sq ?? null));
  return { kind: '2d', resize() {}, invalidate() {}, setPieces(l) { pieces = l; draw(); }, topple() {}, setMarks(m) { marks = m; draw(); }, setArcs(l) { const b = l.find(a => a.best); best = b ? [b.from, b.to] : null; draw(); }, clearArcs() { best = null; draw(); }, setSide(s) { side = s; draw(); }, setView() {}, intro() {}, sway() {}, screenOf: () => null };
}

export function createStage(host, handlers) {
  try { if (new URLSearchParams(location.search).has('flat')) throw new Error('flat board requested'); return createStage3D(host, handlers); }
  catch (err) { console.warn('3D board unavailable, using the flat one:', err.message); host.replaceChildren(); return createStage2D(host, handlers); }
}
