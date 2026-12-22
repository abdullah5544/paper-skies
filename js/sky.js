/* ============================================================
   Paper Skies — the sky engine
   Photoreal Earth lit by the REAL sun position right now,
   NASA day/night/cloud maps, bloom, orbiting paper planes
   with contrails, screen-space picking.
   ============================================================ */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { paperGeometry, orbitPaperMaterial, Sheet, PAPER_LEN } from './paper.js';

const D2R = Math.PI / 180;
export const EARTH_R = 2;
const MAX_PLANES = 260;
const TRAIL_STEPS = 16;
const TRAIL_DT = 0.05;
const RIDE_R = 2.5;

/* ---------- astronomy: where the sun is overhead right now ---------- */
export function subsolarPoint(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const N = (date.getTime() - start) / 86400000;
  const B = 2 * Math.PI * (N - 81) / 365;
  const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B); // minutes
  const decl = -23.44 * Math.cos(2 * Math.PI * (N + 10) / 365);
  const utcH = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let lon = -15 * (utcH - 12 + eot / 60);
  lon = ((lon + 540) % 360) - 180;
  return { lat: decl, lon };
}

/* lat/lon (deg) → direction in the Earth frame used by SphereGeometry UVs */
export function llToVec(lat, lon, r = 1) {
  const la = lat * D2R, lo = lon * D2R;
  return new THREE.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)).multiplyScalar(r);
}

const MOOD_COLORS = {
  '':   new THREE.Color(1.00, 0.98, 0.94),
  '😔': new THREE.Color(0.62, 0.74, 1.00),
  '❤️': new THREE.Color(1.00, 0.55, 0.66),
  '😤': new THREE.Color(1.00, 0.62, 0.38),
  '🎉': new THREE.Color(1.00, 0.86, 0.40),
  '🤫': new THREE.Color(0.78, 0.62, 1.00),
};
const GOLD = new THREE.Color(1.0, 0.82, 0.40);
export function moodColor(m) { return MOOD_COLORS[m] || MOOD_COLORS['']; }

/* ============================================================ */
export class Sky {
  constructor(canvas, { reduced = false, quality = 'high', onReady } = {}) {
    this.canvas = canvas;
    this.reduced = reduced;
    this.quality = quality;
    this.onReady = onReady;
    this.planes = [];
    this.t = 0;
    this.highlightId = null;
    this.hoverIndex = -1;

    this.cam = { r: 34, tr: 8.6, theta: 0, ttheta: 0, phi: 1.2, tphi: 1.2, vel: 0 };
    this.autoSpin = true;

    this._initRenderer();
    this._initScene();
    this._initEarth();
    this._initAurora();
    this._initPlanes();
    this._initShooters();
    this.updateSun(true);
    this._loop = this._loop.bind(this);
    this._last = performance.now();
    requestAnimationFrame(this._loop);
  }

  /* ---------------- renderer + post ---------------- */
  _initRenderer() {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: this.quality === 'high' ? 'high-performance' : 'default' });
    this.dpr = Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 2 : 1.5);
    r.setPixelRatio(this.dpr);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 2000);

    // Post-processing (bloom) only on desktop. On phones, Safari blanks the canvas
    // intermittently with off-screen render targets, so phones render directly.
    this.post = this.quality === 'high';
    if (this.post) {
      this.composer = new EffectComposer(r);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 1.0);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }

    this.resize = this.resize.bind(this);
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(this.resize, 120); });
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    // Safari fires resize while its toolbars animate; re-allocating buffers each time blanks the canvas
    if (this._size && this._size.w === w && this._size.h === h && this._size.dpr === this.dpr) return;
    this._size = { w, h, dpr: this.dpr };
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    if (this.post) { this.composer.setPixelRatio(this.dpr); this.composer.setSize(w, h); }
    const bs = this.quality === 'high' ? 0.5 : 0.35;
    if (this.post) this.bloom.resolution.set(w * bs, h * bs);
    this.camera.aspect = w / h;
    // keep the globe comfortably framed on tall phones
    this.camera.fov = w / h < 0.7 ? 58 : 48;
    this.camera.updateProjectionMatrix();
    if (this.earth) this.draw();   // never leave a cleared canvas on screen
  }

  /* ---------------- sky backdrop, sun, moon ---------------- */
  _initScene() {
    const loader = this.loader = new THREE.TextureLoader();
    const tex = (path, srgb = true) => {
      const t = loader.load(path);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      return t;
    };
    this.tex = tex;

    // real Milky Way backdrop
    const skyTex = tex(this.quality === 'high' ? 'assets/tex/sky-4k.webp' : 'assets/tex/sky-2k.webp');
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 48, 24),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, color: new THREE.Color(0.55, 0.58, 0.68), depthWrite: false })
    );
    sky.rotation.set(0.35, 0, 0.6);
    this.scene.add(sky);

    // a sparse layer of twinkling bright stars
    const n = 420, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(500 + Math.random() * 300);
      pos.set([v.x, v.y, v.z], i * 3);
      const w = 0.8 + Math.random() * 0.9, warm = Math.random() < 0.2;
      col.set([w, w * (warm ? 0.88 : 0.96), w * (warm ? 0.72 : 1.05)], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starMat = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false });
    this.scene.add(new THREE.Points(sg, this.starMat));

    // the sun
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,250,235,1)');
    g.addColorStop(0.12, 'rgba(255,240,200,1)');
    g.addColorStop(0.3, 'rgba(255,210,140,.35)');
    g.addColorStop(1, 'rgba(255,190,110,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    const sunTex = new THREE.CanvasTexture(c); sunTex.colorSpace = THREE.SRGBColorSpace;
    this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, color: new THREE.Color(3, 2.8, 2.5), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.sunSprite.scale.setScalar(70);
    this.scene.add(this.sunSprite);

    this.sunLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
    this.scene.add(this.sunLight);
    this.scene.add(new THREE.AmbientLight(0x3a4a70, 0.35));

    // moon
    const mc = document.createElement('canvas'); mc.width = 512; mc.height = 256;
    const mx = mc.getContext('2d');
    mx.fillStyle = '#a9a69e'; mx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 260; i++) {
      const r = 2 + Math.random() * 16, cx = Math.random() * 512, cy = Math.random() * 256;
      const gg = mx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gg.addColorStop(0, `rgba(70,68,64,${0.25 + Math.random() * 0.35})`); gg.addColorStop(1, 'rgba(70,68,64,0)');
      mx.fillStyle = gg; mx.beginPath(); mx.arc(cx, cy, r, 0, 7); mx.fill();
    }
    const mt = new THREE.CanvasTexture(mc); mt.colorSpace = THREE.SRGBColorSpace;
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 48, 32), new THREE.MeshStandardMaterial({ map: mt, roughness: 1, metalness: 0 }));
    this.scene.add(this.moon);
  }

  /* ---------------- the Earth ---------------- */
  _initEarth() {
    const hi = this.quality === 'high';
    const { tex } = this;
    let pending = 5;
    const done = () => { if (--pending === 0 && this.onReady) this.onReady(); };
    const load = (path, srgb) => {
      const t = this.loader.load(path, done, undefined, done);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      return t;
    };
    const day = load('assets/tex/day-2k.webp', true);
    const night = load('assets/tex/lights-2k.webp', false);
    const clouds = load('assets/tex/clouds-2k.webp', false);
    const bump = load('assets/tex/bump-2k.webp', false);
    const water = load('assets/tex/water.webp', false);

    this.sunDir = new THREE.Vector3(1, 0, 0);

    this.earthUniforms = {
      dayMap: { value: day }, nightMap: { value: night }, cloudMap: { value: clouds },
      bumpMap: { value: bump }, waterMap: { value: water },
      sunDir: { value: this.sunDir }, cloudRot: { value: 0 },
      texel: { value: new THREE.Vector2(1 / 2048, 1 / 1024) },
      lightBoost: { value: this.post ? 1.0 : 1.3 },
    };
    const earthMat = new THREE.ShaderMaterial({
      uniforms: this.earthUniforms,
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vN; varying vec3 vWp;
        void main(){
          vUv = uv;
          vN = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWp = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D dayMap, nightMap, cloudMap, bumpMap, waterMap;
        uniform vec3 sunDir; uniform float cloudRot; uniform vec2 texel; uniform float lightBoost;
        varying vec2 vUv; varying vec3 vN; varying vec3 vWp;
        void main(){
          vec3 n = normalize(vN);
          vec3 s = normalize(sunDir);
          vec3 V = normalize(cameraPosition - vWp);

          // terrain relief from elevation
          vec3 T = normalize(cross(vec3(0.0,1.0,0.0), n) + vec3(1e-5,0.0,0.0));
          vec3 Bt = cross(n, T);
          float h0 = texture2D(bumpMap, vUv).r;
          float hx = texture2D(bumpMap, vUv + vec2(texel.x, 0.0)).r;
          float hy = texture2D(bumpMap, vUv + vec2(0.0, texel.y)).r;
          vec3 nb = normalize(n - 2.2 * ((hx - h0) * T + (hy - h0) * Bt));

          float ndl  = dot(n, s);
          float ndlb = dot(nb, s);
          vec3 day   = texture2D(dayMap, vUv).rgb;
          vec3 night = texture2D(nightMap, vUv).rgb;
          float water = texture2D(waterMap, vUv).r;
          float cloud = texture2D(cloudMap, vec2(fract(vUv.x - cloudRot / 6.2831853), vUv.y)).r;

          float dayMix = smoothstep(-0.12, 0.22, ndl);
          float diffuse = pow(clamp(ndlb, 0.0, 1.0), 0.8);

          // daylight with soft cloud shadows
          vec3 col = day * (diffuse * 1.35 + 0.015) * (1.0 - 0.42 * cloud * dayMix);

          // warm band along the terminator (sunrise / sunset)
          float twi = smoothstep(-0.22, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.3, ndl));
          col += day * vec3(1.0, 0.42, 0.18) * twi * 0.22;

          // city lights on the night side, faint moonlit land underneath
          float nightMix = 1.0 - smoothstep(-0.2, 0.06, ndl);
          float L = smoothstep(0.12, 0.75, night.r);
          vec3 lights = vec3(1.0, 0.72, 0.4) * (L * 0.75 + L * L * 0.35) * lightBoost;
          col += lights * nightMix * (1.0 - 0.55 * cloud);
          // moonlight: continents, oceans and clouds stay readable on the night side
          col += day * vec3(0.45, 0.58, 1.0) * 0.15 * nightMix;
          float halo = texture2D(nightMap, vUv, 3.5).r;
          col += vec3(1.0, 0.66, 0.32) * halo * 0.9 * (lightBoost - 0.6) * nightMix * (1.0 - 0.5 * cloud);
          col += vec3(0.55, 0.65, 0.9) * cloud * 0.05 * nightMix;

          // sun glint on the oceans
          vec3 H = normalize(s + V);
          float spec = pow(max(dot(n, H), 0.0), 160.0) * water * dayMix * (1.0 - cloud);
          col += vec3(1.0, 0.9, 0.75) * spec * 0.20;
          float sheen = pow(max(dot(n, H), 0.0), 8.0) * water * dayMix * 0.05;
          col += vec3(0.55, 0.7, 1.0) * sheen;

          // thin atmosphere over the disc, brighter toward the limb
          float fres = pow(1.0 - max(dot(n, V), 0.0), 2.6);
          float atmoLit = smoothstep(-0.3, 0.55, ndl);
          vec3 atmo = mix(vec3(0.9, 0.45, 0.2), vec3(0.3, 0.55, 1.0), smoothstep(-0.05, 0.35, ndl));
          col = mix(col, atmo * atmoLit * 1.1, fres * 0.6);

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 128, 128), earthMat);
    this.scene.add(this.earth);

    // cloud layer
    this.cloudUniforms = { cloudMap: { value: clouds }, sunDir: { value: this.sunDir } };
    this.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.012, 96, 96),
      new THREE.ShaderMaterial({
        uniforms: this.cloudUniforms,
        transparent: true, depthWrite: false,
        vertexShader: /* glsl */`
          varying vec2 vUv; varying vec3 vN;
          void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */`
          uniform sampler2D cloudMap; uniform vec3 sunDir;
          varying vec2 vUv; varying vec3 vN;
          void main(){
            float a = texture2D(cloudMap, vUv).r;
            float d = dot(normalize(vN), normalize(sunDir));
            float lit = clamp(d * 1.15 + 0.08, 0.0, 1.0);
            float twi = smoothstep(-0.2, 0.0, d) * (1.0 - smoothstep(0.0, 0.25, d));
            vec3 c = vec3(0.93) * (0.03 + lit * 0.95) + vec3(1.0, 0.45, 0.2) * twi * 0.35;
            gl_FragColor = vec4(c, a * 0.92);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          }`,
      })
    );
    this.scene.add(this.clouds);

    // atmospheric glow beyond the limb
    this.atmoUniforms = { sunDir: { value: this.sunDir } };
    this.atmo = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.12, 96, 96),
      new THREE.ShaderMaterial({
        uniforms: this.atmoUniforms,
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */`
          varying vec3 vNv; varying vec3 vNw;
          void main(){ vNv = normalize(normalMatrix * normal); vNw = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */`
          uniform vec3 sunDir; varying vec3 vNv; varying vec3 vNw;
          void main(){
            float i = pow(clamp(0.64 - dot(vNv, vec3(0.0,0.0,1.0)), 0.0, 2.0), 4.2);
            float d = dot(normalize(vNw), normalize(sunDir));
            float lit = 0.12 + 0.88 * smoothstep(-0.35, 0.45, d);
            float sunset = exp(-pow(d / 0.22, 2.0));
            vec3 c = mix(vec3(0.28, 0.52, 1.0), vec3(1.0, 0.5, 0.25), sunset * 0.6);
            gl_FragColor = vec4(c * i * lit * 1.15, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          }`,
      })
    );
    this.scene.add(this.atmo);

    // upgrade to 4K maps once the first frame is up (desktop / strong devices)
    if (hi) {
      setTimeout(() => {
        const up = (path, key, srgb, uniforms) => {
          this.loader.load(path, t => {
            if (srgb) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
            uniforms.forEach(u => { u[key].value = t; });
          });
        };
        up('assets/tex/day-4k.webp', 'dayMap', true, [this.earthUniforms]);
        up('assets/tex/lights-4k.webp', 'nightMap', false, [this.earthUniforms]);
        up('assets/tex/clouds-4k.webp', 'cloudMap', false, [this.earthUniforms, this.cloudUniforms]);
      }, 2500);
    }
  }

  /* real sun position — call every minute */
  /** park the camera on the terminator, on the side nearest homeLon */
  frameTerminator(homeLon) {
    this.homeLon = homeLon;
    const sunLon = this.subsolar.lon;
    const diff = ((homeLon - sunLon + 540) % 360) - 180;
    this.anchorSide = diff >= 0 ? 1 : -1;
    this.anchorLon = sunLon + this.anchorSide * 62;
  }

  updateSun() {
    const ss = subsolarPoint(new Date());
    this.subsolar = ss;
    this.sunDir.copy(llToVec(ss.lat, ss.lon)).normalize();
    this.sunSprite.position.copy(this.sunDir).multiplyScalar(700);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(50);
    if (this.anchorSide) this.anchorLon = ss.lon + this.anchorSide * 62;
  }

  /** point the camera at a place on Earth (deg) */
  lookAtLatLon(lat, lon, instant = false) {
    this.cam.ttheta = this._nearestAngle(-lon * D2R, this.cam.theta);
    this.cam.tphi = Math.min(2.55, Math.max(0.55, (90 - lat) * D2R));
    if (instant) { this.cam.theta = this.cam.ttheta; this.cam.phi = this.cam.tphi; }
  }
  _nearestAngle(target, current) {
    let d = target - current;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return current + d;
  }

  /* ---------------- paper planes ---------------- */
  _initPlanes() {
    const g = paperGeometry();
    const mat = orbitPaperMaterial(this.sunDir, EARTH_R);
    this.planeMesh = new THREE.InstancedMesh(g, mat, MAX_PLANES);
    this.planeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.planeMesh.count = 0;
    this.planeMesh.frustumCulled = false;
    this.planeMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.scene.add(this.planeMesh);

    // contrails — one merged line set for every plane
    const segs = MAX_PLANES * (TRAIL_STEPS - 1);
    this.trailPos = new Float32Array(segs * 2 * 3);
    this.trailCol = new Float32Array(segs * 2 * 3);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.trails = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.trails.frustumCulled = false;
    this.scene.add(this.trails);

    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
    this._tmp = new THREE.Vector3(); this._tmp2 = new THREE.Vector3();
    this._c = new THREE.Color();
    this._zero = new THREE.Vector3(); this._neg = new THREE.Vector3();
    this._axisZ = new THREE.Vector3(0, 0, 1); this._axisX = new THREE.Vector3(1, 0, 0); this._rq = new THREE.Quaternion();
    this._v1 = new THREE.Vector3(); this._v2 = new THREE.Vector3(); this._v3 = new THREE.Vector3();
    this._mm = new THREE.Matrix4(); this._poseA = this._newPose(); this._poseB = this._newPose();
    this.sheets = [new Sheet(this.scene), new Sheet(this.scene)];
    this.acts = [];            // running paper animations, at most one per sheet
    this.ride = null;
  }

  _orbitBasis() {
    const inc = (Math.random() * 76 - 38) * D2R;
    const node = Math.random() * Math.PI * 2;
    const u = new THREE.Vector3(Math.cos(node), 0, Math.sin(node));
    const v = new THREE.Vector3(-Math.sin(node) * Math.cos(inc), Math.sin(inc), Math.cos(node) * Math.cos(inc));
    return { u, v };
  }

  /** add a note's plane. opts: {mine, unread, phase, arrive} */
  addPlane(msg, opts = {}) {
    if (this.planes.length >= MAX_PLANES) {
      // retire the oldest non-mine plane
      const i = this.planes.findIndex(p => !p.mine);
      if (i < 0) return null;
      this.planes.splice(i, 1);
    }
    const { u, v } = this._orbitBasis();
    const p = {
      msg, u, v,
      R: EARTH_R + 0.85 + Math.random() * 1.9,
      speed: (0.1 + Math.random() * 0.11) * (Math.random() < 0.5 ? 1 : -1),
      phase: opts.phase ?? Math.random() * Math.PI * 2,
      wob: Math.random() * 10,
      size: 0.125 + Math.random() * 0.035,
      mine: !!opts.mine,
      unread: opts.unread !== false,
      arrive: opts.arrive ? { t0: this.t, dur: 4.2 } : null,
      pos: new THREE.Vector3(),
      visible: true,
    };
    this.planes.push(p);
    return p;
  }

  removePlane(id) {
    const i = this.planes.findIndex(p => p.msg.id === id);
    if (i > -1) this.planes.splice(i, 1);
  }
  setRead(id) { const p = this.planes.find(p => p.msg.id === id); if (p) p.unread = false; }
  findPlane(id) { return this.planes.find(p => p.msg.id === id); }

  orbitPos(p, t, out) {
    const a = p.phase + t * p.speed;
    return out.copy(p.u).multiplyScalar(Math.cos(a) * p.R).addScaledVector(p.v, Math.sin(a) * p.R);
  }

  /* ---------------- paper in your hands ----------------
     A page on screen and a plane in orbit are the same sheet: these acts carry
     it from one to the other, folding or unfolding on the way. */
  _freeSheet() {
    const busy = new Set(this.acts.map(a => a.sheet));
    const free = this.sheets.find(s => !busy.has(s));
    if (free) return free;
    const a = this.acts.shift(); this._endAct(a); return a.sheet;
  }
  _endAct(a) {
    if (a.ended) return;
    a.ended = true;
    a.sheet.mesh.visible = false;
    a.p.held = false;
    if (a.kind !== 'open') a.done && a.done();
  }
  /** stop anything the given plane is doing */
  dropActs(p) {
    this.acts = this.acts.filter(a => { if (p && a.p !== p) return true; this._endAct(a); return false; });
  }

  /** pose that puts the flat page exactly over a screen rectangle */
  _screenPose(rect, out, lean = 0, push = 0) {
    const cam = this.camera, D = 0.7, H = window.innerHeight, W = window.innerWidth;
    const wpp = 2 * D * Math.tan(cam.fov * D2R / 2) / H;
    out.s = rect.h * wpp / PAPER_LEN * (1 - push);
    out.p.set((rect.x + rect.w / 2 - W / 2) * wpp, (H / 2 - rect.y - rect.h / 2) * wpp, -D).applyQuaternion(cam.quaternion).add(cam.position);
    // paper frame (nose +Z, page +Y) → camera frame (up +Y, toward viewer +Z)
    out.q.set(0, Math.SQRT1_2, Math.SQRT1_2, 0);
    out.q.premultiply(this._rq.setFromAxisAngle(this._v1.set(1, 0, 0), lean)).premultiply(cam.quaternion);
    return out;
  }
  _planePose(p, t, out) {
    this.orbitPos(p, t, out.p);
    this.orbitPos(p, t + 0.06, this._v2);
    this._v2.sub(out.p).normalize();
    this._v1.copy(out.p).normalize();
    this._mm.lookAt(this._zero, this._v3.copy(this._v2).negate(), this._v1);
    out.q.setFromRotationMatrix(this._mm);
    out.s = p.size * (p.mine ? 1.25 : 1);
    return out;
  }
  _bez(a, u, out) {
    const w = 1 - u;
    return out.copy(a.p0).multiplyScalar(w * w * w).addScaledVector(a.p1, 3 * w * w * u).addScaledVector(a.p2, 3 * w * u * u).addScaledVector(a.p3, u * u * u);
  }

  /** choose an orbit whose arrival point is in plain view, upper part of the screen */
  aimOrbit(p, inSec) {
    let best = null, bs = 1e9;
    for (let i = 0; i < 220; i++) {
      const c = { ...this._orbitBasis(), R: EARTH_R + 1.0 + Math.random() * 0.8, speed: p.speed, phase: Math.random() * 6.283 };
      // in front of the globe while it settles in and for a good while after
      let seen = true;
      for (const d of [-1.2, 0, 2.5, 5]) { this.orbitPos(c, this.t + inSec + d, this._v1); if (this._occluded(this.camera.position, this._v1) || this._v1.dot(this.camera.position) < 0) seen = false; }
      if (!seen) continue;
      this.orbitPos(c, this.t + inSec, this._v1);
      this._v1.project(this.camera);
      const sc = Math.hypot(this._v1.x - 0.25, this._v1.y - 0.35);
      if (sc < bs) { bs = sc; best = c; }
    }
    if (best) Object.assign(p, best);
  }

  /** the page on screen folds itself and flies into orbit */
  launch(p, page, onGone) {
    const FOLD = 1.9, FLY = 3.4;
    this.cam.tr = 8.6; this.autoSpin = false;
    this.aimOrbit(p, FOLD + FLY);
    if (this.reduced || !page) { this.autoSpin = true; return; }
    const sheet = this._freeSheet();
    sheet.setPage(page.canvas, page.rect.w / page.rect.h * PAPER_LEN / 2);
    p.held = true;
    this.acts.push({ kind: 'launch', p, sheet, rect: page.rect, t0: this.t, fold: FOLD, fly: FLY, done: () => { this.autoSpin = true; onGone && onGone(); } });
  }
  /** a plane comes to you and unfolds over the given rectangle; ready() when it is flat */
  openPaper(p, page, ready) {
    if (this.reduced) { ready(); return; }
    const sheet = this._freeSheet();
    sheet.setPage(page.canvas, page.rect.w / page.rect.h * PAPER_LEN / 2);
    p.held = true;
    this.acts.push({ kind: 'open', p, sheet, rect: page.rect, t0: this.t, dur: 1.15, from: this._planePose(p, this.t, this._newPose()), ready });
  }
  /** fold the open page back up and return it to its orbit */
  closePaper(p) {
    const a = this.acts.find(a => a.p === p && a.kind === 'open');
    if (!a) return;
    const g = Math.min(1, (this.t - a.t0) / a.dur);     // it may be sent back before it has fully opened
    a.kind = 'close'; a.dur = 1.25; a.t0 = this.t - (1 - g) * a.dur; a.ready = null; a.sheet.mesh.visible = true;
  }
  _newPose() { return { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 }; }

  _runActs(t) {
    const E = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    const A = this._poseA, B = this._poseB;
    for (let i = this.acts.length - 1; i >= 0; i--) {
      const a = this.acts[i], m = a.sheet.mesh, el = t - a.t0;
      let over = false;
      if (a.kind === 'launch') {
        if (el < a.fold) {
          const k = el / a.fold;
          this._screenPose(a.rect, A, -0.62 * E(k * 1.6), 0.30 * E(k * 1.4));
          // settle toward the middle of the screen while folding
          a.sheet.fold(k); a.sheet.u.tintMix.value = 0;
          a.p.pos.copy(A.p);
        } else {
          if (!a.p0) {
            this._screenPose(a.rect, A, -0.62, 0.30);
            a.p0 = A.p.clone(); a.q0 = A.q.clone(); a.s0 = A.s;
            a.p3 = new THREE.Vector3(); a.p2 = new THREE.Vector3(); a.p1 = new THREE.Vector3();
            const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(A.q);
            const fwd = this.camera.getWorldDirection(new THREE.Vector3());
            a.dir = nose.multiplyScalar(0.55).addScaledVector(fwd, 1.0);
            a.sheet.fold(1); a.launched = true;
          }
          const k = Math.min(1, (el - a.fold) / a.fly), u = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
          this._planePose(a.p, t, B);
          this.orbitPos(a.p, t + 0.06, this._v2); this._v2.sub(B.p).normalize();
          a.p3.copy(B.p); a.p1.copy(a.p0).add(a.dir); a.p2.copy(B.p).addScaledVector(this._v2, -1.5);
          this._bez(a, u, A.p);
          this._bez(a, Math.min(1, u + 0.01), this._v3).sub(A.p);
          if (this._v3.lengthSq() > 1e-9) {
            this._v3.normalize(); this._v1.copy(A.p).normalize();
            this._mm.lookAt(this._zero, this._v2.copy(this._v3).negate(), this._v1);
            A.q.setFromRotationMatrix(this._mm);
            A.q.multiply(this._rq.setFromAxisAngle(this._axisZ, Math.sin(k * Math.PI) * 0.7));
          } else A.q.copy(B.q);
          A.q.slerp(B.q, E((k - 0.75) / 0.25));
          this._rq.copy(a.q0).slerp(A.q, E(k / 0.22)); A.q.copy(this._rq);
          // shrink in step with true distance so it never looks like it is being scaled
          A.s = a.s0 + (B.s - a.s0) * E(k / 0.8);
          a.u = u; a.p.pos.copy(A.p);
          a.sheet.u.tint.value.copy(GOLD); a.sheet.u.tintMix.value = E((k - 0.35) / 0.6) * 0.85;
          over = k >= 1;
        }
      } else {
        // open: orbit → hands. close: hands → orbit
        const k = Math.min(1, el / a.dur), g = a.kind === 'open' ? k : 1 - k;
        const near = E(g / 0.72), f = 1 - E((g - 0.34) / 0.66);
        this._planePose(a.p, t, B);
        this._screenPose(a.rect, A, -0.75 * (1 - E((g - 0.5) / 0.5)), 0);
        const arc = Math.sin(near * Math.PI) * 0.35;
        A.p.lerpVectors(B.p, A.p, near).addScaledVector(this._v1.set(0, 1, 0).applyQuaternion(this.camera.quaternion), arc);
        this._rq.copy(B.q).slerp(A.q, near); A.q.copy(this._rq);
        A.s = B.s * Math.pow(A.s / B.s, near);
        a.sheet.fold(f);
        a.sheet.u.tint.value.copy(a.p.mine ? GOLD : moodColor(a.p.msg.m || ''));
        a.sheet.u.tintMix.value = 0.85 * (1 - E(g / 0.35));
        a.p.pos.copy(A.p);
        if (k >= 1) {
          if (a.kind === 'close') over = true;
          else if (a.ready) { const r = a.ready; a.ready = null; r(); }
        }
      }
      if (over) { this.acts.splice(i, 1); this._endAct(a); continue; }
      m.visible = !a.hidden && !this._occluded(this.camera.position, A.p);
      m.position.copy(A.p); m.quaternion.copy(A.q); m.scale.setScalar(A.s);
    }
  }

  /* ---------------- ride along ---------------- */
  startRide(p) {
    this.dropActs(p);
    this.ride = { p, t0: this.t, yaw: 0, pitch: 0, from: this._newPose(), up: new THREE.Vector3() };
    this.ride.from.p.copy(this.camera.position); this.ride.from.q.copy(this.camera.quaternion);
    if (!p.R0) p.R0 = p.R;             // drop to a low pass while someone is aboard
    this.autoSpin = false;
  }
  stopRide() {
    const r = this.ride; if (!r) return;
    this.ride = null;
    // pick the orbit camera up right where the ride left off, then pull back
    const c = this.camera.position, R = c.length();
    this.cam.theta = this.cam.ttheta = Math.atan2(c.z, c.x);
    this.cam.phi = this.cam.tphi = Math.min(2.55, Math.max(0.55, Math.acos(c.y / R)));
    this.cam.r = R; this.cam.tr = 8.6; this.cam.vel = 0;
    this.back = { t0: this.t, q: this.camera.quaternion.clone(), p: c.clone() };
  }
  _runRide(t) {
    const r = this.ride;
    r.p.R += (RIDE_R - r.p.R) * Math.min(1, this._dt * 0.9);
    const P = this._planePose(r.p, t, this._poseA);
    const up = this._v1.copy(P.p).normalize();
    const fwd = this.orbitPos(r.p, t + 0.06, this._v2).sub(P.p).normalize();
    const side = this._v3.crossVectors(fwd, up);
    if (!this.dragging) { const k = Math.pow(0.35, this._dt); r.yaw *= k; r.pitch *= k; }
    const yaw = r.yaw + Math.sin(t * 0.19) * 0.22, pit = r.pitch + 0.60 + Math.sin(t * 0.13) * 0.05;
    const dist = 0.62;
    const pos = this._tmp.copy(P.p)
      .addScaledVector(fwd, -Math.cos(yaw) * Math.cos(pit) * dist)
      .addScaledVector(side, Math.sin(yaw) * Math.cos(pit) * dist)
      .addScaledVector(up, Math.sin(pit) * dist);
    // horizon a little above the middle, the plane just under it, the world below
    const dn = pit - 0.10;
    const look = this._tmp2.copy(pos).addScaledVector(fwd, Math.cos(yaw) * Math.cos(dn)).addScaledVector(side, -Math.sin(yaw) * Math.cos(dn)).addScaledVector(up, -Math.sin(dn));
    this._mm.lookAt(pos, look, up);
    const q = this._rq.setFromRotationMatrix(this._mm);
    const k = Math.min(1, (t - r.t0) / 2.6), e = k * k * (3 - 2 * k);
    if (e < 1) {
      // travel around the Earth, never through it
      const R0 = r.from.p.length(), R1 = pos.length();
      const ang = r.from.p.angleTo(pos), sn = Math.sin(ang);
      const d0 = this._v3.copy(r.from.p).divideScalar(R0), d1 = pos.divideScalar(R1);
      if (sn > 1e-3) d0.multiplyScalar(Math.sin((1 - e) * ang) / sn).addScaledVector(d1, Math.sin(e * ang) / sn);
      else d0.lerp(d1, e);
      this.camera.position.copy(d0.normalize()).multiplyScalar(R0 + (R1 - R0) * e);
      this.camera.quaternion.copy(r.from.q).slerp(q, e);
    } else { this.camera.position.copy(pos); this.camera.quaternion.copy(q); }
  }
  /** what the ridden plane is flying over: {lat, lon, day} */
  groundOf(p) {
    const v = this.orbitPos(p, this.t, new THREE.Vector3()).normalize();
    return { lat: Math.asin(v.y) / D2R, lon: Math.atan2(-v.z, v.x) / D2R, sun: v.dot(this.sunDir) };
  }

  /* ---------------- aurora ---------------- */
  _initAurora() {
    // curtains standing on the auroral ovals, around the geomagnetic (not geographic) poles
    this.auroraU = { time: { value: 0 }, sunDir: { value: this.sunDir } };
    const N = 260, rows = 3;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.auroraU, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        uniform float time; attribute float row; varying vec2 vQ; varying vec3 vN; varying float vRow;
        void main(){
          vQ = uv; vRow = row;
          float a = uv.x * 6.2831853;
          float w = sin(a * 5.0 + time * 0.11 + row * 2.1) * 0.022 + sin(a * 13.0 - time * 0.23 + row) * 0.011 + sin(a * 29.0 + time * 0.4) * 0.004;
          float colat = 0.36 + row * 0.028 + w;
          float r = ${EARTH_R.toFixed(1)} * (1.014 + uv.y * (0.050 + 0.018 * sin(a * 7.0 + row * 4.0 + time * 0.2)));
          vec3 p = vec3(sin(colat) * cos(a), cos(colat), sin(colat) * sin(a)) * r;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vN = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */`
        uniform float time; uniform vec3 sunDir; varying vec2 vQ; varying vec3 vN; varying float vRow;
        float h(float x){ return fract(sin(x * 127.1) * 43758.5453); }
        float n1(float x){ float i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f); return mix(h(i), h(i+1.0), f); }
        void main(){
          float night = 1.0 - smoothstep(-0.22, 0.02, dot(normalize(vN), normalize(sunDir)));
          float x = vQ.x * 6.2831853;
          float folds = n1(sin(x) * 9.0 + time * 0.10 + vRow * 7.0) * n1(cos(x) * 8.0 - time * 0.07 + vRow * 3.0);
          float rays = 0.55 + 0.45 * n1(vQ.x * 420.0 + time * 0.5 + vRow * 31.0);
          float y = vQ.y;
          float body = smoothstep(0.0, 0.07, y) * exp(-y * 3.1);
          vec3 c = mix(vec3(0.12, 1.0, 0.48), vec3(0.62, 0.22, 0.95), smoothstep(0.25, 0.85, y));
          gl_FragColor = vec4(c * body * rays * smoothstep(0.10, 0.55, folds) * night * 0.95, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const uv = [], row = [], idx = [], pos = [];
    for (let r = 0; r < rows; r++) for (let i = 0; i <= N; i++) for (let j = 0; j <= 4; j++) {
      uv.push(i / N, j / 4); row.push(r); pos.push(0, 0, 0);
      if (i < N && j < 4) { const o = (r * (N + 1) + i) * 5 + j; idx.push(o, o + 5, o + 1, o + 1, o + 5, o + 6); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('row', new THREE.Float32BufferAttribute(row, 1));
    g.setIndex(idx);
    const Y = new THREE.Vector3(0, 1, 0);
    for (const [lat, lon] of [[80.7, -72.7], [-80.7, 107.3]]) {
      const m = new THREE.Mesh(g, mat);
      m.quaternion.setFromUnitVectors(Y, llToVec(lat, lon));
      m.frustumCulled = false;
      this.scene.add(m);
    }
  }

  /** swing the camera toward a plane */
  focusPlane(p) {
    const pos = this.orbitPos(p, this.t + 0.5, new THREE.Vector3());
    this.cam.ttheta = this._nearestAngle(Math.atan2(pos.z, pos.x), this.cam.theta);
    this.cam.tphi = Math.max(0.55, Math.min(2.55, Math.acos(pos.y / pos.length())));
    this.autoSpin = false;
  }

  /** screen-space pick: nearest visible plane within radius px */
  pickAt(clientX, clientY, radius = 34) {
    let best = null, bestD = radius;
    const w = window.innerWidth, h = window.innerHeight;
    const camPos = this.camera.position;
    for (const p of this.planes) {
      if (!p.visible) continue;
      this._tmp.copy(p.pos).project(this.camera);
      if (this._tmp.z > 1) continue;
      const sx = (this._tmp.x * 0.5 + 0.5) * w, sy = (-this._tmp.y * 0.5 + 0.5) * h;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestD && !this._occluded(camPos, p.pos)) { bestD = d; best = p; }
    }
    return best;
  }
  _occluded(from, to) {
    // does the segment from→to pass through the Earth?
    const d = this._tmp2.copy(to).sub(from);
    const len = d.length(); d.divideScalar(len);
    const b = from.dot(d), c = from.lengthSq() - (EARTH_R * 1.01) ** 2;
    const disc = b * b - c;
    if (disc < 0) return false;
    const tHit = -b - Math.sqrt(disc);
    return tHit > 0 && tHit < len;
  }

  /** project a plane to screen (for UI anchoring) */
  screenOf(p) {
    this._tmp.copy(p.pos).project(this.camera);
    return { x: (this._tmp.x * 0.5 + 0.5) * window.innerWidth, y: (-this._tmp.y * 0.5 + 0.5) * window.innerHeight, behind: this._tmp.z > 1 || this._occluded(this.camera.position, p.pos) };
  }

  /* ---------------- shooting stars ---------------- */
  _initShooters() {
    this.shooters = [];
    if (this.reduced) return;
    setInterval(() => {
      if (document.hidden || this.shooters.length > 2 || Math.random() > 0.7) return;
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(-9, 0, 0)]);
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([2.5, 2.5, 2.6, 0, 0, 0]), 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      const start = new THREE.Vector3().randomDirection().multiplyScalar(160);
      const dir = new THREE.Vector3().randomDirection().cross(start).normalize();
      line.position.copy(start);
      line.quaternion.setFromUnitVectors(new THREE.Vector3(-1, 0, 0), dir.clone().negate());
      this.scene.add(line);
      this.shooters.push({ line, dir, speed: 90 + Math.random() * 60, life: 0 });
    }, 4200);
  }

  /* ---------------- frame ---------------- */
  _loop(now) {
    requestAnimationFrame(this._loop);
    if (document.hidden) { this._last = now; return; }
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;
    if (!this.paused) this.step(dt);
  }

  /** advance the whole sky by dt seconds and draw it */
  step(dt) {
    this._dt = dt;
    this.t += dt;
    const t = this.t;

    // clouds drift east, slowly
    this.clouds.rotation.y += dt * 0.006;
    this.earthUniforms.cloudRot.value = this.clouds.rotation.y;

    // camera with inertia
    const cam = this.cam;
    if (this.autoSpin && !this.dragging) {
      if (this.anchorLon != null) {
        // keep the day/night line in view: drift gently back and forth across it
        const lon = this.anchorLon + Math.sin(t * 0.035) * 22;
        cam.ttheta = this._nearestAngle(-lon * D2R, cam.ttheta);
        cam.tphi += (1.2 - cam.tphi) * Math.min(1, dt * 0.3);
      } else cam.ttheta += dt * 0.022;
    }
    if (!this.dragging && Math.abs(cam.vel) > 1e-4) { cam.ttheta += cam.vel; cam.vel *= Math.pow(0.04, dt); }
    cam.r += (cam.tr - cam.r) * Math.min(1, dt * (cam.r > 16 ? 1.1 : 2.0));
    cam.theta += (cam.ttheta - cam.theta) * Math.min(1, dt * 5);
    cam.phi += (cam.tphi - cam.phi) * Math.min(1, dt * 5);
    const sp = Math.sin(cam.phi);
    if (this.ride) this._runRide(t);
    else {
      this.camera.position.set(cam.r * sp * Math.cos(cam.theta), cam.r * Math.cos(cam.phi), cam.r * sp * Math.sin(cam.theta));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(0, 0, 0);
      if (this.back) {
        const k = Math.min(1, (t - this.back.t0) / 1.8), e = k * k * (3 - 2 * k);
        this._rq.copy(this.back.q).slerp(this.camera.quaternion, e); this.camera.quaternion.copy(this._rq);
        if (k >= 1) this.back = null;
      }
    }
    this.camera.updateMatrixWorld();
    this.auroraU.time.value = t;
    this._runActs(t);

    // twinkle
    this.starMat.opacity = 0.75 + Math.sin(t * 1.9) * 0.2;

    // moon (not to scale — just company)
    const ma = t * 0.012 + 1.3;
    this.moon.position.set(Math.cos(ma) * 26, 4 + Math.sin(ma * 0.7) * 2, Math.sin(ma) * 26);

    // planes + contrails
    const mesh = this.planeMesh;
    let k = 0, seg = 0;
    const tp = this.trailPos, tc = this.trailCol;
    for (let pi = 0; pi < this.planes.length; pi++) {
      const p = this.planes[pi];
      // position
      if (p.R0 && !(this.ride && this.ride.p === p)) {     // climb back after a ride
        p.R += (p.R0 - p.R) * Math.min(1, dt * 0.5);
        if (Math.abs(p.R0 - p.R) < 0.002) { p.R = p.R0; p.R0 = 0; }
      }
      if (p.held) {
        // the sheet animation owns its position
      } else if (p.arrive) {
        const kk = Math.min(1, (t - p.arrive.t0) / p.arrive.dur);
        const e = 1 - Math.pow(1 - kk, 3);
        this.orbitPos(p, t, this._p);
        p.pos.copy(this._p).multiplyScalar(1 + (1 - e) * 3.5);
        if (kk >= 1) p.arrive = null;
      } else {
        this.orbitPos(p, t, p.pos);
        p.pos.addScaledVector(this._tmp.copy(p.pos).normalize(), Math.sin(t * 1.3 + p.wob) * 0.018);
      }

      // orientation: nose along travel direction, belly toward Earth
      this.orbitPos(p, t, this._v1);
      const fwd = this.orbitPos(p, t + 0.06, this._tmp).sub(this._v1).normalize();
      const up = this._tmp2.copy(p.pos).normalize();
      this._m.lookAt(this._zero, this._neg.copy(fwd).negate(), up);
      this._q.setFromRotationMatrix(this._m);
      const roll = Math.sin(t + p.wob) * 0.18;
      this._q.multiply(this._rq.setFromAxisAngle(this._axisZ, roll));
      this._q.multiply(this._rq.setFromAxisAngle(this._axisX, Math.cos(t * 1.3 + p.wob) * -0.07));

      const hi = this.highlightId != null && p.msg.id === this.highlightId;
      const hov = pi === this.hoverIndex;
      const scl = p.held ? 0 : p.size * (hi && !this.ride ? 1.6 : hov ? 1.45 : p.mine ? 1.25 : 1);
      this._s.setScalar(scl);
      this._m.compose(p.pos, this._q, this._s);
      mesh.setMatrixAt(k, this._m);

      const base = p.mine ? GOLD : moodColor(p.msg.m || '');
      const glow = this.ride && this.ride.p === p ? 1.05 : hi ? 2.2 : p.mine ? 1.9 : p.unread ? 1.45 : 0.62;
      this._c.copy(base).multiplyScalar(glow);
      mesh.setColorAt(k, this._c);
      k++;

      // trail — sampled along the orbit behind the plane
      const tb = (p.mine || p.unread || hi) ? 1 : 0.4;
      const act = p.held ? this.acts.find(a => a.p === p) : null;
      // the contrail leaves from the tail, not from the middle of the paper
      const tail = p.held ? 0 : scl * 0.7 / (p.R * Math.abs(p.speed));
      const tp0 = p.held || p.arrive ? this._p.copy(p.pos) : this.orbitPos(p, t - tail, this._p);
      let prevX = tp0.x, prevY = tp0.y, prevZ = tp0.z;
      for (let i = 1; i < TRAIL_STEPS; i++) {
        this.orbitPos(p, t - tail - i * TRAIL_DT, this._p);
        if (act && act.launched) this._bez(act, Math.max(0, act.u - i * 0.012), this._p);
        else if (p.arrive || p.held) this._p.copy(p.pos);
        const a0 = (1 - (i - 1) / TRAIL_STEPS) * 0.55 * tb, a1 = (1 - i / TRAIL_STEPS) * 0.55 * tb;
        const o = seg * 6;
        tp[o] = prevX; tp[o + 1] = prevY; tp[o + 2] = prevZ;
        tp[o + 3] = this._p.x; tp[o + 4] = this._p.y; tp[o + 5] = this._p.z;
        tc[o] = base.r * a0; tc[o + 1] = base.g * a0; tc[o + 2] = base.b * a0;
        tc[o + 3] = base.r * a1; tc[o + 4] = base.g * a1; tc[o + 5] = base.b * a1;
        prevX = this._p.x; prevY = this._p.y; prevZ = this._p.z;
        seg++;
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.trails.geometry.setDrawRange(0, seg * 2);
    this.trails.geometry.attributes.position.needsUpdate = true;
    this.trails.geometry.attributes.color.needsUpdate = true;

    // visibility for picking
    if ((this._visTick = (this._visTick || 0) + 1) % 6 === 0) {
      const cp = this.camera.position;
      for (const p of this.planes) p.visible = !this._occluded(cp, p.pos);
    }

    for (let i = this.shooters.length - 1; i >= 0; i--) {
      const s = this.shooters[i];
      s.life += dt;
      s.line.position.addScaledVector(s.dir, s.speed * dt);
      s.line.material.opacity = Math.max(0, 1 - s.life * 0.7);
      if (s.life > 1.4) { this.scene.remove(s.line); s.line.geometry.dispose(); this.shooters.splice(i, 1); }
    }

    // if this device struggles, drop the heavy effects instead of dropping frames
    if (!this._perfDone) {
      this._ft = (this._ft || 0) * 0.95 + dt * 0.05;
      this._fn = (this._fn || 0) + 1;
      if (this._fn > 180 && this._ft > 1 / 40) {
        this._perfDone = true;
        if (this.post) this.bloom.enabled = false;
        this.dpr = Math.min(this.dpr, 1.25);
        this._size = null; this.resize();
      } else if (this._fn > 600) this._perfDone = true;
    }

    this.draw();
  }

  draw() {
    const r = this.renderer, cam = this.camera;
    if (this.post) this.composer.render();
    else r.render(this.scene, cam);
    if (this.sheets && this.sheets.some(s => s.mesh.visible)) {
      r.autoClear = false; r.setRenderTarget(null); r.clearDepth();
      cam.layers.set(1);
      r.render(this.scene, cam);
      cam.layers.set(0); r.autoClear = true;
    }
  }
}
