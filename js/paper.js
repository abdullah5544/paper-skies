/* ============================================================
   Paper — a sheet that really folds.
   Every crease of a classic dart runs through its nose, so the
   whole fold is a fan of rigid sectors turning about lines that
   share one point. One function gives the flat page, the finished
   plane, and every honest position in between.

   Local frame: nose +Z, top of the page's written side +Y.
   ============================================================ */
import * as THREE from 'three';

const D2R = Math.PI / 180;
export const PAPER_LEN = 1.5;                 // nose to tail
export const DART_HALF = 0.56;                // half width of the ideal sheet
const NOSE = PAPER_LEN / 2;
const KEEL = 8, F2 = 22.5, F1 = 45;           // crease angles from the centre line
// flat-sheet angles of every crease, including those the keel line prints through the folded layers
const CREASES = [0, KEEL, F2, F1 - KEEL, F1, F1 + KEEL, 90 - F2, 90 - KEEL, 90];
const TRIS = CREASES.length * 2;              // one extra sector per side where the page corner sits

const clamp01 = x => Math.min(1, Math.max(0, x));
const ease = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
const _axis = new THREE.Vector3(), _v = new THREE.Vector3();

/* direction on the sheet at angle a (deg) from the centre line, seen from the nose */
const ray = (a, side, out) => out.set(Math.sin(a * D2R) * side, 0, -Math.cos(a * D2R));

/* carry a point of the flat page through the folds. amounts are 0..1 */
const LAYER = 0.007;                          // paper thickness, so stacked flaps never share a plane
function foldPoint(aMid, a, r, side, f1, f2, body, out) {
  ray(a, side, out);
  // flaps stay joined along their crease and stand off only away from it
  const lv = x => x > 90 - F2 ? f1 : x > F1 ? f1 + f2 : x > F2 ? 3 * f2 : 0;
  const lift = LAYER * (r ? Math.min(lv(a - 0.01), lv(a + 0.01), lv(aMid)) : 0);
  let mid = aMid;
  if (mid > F1) { out.applyAxisAngle(ray(F1, side, _axis), -side * f1 * 180 * D2R); mid = 90 - mid; }
  if (mid > F2) { out.applyAxisAngle(ray(F2, side, _axis), -side * f2 * 180 * D2R); mid = F1 - mid; }
  out.multiplyScalar(r); out.y += lift;
  if (body > 0) {
    if (mid > KEEL) out.applyAxisAngle(ray(KEEL, side, _axis), -side * body * 88 * D2R);
    out.applyAxisAngle(_axis.set(0, 0, -1), side * body * 80 * D2R);
  }
  return out;
}

/** write the sheet's triangles. half = half width of the page, f = 0 flat … 1 dart */
export function writeFold(pos, uv, half, f) {
  const f1 = ease(f / 0.40), f2 = ease((f - 0.28) / 0.38), body = ease((f - 0.58) / 0.42);
  const corner = Math.atan2(half, PAPER_LEN) / D2R;
  const angles = [...CREASES, corner].sort((a, b) => a - b);
  const edge = a => { const c = Math.cos(a * D2R), s = Math.sin(a * D2R); return Math.min(c > 1e-6 ? PAPER_LEN / c : 1e9, s > 1e-6 ? half / s : 1e9); };
  let o = 0, q = 0;
  const put = (aMid, a, r, side) => {
    foldPoint(aMid, a, r, side, f1, f2, body, _v);
    pos[o++] = _v.x; pos[o++] = _v.y; pos[o++] = _v.z + NOSE;
    // seen from above with the nose up the screen, +X is on the left
    uv[q++] = 0.5 - side * Math.sin(a * D2R) * r / (2 * half);
    uv[q++] = 1 - Math.cos(a * D2R) * r / PAPER_LEN;
  };
  for (const side of [1, -1]) {
    for (let i = 0; i < angles.length - 1; i++) {
      const a = angles[i], b = angles[i + 1], m = (a + b) / 2;
      put(m, a, 0, side);
      if (side > 0) { put(m, b, edge(b), side); put(m, a, edge(a), side); }
      else { put(m, a, edge(a), side); put(m, b, edge(b), side); }
    }
  }
}

export function paperGeometry(half = DART_HALF, f = 1) {
  const pos = new Float32Array(TRIS * 9), uv = new Float32Array(TRIS * 6);
  writeFold(pos, uv, half, f);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/* ---------- the planes in orbit: folded paper lit by the real sun ---------- */
export function orbitPaperMaterial(sunDir, earthR) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { sunDir: { value: sunDir }, earthR: { value: earthR } },
    vertexShader: /* glsl */`
      varying vec3 vC; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      void main(){
        vUv = uv; vC = instanceColor;
        vN = mat3(instanceMatrix) * normal;
        vec4 w = instanceMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 sunDir; uniform float earthR;
      varying vec3 vC; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      void main(){
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
        vec3 s = normalize(sunDir), up = normalize(vW);
        // Earth's own shadow falls on planes crossing the night side
        float along = dot(vW, s), off = length(vW - along * s);
        float sun = along > 0.0 ? 1.0 : smoothstep(earthR * 0.94, earthR * 1.06, off);
        float d = dot(n, s);
        float front = max(d, 0.0), through = max(-d, 0.0) * 0.55;      // thin paper lets light through
        float earthshine = max(-dot(n, up), 0.0) * smoothstep(-0.1, 0.5, dot(up, s)) * 0.22;
        // the words inside glow a little, so night planes read as paper lanterns
        float lantern = mix(0.62, 0.40, sun) * (0.82 + 0.18 * abs(dot(n, normalize(cameraPosition - vW))));
        vec3 c = vC * (lantern + sun * (front * 0.95 + through) + earthshine);
        c = mix(c * vec3(1.06, 0.93, 0.78), c, sun);
        // ruled lines and margin, only once you are close enough to see them
        float px = fwidth(vUv.y) * 16.0;
        float ln = abs(fract(vUv.y * 16.0) - 0.5) * 2.0;
        float rule = smoothstep(1.0 - 0.10 - px * 2.0, 1.0, ln) * (1.0 - smoothstep(0.12, 0.4, px));
        c = mix(c, c * vec3(0.55, 0.70, 0.95), rule * 0.7);
        // stay under the bloom threshold: paper glows, it does not burn out
        float mx = max(c.r, max(c.g, c.b));
        c *= min(1.0, 1.0 / max(mx, 1e-3));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/* ---------- the one sheet in your hands ---------- */
export class Sheet {
  constructor(scene) {
    this.geo = paperGeometry();
    this.geo.attributes.position.setUsage(THREE.DynamicDrawUsage);
    this.geo.attributes.uv.setUsage(THREE.DynamicDrawUsage);
    this.u = {
      map: { value: null }, tint: { value: new THREE.Color(1, 1, 1) }, tintMix: { value: 0 },
      light: { value: new THREE.Vector3(0.35, 0.55, 0.76).normalize() }, flat3d: { value: 0 },
    };
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: this.u,
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vP;
        void main(){ vUv = uv; vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; gl_Position = projectionMatrix * p; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D map; uniform vec3 tint, light; uniform float tintMix, flat3d;
        varying vec2 vUv; varying vec3 vP;
        void main(){
          vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));                // always faces the camera
          float d = dot(n, normalize(light));
          float shade = mix(1.0, 0.50 + 0.56 * smoothstep(-0.25, 0.95, d), flat3d);
          // written side carries the note; the back shows it faintly, mirrored, like real paper
          vec3 page = texture2D(map, vUv).rgb;
          vec3 back = mix(vec3(0.93, 0.87, 0.52), page, 0.13);
          vec3 c = (gl_FrontFacing ? page : back) * shade;
          c = mix(c, tint * shade, tintMix);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.mesh.layers.set(1);              // drawn after bloom, so it matches the page on screen exactly
    scene.add(this.mesh);
    this.half = DART_HALF;
  }
  setPage(canvas, half) {
    if (this.u.map.value) this.u.map.value.dispose();
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    this.u.map.value = t;
    this.half = half;
  }
  /** f 0..1. The page eases from its on-screen shape to dart proportions as it folds */
  fold(f) {
    const half = this.half + (DART_HALF - this.half) * ease(f / 0.34);
    writeFold(this.geo.attributes.position.array, this.geo.attributes.uv.array, half, f);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.u.flat3d.value = clamp01(f / 0.12);
  }
}
