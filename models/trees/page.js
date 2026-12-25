/** Runs inside a browser page, started by make.mjs. Grows the trees and takes their pictures. */
import * as THREE from 'three';

/** Layers of the texture that all trees share. The first ones have see-through gaps, the others are bark. */
const LAYERS = ['needles', 'oak', 'ash', 'aspen', 'frond', 'cypress', 'bark_pine', 'bark_oak', 'bark_birch', 'bark_palm'];
const SIZE = 512;
/** Pictures for the distance: seen from eight sides and three heights. */
const SIDES = 8;
const RISES = [0, 25, 55];
const FRAME = 128;

function random(seed) {
  let s = seed * 7919 + 17;
  return (a = 1, b = 0) => {
    s = (s * 16807) % 2147483647;
    return b + (a - b) * (s / 2147483647);
  };
}

const image = async (url) => createImageBitmap(await (await fetch(url)).blob());
const canvas = (size) => {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  return [c, c.getContext('2d', { willReadFrequently: true })];
};

/** A dense spray of sprigs that grows from the bottom middle of the picture, the ones behind in shade. */
function spray(sprig, seed, { count, size, spread, light, tint, tall = 0.86, base = 0.985 }) {
  const roll = random(seed);
  const [c, pen] = canvas(SIZE * 2);
  const S = SIZE * 2;
  const items = Array.from({ length: count }, (_, i) => {
    const t = (i + 0.4) / count;
    const side = i % 2 ? 1 : -1;
    return { y: base - t * tall * 0.72, angle: side * spread * (1 - t * 0.75) * roll(1.15, 0.5), size: size * (1 - t * 0.35) * roll(1.12, 0.85), depth: roll() };
  });
  items.push({ y: base - tall * 0.42, angle: 0, size: size * 1.05, depth: 1 });
  items.sort((a, b) => a.depth - b.depth);
  for (const { y, angle, size: long, depth } of items) {
    pen.save();
    pen.translate(S * 0.5, S * y);
    pen.rotate(angle);
    const shade = light * (0.52 + 0.48 * depth);
    pen.filter = `brightness(${shade}) ${tint}`;
    pen.drawImage(sprig, -long * S * 0.5, -long * S, long * S, long * S);
    pen.restore();
  }
  return shrink(c);
}

/** One leaf of a palm: narrow leaflets along a long stalk. */
function frond(seed) {
  const roll = random(seed);
  const [c, pen] = canvas(SIZE * 2);
  const S = SIZE * 2;
  const pairs = 58;
  for (let i = 0; i < pairs; i++) {
    const t = i / pairs;
    const y = S * (0.97 - 0.9 * t);
    const long = S * 0.44 * Math.sin(Math.PI * Math.min(0.16 + t * 0.9, 1)) ** 0.7 * roll(1.06, 0.9);
    for (const side of [-1, 1]) {
      const angle = (1.18 - 0.86 * t) * roll(1.05, 0.95);
      const [dx, dy] = [Math.sin(angle) * side, -Math.cos(angle)];
      const wide = S * 0.0085;
      const tone = roll(1.15, 0.72);
      const g = pen.createLinearGradient(S / 2, y, S / 2 + dx * long, y + dy * long);
      g.addColorStop(0, `rgb(${62 * tone},${84 * tone},${28 * tone})`);
      g.addColorStop(0.75, `rgb(${84 * tone},${112 * tone},${40 * tone})`);
      g.addColorStop(1, `rgb(${140 * tone},${128 * tone},${66 * tone})`);
      pen.fillStyle = g;
      pen.beginPath();
      pen.moveTo(S / 2 - dy * wide * side, y + dx * wide * side);
      pen.quadraticCurveTo(S / 2 + dx * long * 0.5 - dy * wide * 1.7, y + dy * long * 0.5 + dx * wide * 1.7, S / 2 + dx * long, y + dy * long + long * 0.05);
      pen.quadraticCurveTo(S / 2 + dx * long * 0.5 + dy * wide * 1.7, y + dy * long * 0.5 - dx * wide * 1.7, S / 2 + dy * wide * side, y - dx * wide * side);
      pen.fill();
    }
  }
  pen.strokeStyle = 'rgb(128,122,62)';
  pen.lineWidth = S * 0.013;
  pen.beginPath();
  pen.moveTo(S / 2, S);
  pen.lineTo(S / 2, S * 0.06);
  pen.stroke();
  return shrink(c);
}

/** Rings and fibers of a palm trunk. */
function palmBark(seed) {
  const roll = random(seed);
  const [c, pen] = canvas(SIZE);
  pen.fillStyle = 'rgb(116,98,76)';
  pen.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 5200; i++) {
    const tone = roll(150, 60);
    pen.fillStyle = `rgba(${tone},${tone * 0.86},${tone * 0.68},0.35)`;
    pen.fillRect(roll(SIZE), roll(SIZE), roll(3, 1), roll(26, 6));
  }
  for (let r = 0; r < 8; r++) {
    const y = (r / 8) * SIZE;
    for (let x = 0; x < SIZE; x += 4) {
      const wobble = Math.sin((x / SIZE) * Math.PI * 4 + r) * 7;
      pen.fillStyle = `rgba(38,30,22,${roll(0.75, 0.4)})`;
      pen.fillRect(x, y + wobble, 4, roll(12, 6));
      pen.fillStyle = 'rgba(176,156,126,0.4)';
      pen.fillRect(x, y + wobble + 12, 4, roll(9, 4));
    }
  }
  return pen.getImageData(0, 0, SIZE, SIZE);
}

function shrink(big) {
  const [, pen] = canvas(SIZE);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(big, 0, 0, SIZE, SIZE);
  return pen.getImageData(0, 0, SIZE, SIZE);
}

function bark(picture, light) {
  const [, pen] = canvas(SIZE);
  pen.filter = `brightness(${light}) saturate(0.85)`;
  pen.drawImage(picture, 0, 0, SIZE, SIZE);
  return pen.getImageData(0, 0, SIZE, SIZE);
}

/** Lets colors run out into the see-through parts, so that no dark rims show when the picture is made smaller. */
function bleed({ data }, size) {
  const known = new Uint8Array(size * size);
  let edge = [];
  for (let i = 0; i < size * size; i++) if (data[i * 4 + 3] > 90) known[i] = 1;
  for (let i = 0; i < size * size; i++) if (known[i]) edge.push(i);
  while (edge.length) {
    const next = [];
    for (const i of edge) {
      const [x, y] = [i % size, (i / size) | 0];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [a, b] = [x + dx, y + dy];
        if (a < 0 || b < 0 || a >= size || b >= size) continue;
        const j = b * size + a;
        if (known[j]) continue;
        known[j] = 1;
        for (let c = 0; c < 3; c++) data[j * 4 + c] = data[i * 4 + c];
        next.push(j);
      }
    }
    edge = next;
  }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Collects the triangles of one tree. */
class Shape {
  constructor() {
    Object.assign(this, { position: [], normal: [], uv: [], extra: [], index: [] });
  }

  /** `shade` is light from the sky and `sway` how far the wind moves it, both 0 to 1. */
  add(p, n, u, v, layer, shade, sway) {
    this.position.push(p.x, p.y, p.z);
    const l = n.length() || 1;
    this.normal.push(n.x / l, n.y / l, n.z / l);
    this.uv.push(u, v);
    this.extra.push(LAYERS.indexOf(layer), Math.round(Math.min(Math.max(shade, 0), 1) * 255), Math.round(Math.min(Math.max(sway, 0), 1) * 255), 0);
    return this.position.length / 3 - 1;
  }

  /** A trunk or branch through points, with a radius at each. */
  limb(points, radii, sides, layer, repeat, shade = 1, tall = 10) {
    const rings = [];
    let run = 0;
    points.forEach((p, i) => {
      const ahead = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize();
      const right = ahead.clone().cross(Math.abs(ahead.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0)).normalize();
      const out = right.clone().cross(ahead);
      if (i > 0) run += p.distanceTo(points[i - 1]);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const n = right.clone().multiplyScalar(Math.cos(a)).addScaledVector(out, Math.sin(a));
        ring.push(this.add(p.clone().addScaledVector(n, radii[i]), n, (k / sides) * repeat[0], run * repeat[1], layer, shade, (p.y / tall) ** 2 * 0.35));
      }
      rings.push(ring);
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const [a, b, c, d] = [rings[i][k], rings[i][k + 1], rings[i + 1][k], rings[i + 1][k + 1]];
        this.index.push(a, c, b, b, c, d);
      }
    }
  }

  /**
   * A card of foliage that grows from `base` along `along`, and bends down toward its tip. It is lit as part of a round
   * crown with its middle at `heart`.
   */
  card(base, along, facing, wide, tall, layer, { droop = 0.12, heart, shade = [0.55, 1], bends = 2, soft = 0.72, top = 10, across = 1 }) {
    const up = along.clone().normalize();
    const right = facing.clone().cross(up).normalize();
    const face = right.clone().cross(up).normalize();
    const rows = [];
    for (let i = 0; i <= bends; i++) {
      const t = i / bends;
      const p = base.clone().addScaledVector(up, tall * t);
      p.y -= droop * tall * t * t;
      const row = [];
      for (let k = 0; k <= across; k++) {
        const u = k / across - 0.5;
        const q = p.clone().addScaledVector(right, u * wide);
        const n = q.clone().sub(heart).normalize().multiplyScalar(soft).addScaledVector(face, (1 - soft) * Math.sign(face.dot(q.clone().sub(heart)) || 1));
        row.push(this.add(q, n, u + 0.5, 1 - t, layer, shade[0] + (shade[1] - shade[0]) * t, 0.25 + 0.6 * t * Math.min(q.y / top, 1)));
      }
      rows.push(row);
    }
    for (let i = 0; i < bends; i++) for (let k = 0; k < across; k++) this.index.push(rows[i][k], rows[i][k + 1], rows[i + 1][k], rows[i][k + 1], rows[i + 1][k + 1], rows[i + 1][k]);
  }
}

/** Directions spread evenly over a ball. */
const around = (count, roll) => Array.from({ length: count }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / count;
  const a = i * 2.39996 + roll(0.7);
  const r = Math.sqrt(1 - y * y);
  return V(Math.cos(a) * r, y, Math.sin(a) * r);
});

const curve = (points, count) => new THREE.CatmullRomCurve3(points).getPoints(count);

/** A crown made of round lobes, each covered in sprays of leaves. */
function lobes(shape, list, layer, roll, { cards, size, heart, top, droop = 0.14, low = 0.42 }) {
  for (const { at, r } of list) {
    for (const d of around(cards, roll)) {
      if (d.y < -0.72) continue;
      const base = at.clone().addScaledVector(d, r * 0.22);
      const along = d.clone().add(V(roll(0.7, -0.7), roll(0.65, 0.05), roll(0.7, -0.7)));
      const facing = V(roll(1, -1), roll(1, -0.4), roll(1, -1));
      const long = size * roll(1.18, 0.84) * (0.55 + 0.45 * r);
      const open = Math.min(base.distanceTo(heart) / (top * 0.34), 1);
      shape.card(base, along, facing, long * 1.05, long, layer, { heart, droop, top, shade: [low * (0.75 + 0.25 * open), 0.66 + 0.34 * Math.max(open, (d.y + 1) / 2)] });
    }
  }
}

/** Every kind of tree: `lod` 0 is for close by, 1 for a little farther away. */
const KINDS = {
  conifer(roll, lod) {
    const shape = new Shape();
    const tall = 15;
    const trunk = curve([V(0, -0.4, 0), V(0.06, tall * 0.4, 0.04), V(-0.04, tall * 0.75, 0), V(0, tall, 0)], lod ? 3 : 8);
    shape.limb(trunk, trunk.map((p) => 0.27 * (1 - (p.y + 0.4) / (tall + 0.9)) + 0.015), lod ? 5 : 8, 'bark_pine', [2, 0.5], 0.7, tall);
    const whorls = lod ? 9 : 17;
    for (let w = 0; w < whorls; w++) {
      const t = (w + 0.3) / whorls;
      const y = 2.1 + (tall - 2.2) * t ** 0.92;
      const long = (3.1 * (1 - t) ** 0.8 + 0.45) * roll(1.12, 0.86);
      const count = lod ? 5 : t > 0.85 ? 5 : 7;
      const turn = roll(6.28);
      for (let k = 0; k < count; k++) {
        const a = turn + (k / count) * Math.PI * 2 + roll(0.3, -0.3);
        const out = V(Math.cos(a), 0, Math.sin(a));
        const along = out.clone().multiplyScalar(1).add(V(0, 0.18 + 0.5 * t, 0));
        const facing = V(0, 1, 0).add(V(roll(0.5, -0.5), 0, roll(0.5, -0.5)));
        const card = long * (lod ? 1.2 : 1);
        shape.card(V(0, y, 0).addScaledVector(out, long * 0.06), along, facing, card * (lod ? 1.05 : 0.82), card, 'needles', { heart: V(0, y - 1.6, 0), droop: 0.34 - 0.2 * t, top: tall, shade: [0.32, 0.72 + 0.28 * t], soft: 0.8 });
      }
    }
    for (let k = 0; k < 3; k++) shape.card(V(0, tall - 1.3, 0), V(roll(0.2, -0.2), 1, roll(0.2, -0.2)), V(Math.cos(k * 2.1), 0, Math.sin(k * 2.1)), 0.9, 1.7, 'needles', { heart: V(0, tall - 3, 0), top: tall, droop: 0, shade: [0.6, 1] });
    return shape;
  },
  umbrella(roll, lod) {
    const shape = new Shape();
    const tall = 11.5;
    const trunk = curve([V(0, -0.4, 0), V(0.35, 3, 0.1), V(0.15, 6, -0.1), V(0.5, 8.4, 0)], lod ? 3 : 8);
    shape.limb(trunk, trunk.map((p) => 0.31 - 0.014 * Math.max(p.y, 0)), lod ? 5 : 8, 'bark_pine', [2, 0.45], 0.8, tall);
    const fork = trunk.at(-1);
    const list = [];
    const count = 9;
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + roll(0.3);
      const far = k % 3 === 0 ? 1.5 : roll(3.6, 2.7);
      const at = V(fork.x + Math.cos(a) * far, 10.1 - far * 0.17 + roll(0.35, -0.2), fork.z + Math.sin(a) * far);
      list.push({ at, r: roll(1.5, 1.15) });
      if (!lod || k % 2 === 0) shape.limb(curve([fork, fork.clone().lerp(at, 0.5).add(V(0, -0.35, 0)), at], lod ? 2 : 4), lod ? [0.15, 0.1, 0.05] : [0.17, 0.13, 0.1, 0.07, 0.04], lod ? 3 : 5, 'bark_pine', [1, 0.6], 0.5, tall);
    }
    list.push({ at: V(fork.x, 10.5, fork.z), r: 1.5 });
    lobes(shape, list, 'needles', roll, { cards: lod ? 7 : 19, size: lod ? 2.7 : 1.75, heart: V(fork.x, 7.6, fork.z), top: tall, droop: 0.05, low: 0.36 });
    return shape;
  },
  oak(roll, lod) {
    return broadleaf(roll, lod, { layer: 'oak', bark: 'bark_oak', tall: 9.6, bole: 2.6, girth: 0.36, wide: 3.1, lobeCount: 9, lobe: [2.05, 1.5], cards: [22, 8], size: [1.75, 2.75] });
  },
  birch(roll, lod) {
    return broadleaf(roll, lod, { layer: 'ash', bark: 'bark_birch', tall: 11.5, bole: 3.6, girth: 0.19, wide: 1.75, lobeCount: 10, lobe: [1.5, 1.05], cards: [15, 6], size: [1.7, 2.6], slim: true });
  },
  aspen(roll, lod) {
    return broadleaf(roll, lod, { layer: 'aspen', bark: 'bark_birch', tall: 10, bole: 3.2, girth: 0.17, wide: 1.6, lobeCount: 9, lobe: [1.45, 1.0], cards: [15, 6], size: [1.65, 2.5], slim: true });
  },
  palm(roll, lod) {
    const shape = new Shape();
    const tall = 9.5;
    const trunk = curve([V(0, -0.4, 0), V(0.25, 2.5, 0.05), V(0.85, 6, 0.1), V(1.35, tall, 0.12)], lod ? 5 : 11);
    shape.limb(trunk, trunk.map((p, i) => (i === 0 ? 0.31 : 0.2 - 0.004 * p.y) + (i === trunk.length - 1 ? 0.06 : 0)), lod ? 5 : 9, 'bark_palm', [2, 0.4], 0.95, tall);
    const top = trunk.at(-1);
    const count = lod ? 15 : 30;
    for (let k = 0; k < count; k++) {
      const a = k * 2.39996;
      const rise = 1.15 - 1.75 * (k / count);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const along = out.clone().multiplyScalar(Math.cos(rise)).add(V(0, Math.sin(rise), 0));
      const long = roll(3.6, 3.0);
      const facing = V(0, 1, 0).addScaledVector(out, -0.4);
      shape.card(top.clone().addScaledVector(along, 0.05), along, facing, lod ? 1.75 : 1.5, long, 'frond', { heart: top.clone().add(V(0, -1.8, 0)), droop: 0.42 + 0.16 * Math.cos(rise), top: tall, bends: lod ? 2 : 5, shade: [0.5, 0.75 + 0.25 * (1 - k / count)], soft: 0.7 });
    }
    return shape;
  },
  cypress(roll, lod) {
    const shape = new Shape();
    const tall = 11;
    shape.limb([V(0, -0.4, 0), V(0, 1.4, 0)], [0.2, 0.16], 5, 'bark_pine', [1, 0.6], 0.6, tall);
    const rings = lod ? 6 : 12;
    for (let w = 0; w < rings; w++) {
      const t = w / (rings - 1);
      const y = 0.35 + (tall - 2.6) * t;
      const wide = 0.78 * Math.sin(Math.PI * Math.min(0.2 + t * 0.78, 1)) ** 0.75;
      const count = lod ? 4 : 6;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + w * 1.1 + roll(0.3);
        const out = V(Math.cos(a), 0, Math.sin(a));
        const long = lod ? 3.1 : 2.3;
        shape.card(V(0, y, 0).addScaledVector(out, wide * 0.55), V(0, 1, 0).addScaledVector(out, 0.13), out, (lod ? 1.5 : 1.15) * (0.5 + wide * 0.8), long, 'cypress', { heart: V(0, y, 0), droop: 0, top: tall, shade: [0.62, 0.95], soft: 0.85 });
      }
    }
    return shape;
  },
  bush(roll, lod) {
    const shape = new Shape();
    const list = [{ at: V(0, 0.62, 0), r: 0.95 }];
    for (let k = 0; k < 4; k++) list.push({ at: V(Math.cos(k * 1.6) * roll(0.95, 0.6), roll(0.6, 0.35), Math.sin(k * 1.6) * roll(0.95, 0.6)), r: roll(0.8, 0.6) });
    lobes(shape, list, 'ash', roll, { cards: lod ? 5 : 11, size: lod ? 1.5 : 1.05, heart: V(0, 0, 0), top: 2, low: 0.45 });
    return shape;
  },
};

function broadleaf(roll, lod, { layer, bark: skin, tall, bole, girth, wide, lobeCount, lobe, cards, size, slim = false }) {
  const shape = new Shape();
  const lean = V(roll(0.5, -0.5), 0, roll(0.5, -0.5));
  const fork = V(lean.x * 0.4, bole, lean.z * 0.4);
  const tip = slim ? V(lean.x, tall * 0.86, lean.z) : fork;
  const trunk = curve(slim ? [V(0, -0.4, 0), fork, V(lean.x * 0.7, tall * 0.55, lean.z * 0.5), tip] : [V(0, -0.4, 0), V(lean.x * 0.1, bole * 0.5, lean.z * 0.3), fork], lod ? 3 : 7);
  shape.limb(trunk, trunk.map((p, i) => girth * (i === 0 ? 1.45 : 1 - (0.75 * Math.max(p.y, 0)) / tall)), lod ? 5 : 8, skin, [slim ? 1 : 2, slim ? 0.35 : 0.45], 0.75, tall);
  const list = [];
  for (let k = 0; k < lobeCount; k++) {
    const t = (k + 0.5) / lobeCount;
    const a = k * 2.39996 + roll(0.4);
    const high = slim ? bole + 0.6 + (tall - bole - 1.6) * t : bole + 1.7 + (tall - bole - 3.4) * (0.25 + 0.75 * Math.sqrt(t));
    const far = wide * (slim ? 0.62 * Math.sin(Math.PI * Math.min(0.25 + t * 0.7, 1)) : Math.sqrt(1 - t * 0.9)) * roll(1.1, 0.82);
    const at = V(lean.x * 0.7 + Math.cos(a) * far, high, lean.z * 0.7 + Math.sin(a) * far);
    list.push({ at, r: lobe[1] + (lobe[0] - lobe[1]) * (slim ? 1 - Math.abs(t - 0.4) : roll()) });
    if (lod && k % 2) continue;
    const from = slim ? V(lean.x * 0.6, Math.max(high - 1.6, bole), lean.z * 0.4) : fork;
    const way = curve([from, from.clone().lerp(at, 0.55).add(V(0, slim ? 0 : 0.35, 0)), at], lod ? 2 : 4);
    shape.limb(way, way.map((_, i) => girth * (slim ? 0.3 : 0.52) * (1 - (0.82 * i) / (way.length - 1))), lod ? 3 : 5, skin, [1, 0.5], 0.5, tall);
  }
  const heart = V(lean.x * 0.6, (bole + tall) / 2 - 1, lean.z * 0.6);
  lobes(shape, list, layer, roll, { cards: cards[lod], size: size[lod], heart, top: tall, low: 0.4 });
  return shape;
}

const pack = (shape) => ({ ...shape, triangles: shape.index.length / 3 });
const base64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
const png = (pixels, width, height) => {
  const c = Object.assign(document.createElement('canvas'), { width, height });
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return c.toDataURL('image/png').split(',')[1];
};

export async function make() {
  const [pine, oak, ash, aspen] = await Promise.all(['pine', 'oak', 'ash', 'aspen'].map((n) => image(`/eztree/leaves/${n}_color.png`)));
  const barks = await Promise.all(['pine', 'oak', 'birch'].map((n) => image(`/eztree/bark/${n}_color_1k.jpg`)));
  const layers = [
    spray(pine, 3, { count: 13, size: 0.62, spread: 1.15, light: 0.9, tint: 'saturate(0.8) hue-rotate(6deg)' }),
    spray(oak, 5, { count: 12, size: 0.6, spread: 1.25, light: 0.84, tint: 'saturate(0.82) hue-rotate(-8deg)' }),
    spray(ash, 7, { count: 12, size: 0.6, spread: 1.2, light: 0.98, tint: 'saturate(0.85) hue-rotate(-14deg)' }),
    spray(aspen, 9, { count: 12, size: 0.58, spread: 1.2, light: 0.94, tint: 'saturate(0.8)' }),
    frond(11),
    spray(pine, 13, { count: 22, size: 0.42, spread: 0.62, light: 0.72, tint: 'saturate(0.72) hue-rotate(12deg)', tall: 1.02 }),
    bark(barks[0], 1.0), bark(barks[1], 0.95), bark(barks[2], 0.95), palmBark(17),
  ];
  layers.slice(0, 6).forEach((l) => bleed(l, SIZE));
  const color = new Uint8Array(SIZE * SIZE * 4 * LAYERS.length);
  layers.forEach(({ data }, i) => color.set(data, i * SIZE * SIZE * 4));

  const trees = {};
  Object.entries(KINDS).forEach(([name, grow], i) => {
    trees[name] = { lods: [pack(grow(random(41 + i), 0)), pack(grow(random(41 + i), 1))] };
  });

  // Pictures from all around, for trees too far away to be worth their triangles.
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, premultipliedAlpha: false });
  const map = new THREE.DataArrayTexture(color, SIZE, SIZE, LAYERS.length);
  Object.assign(map, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, needsUpdate: true });
  const material = (what) => new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { map: { value: map } },
    vertexShader: `in vec4 extra; out vec2 at; out vec3 n; flat out float layer; out float shade;
      void main() { at = uv; n = normal; layer = extra.x; shade = extra.y / 255.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `precision highp sampler2DArray; uniform sampler2DArray map; in vec2 at; in vec3 n; flat in float layer; in float shade; out vec4 color;
      void main() { vec4 c = texture(map, vec3(at, layer)); if (layer < 5.5 && c.a < 0.42) discard;
        color = ${what === 'color' ? 'vec4(c.rgb * sqrt(shade), 1.0)' : 'vec4(normalize(n) * 0.5 + 0.5, 1.0)'}; }`,
  });
  const names = Object.keys(trees);
  const [W, H] = [SIDES * FRAME, RISES.length * FRAME];
  const FINE = 4;
  const cards = { color: new Uint8Array(W * H * 4 * names.length), normal: new Uint8Array(W * H * 4 * names.length) };
  const target = new THREE.WebGLRenderTarget(FRAME * FINE, FRAME * FINE, { generateMipmaps: false });
  names.forEach((name, row) => {
    const near = trees[name].lods[0];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(near.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(near.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(near.uv, 2));
    geometry.setAttribute('extra', new THREE.Float32BufferAttribute(near.extra, 4));
    geometry.setIndex(near.index);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const reach = Math.max(Math.hypot(Math.max(-box.min.x, box.max.x), Math.max(-box.min.z, box.max.z)), 0.1);
    // A ball that holds the whole tree from every side.
    const middle = box.max.y / 2;
    const half = Math.hypot(box.max.y / 2, reach * 0.72) * 1.02;
    Object.assign(trees[name], { tall: box.max.y, reach, middle, half });
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(geometry);
    mesh.frustumCulled = false;
    scene.add(mesh);
    for (const what of ['color', 'normal']) {
      mesh.material = material(what);
      RISES.forEach((rise, j) => {
        for (let i = 0; i < SIDES; i++) {
          const [a, e] = [(i / SIDES) * Math.PI * 2, (rise * Math.PI) / 180];
          const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 200);
          camera.position.set(Math.sin(a) * Math.cos(e) * 60, middle + Math.sin(e) * 60, Math.cos(a) * Math.cos(e) * 60);
          camera.lookAt(0, middle, 0);
          renderer.setRenderTarget(target);
          renderer.setClearColor(0x000000, 0);
          renderer.clear();
          renderer.render(scene, camera);
          const big = new Uint8Array((FRAME * FINE) ** 2 * 4);
          renderer.readRenderTargetPixels(target, 0, 0, FRAME * FINE, FRAME * FINE, big);
          for (let y = 0; y < FRAME; y++) {
            for (let x = 0; x < FRAME; x++) {
              const sum = [0, 0, 0, 0];
              for (let v = 0; v < FINE; v++) for (let u = 0; u < FINE; u++) {
                const k = ((y * FINE + v) * FRAME * FINE + x * FINE + u) * 4;
                if (big[k + 3] < 128) continue;
                for (let c = 0; c < 3; c++) sum[c] += big[k + c];
                sum[3]++;
              }
              const out = ((row * H + j * FRAME + (FRAME - 1 - y)) * W + i * FRAME + x) * 4;
              if (sum[3]) for (let c = 0; c < 3; c++) cards[what][out + c] = sum[c] / sum[3];
              cards[what][out + 3] = (sum[3] / (FINE * FINE)) * 255;
            }
          }
        }
      });
    }
  });
  for (const what of ['color', 'normal']) {
    // Frame by frame, so that colors do not run from one picture into the next.
    for (let row = 0; row < names.length * RISES.length; row++) {
      for (let i = 0; i < SIDES; i++) {
        const frame = new Uint8ClampedArray(FRAME * FRAME * 4);
        for (let y = 0; y < FRAME; y++) frame.set(cards[what].subarray(((row * FRAME + y) * W + i * FRAME) * 4, ((row * FRAME + y) * W + (i + 1) * FRAME) * 4), y * FRAME * 4);
        const all = { data: frame };
        const alpha = frame.slice();
        bleed(all, FRAME);
        for (let k = 3; k < frame.length; k += 4) frame[k] = alpha[k];
        for (let y = 0; y < FRAME; y++) cards[what].set(frame.subarray(y * FRAME * 4, (y + 1) * FRAME * 4), ((row * FRAME + y) * W + i * FRAME) * 4);
      }
    }
  }
  const text = (data) => base64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return {
    layers: LAYERS,
    color: { width: SIZE, height: SIZE * LAYERS.length, data: text(color) },
    cards: { width: W, height: H * names.length, sides: SIDES, rises: RISES, color: text(cards.color), normal: text(cards.normal) },
    trees: Object.fromEntries(names.map((name) => [name, { ...trees[name], lods: trees[name].lods }])),
  };
}
void png;
