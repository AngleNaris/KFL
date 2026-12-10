import { inflateSync } from 'node:zlib';

export const MAX_SOURCE_PIXELS = 4_000_000;
export const LONG_EDGE = 720;
export const UNIFORM_BAND = 'sd<=5&cd<=3%';
export const pixelVersion = (bezelContour) => 'density@1:720/kfl-canny-desktop/m6-' + (bezelContour ? 'aim-bezel' : 'visible-window');
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const unavailable = (reason, sourcePx = null) => ({ basis: 'notMeasured', reason, sourcePx });

function paeth(a, b, c) {
  const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

export function decodePng(bytes, maxPixels = MAX_SOURCE_PIXELS) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return unavailable('invalid-png');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), sourcePx = [width, height];
  if (!width || !height) return unavailable('invalid-png', sourcePx);
  if (width * height > Math.min(MAX_SOURCE_PIXELS, maxPixels)) return unavailable('oversize', sourcePx);
  const bpp = [1, 0, 3, 0, 2, 0, 4][bytes[25]];
  if (bytes[28] !== 0) return unavailable('interlaced', sourcePx);
  if (bytes[24] !== 8 || !bpp || bytes[26] || bytes[27]) return unavailable('unsupported-png', sourcePx);

  const rowBytes = width * bpp, inflatedSize = height * (rowBytes + 1), chunks = [];
  if (bytes.length > inflatedSize + 1_048_576) return unavailable('oversize-png-stream', sourcePx);
  let ended = false, idatClosed = false;
  for (let off = 33; off + 12 <= bytes.length;) {
    const len = bytes.readUInt32BE(off), type = bytes.toString('ascii', off + 4, off + 8);
    const next = off + 12 + len;
    if (next > bytes.length || type === 'IHDR') return unavailable('invalid-png', sourcePx);
    if (type === 'IEND') {
      ended = len === 0 && next === bytes.length;
      break;
    }
    if (type === 'IDAT') {
      if (idatClosed) return unavailable('invalid-png', sourcePx);
      chunks.push(bytes.subarray(off + 8, next - 4));
    } else {
      if (type === 'tRNS' || (type !== 'PLTE' && (bytes[off + 4] & 32) === 0)) return unavailable('unsupported-png', sourcePx);
      if (chunks.length) idatClosed = true;
    }
    off = next;
  }
  if (!ended || !chunks.length) return unavailable('invalid-png', sourcePx);
  let raw;
  try {
    raw = inflateSync(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks), { maxOutputLength: inflatedSize });
  } catch {
    return unavailable('invalid-png-data', sourcePx);
  }
  if (raw.length !== inflatedSize) return unavailable('invalid-png-data', sourcePx);

  const sample = new Uint8Array(rowBytes * height);
  for (let y = 0, si = 0, ri = 0; y < height; y++) {
    const filter = raw[ri++];
    if (filter > 4) return unavailable('invalid-png-filter', sourcePx);
    if (!filter) {
      sample.set(raw.subarray(ri, ri + rowBytes), si);
      si += rowBytes;
      ri += rowBytes;
      continue;
    }
    if (filter === 1 || ((filter === 2 || filter === 4) && y === 0)) {
      const lead = filter === 2 ? rowBytes : bpp;
      sample.set(raw.subarray(ri, ri + lead), si);
      for (let x = lead; x < rowBytes; x++) sample[si + x] = raw[ri + x] + sample[si + x - bpp];
    } else if (filter === 2) {
      for (let x = 0; x < rowBytes; x++) sample[si + x] = raw[ri + x] + sample[si + x - rowBytes];
    } else if (filter === 3) {
      for (let x = 0; x < rowBytes; x++) {
        const a = x >= bpp ? sample[si + x - bpp] : 0;
        const b = y ? sample[si + x - rowBytes] : 0;
        sample[si + x] = raw[ri + x] + ((a + b) >> 1);
      }
    } else {
      for (let x = 0; x < bpp; x++) sample[si + x] = raw[ri + x] + sample[si + x - rowBytes];
      for (let x = bpp; x < rowBytes; x++) {
        const i = si + x;
        sample[i] = raw[ri + x] + paeth(sample[i - bpp], sample[i - rowBytes], sample[i - rowBytes - bpp]);
      }
    }
    si += rowBytes;
    ri += rowBytes;
  }
  return { basis: 'measured', sourcePx, width, height, bpp, sample };
}

// Exact partition into integer source boxes on shrink; repeat nearest samples on enlargement.
export function normalize({ width: sw, height: sh, bpp, sample }, longEdge = LONG_EDGE) {
  const width = Math.max(1, Math.round(sw * longEdge / Math.max(sw, sh)));
  const height = Math.max(1, Math.round(sh * longEdge / Math.max(sw, sh)));
  const rgb = new Uint8Array(width * height * 3);
  if (sw === width && sh === height && bpp === 3) return { width, height, rgb: sample, alphaCompositedShare: 0 };
  const gray = bpp <= 2, alpha = bpp === 2 || bpp === 4;
  const xs = Array.from({ length: width + 1 }, (_, x) => Math.floor(x * sw / width));
  let transparent = 0;
  // Count source pixels once even when a small source is upsampled.
  if (alpha) for (let i = bpp - 1; i < sample.length; i += bpp) transparent += Number(sample[i] !== 255);
  for (let y = 0, j = 0; y < height; y++) {
    const y0 = Math.floor(y * sh / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / height));
    for (let x = 0; x < width; x++) {
      const x0 = xs[x], x1 = Math.max(x0 + 1, xs[x + 1]);
      let r = 0, g = 0, b = 0, white = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let i = (yy * sw + x0) * bpp, end = (yy * sw + x1) * bpp; i < end; i += bpp) {
          const a = alpha ? sample[i + bpp - 1] / 255 : 1;
          white += (1 - a) * 255;
          r += sample[i] * a;
          g += sample[i + (gray ? 0 : 1)] * a;
          b += sample[i + (gray ? 0 : 2)] * a;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      rgb[j++] = Math.round((r + white) / n);
      rgb[j++] = Math.round((g + white) / n);
      rgb[j++] = Math.round((b + white) / n);
    }
  }
  return { width, height, rgb, alphaCompositedShare: transparent / (sw * sh) };
}

const gaussian = Array.from({ length: 13 }, (_, i) => Math.exp(-((i - 6) ** 2) / 8));
const totalWeight = gaussian.reduce((s, w) => s + w, 0);
const gaussianWeight = gaussian.map(w => w / totalWeight);
function reflect(i, n) {
  if (n < 2) return 0;
  while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i;
  return i;
}

export function canny(l, w, h, low = 28.05, high = 68.85) {
  const n = w * h, work = new Float32Array(n), blur = new Uint8Array(n);
  const edges = new Uint8Array(n);
  if (w < 3 || h < 3) return edges;
  const gx = new Int16Array(n), gy = new Int16Array(n), mag = new Uint16Array(n);
  const xIdx = Array.from({ length: w }, (_, x) => gaussianWeight.map((_, k) => reflect(x + k - 6, w)));
  for (let y = 0, row = 0; y < h; y++, row += w) for (let x = 0; x < w; x++) {
    let sum = 0;
    const indexes = xIdx[x];
    for (let k = 0; k < 13; k++) sum += l[row + indexes[k]] * gaussianWeight[k];
    work[row + x] = sum;
  }
  for (let y = 0; y < h; y++) {
    const offsets = gaussianWeight.map((_, k) => reflect(y + k - 6, h) * w);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = 0; k < 13; k++) sum += work[offsets[k] + x] * gaussianWeight[k];
      blur[y * w + x] = Math.round(sum);
    }
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = blur[i - w + 1] + 2 * blur[i + 1] + blur[i + w + 1] - blur[i - w - 1] - 2 * blur[i - 1] - blur[i + w - 1];
    gy[i] = blur[i + w - 1] + 2 * blur[i + w] + blur[i + w + 1] - blur[i - w - 1] - 2 * blur[i - w] - blur[i - w + 1];
    mag[i] = Math.abs(gx[i]) + Math.abs(gy[i]);
  }
  const stack = new Int32Array(n);
  let count = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, m = mag[i];
    if (m <= low) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]), t = ax * 0.414213562373095;
    const d = ay < t ? 1 : ay > t + 2 * ax ? w : w + (gx[i] * gy[i] < 0 ? -1 : 1);
    if (m <= mag[i - d] || (d === 1 || d === w ? m < mag[i + d] : m <= mag[i + d])) continue;
    edges[i] = m > high ? 2 : 1;
    if (edges[i] === 2) stack[count++] = i;
  }
  while (count) {
    const i = stack[--count];
    for (let y = -w; y <= w; y += w) for (let x = -1; x <= 1; x++) {
      const j = i + y + x;
      if (edges[j] === 1) { edges[j] = 2; stack[count++] = j; }
    }
  }
  for (let i = 0; i < n; i++) edges[i] = Number(edges[i] === 2);
  return edges;
}

export function contourMask(rgb, w, h) {
  const mask = new Uint8Array(w * h);
  const differs = (a, b) => {
    if (mask[b]) return false;
    a *= 3;
    b *= 3;
    return Math.abs(rgb[a] - rgb[b]) > 50 || Math.abs(rgb[a + 1] - rgb[b + 1]) > 50 || Math.abs(rgb[a + 2] - rgb[b + 2]) > 50;
  };
  for (let x = 0; x < w; x++) for (let y = 0, i = x; y < h; y++, i += w) {
    if ((y > 0 && differs(i, i - w)) || (x + 1 < w && differs(i, i + 1)) ||
        (y + 1 < h && differs(i, i + w)) || (x > 0 && differs(i, i - 1))) mask[i] = 1;
  }
  return mask;
}

export function congestion(mask, w, h, bezelContour = false) {
  const has = (i, step, distance) => {
    if (bezelContour && distance < 20) return true;
    for (let d = Math.min(20, distance); d > 0; d--) {
      i += step;
      if (mask[i]) return true;
    }
    return false;
  };
  let total = 0, crowded = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (mask[i]) {
    total++;
    if (has(i, -w, y) && has(i, 1, w - 1 - x) && has(i, w, h - 1 - y) && has(i, -1, x)) crowded++;
  }
  return total ? crowded / total : 0;
}

// AIM publishes rounded four-decimal bins. The label never enters the gate.
export function referenceBand(value, metric) {
  const [sparse, fair] = metric === 'm6' ? [6033, 7112] : [296, 494];
  const n = Math.round(value * 10_000);
  return n <= sparse ? 'good' : n <= fair ? 'fair' : 'bad';
}

function percentile(hist, n, q) {
  let count = 0;
  for (let i = 0; i < hist.length; i++) {
    count += hist[i];
    if (count >= Math.ceil(n * q)) return i;
  }
}

export function measurePixels(bytes, { bezelContour = false, maxPixels = MAX_SOURCE_PIXELS } = {}) {
  const decoded = decodePng(bytes, maxPixels);
  if (decoded.basis !== 'measured') return decoded;
  const { width: w, height: h, rgb, alphaCompositedShare } = normalize(decoded);
  const n = w * h, light = new Uint8Array(n), gray = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const r = rgb[j], g = rgb[j + 1], b = rgb[j + 2];
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    light[i] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist[light[i]]++;
  }
  const edges = canny(gray, w, h), tiles = [];
  let uniform = 0, edgeCount = 0, dark = 0, residual = 0, residualCount = 0;
  for (let i = 0; i < 32; i++) dark += hist[i];
  // Mean cross-Laplacian magnitude on non-Canny pixels catches texture that the blur removes.
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (edges[i] || edges[i - 1] || edges[i + 1] || edges[i - w] || edges[i + w]) continue;
    residual += Math.abs(light[i] - (light[i - 1] + light[i + 1] + light[i - w] + light[i + w]) / 4);
    residualCount++;
  }
  for (let y = 0; y < h; y += 24) for (let x = 0; x < w; x += 24) {
    const x1 = Math.min(w, x + 24), y1 = Math.min(h, y + 24), area = (x1 - x) * (y1 - y);
    let count = 0, sum = 0, squared = 0;
    for (let yy = y; yy < y1; yy++) for (let xx = x; xx < x1; xx++) {
      const i = yy * w + xx, l = light[i];
      count += edges[i];
      sum += l;
      squared += l * l;
    }
    const cd = count / area;
    edgeCount += count;
    if (squared / area - (sum / area) ** 2 <= 25 && cd <= 0.03) uniform += area;
    tiles.push({ x, y, width: x1 - x, height: y1 - y, cd, area });
  }
  tiles.sort((a, b) => a.cd - b.cd);
  let cumulative = 0;
  const hotP90 = tiles.find(t => (cumulative += t.area) >= n * 0.9).cd;
  const contourDensity = edgeCount / n;
  const contourCongestion = congestion(contourMask(rgb, w, h), w, h, bezelContour);
  return {
    basis: 'measured', sourcePx: decoded.sourcePx, normalizedPx: [w, h], algoVersion: pixelVersion(bezelContour),
    contourDensity, contourDensityBand: referenceBand(contourDensity, 'm4'),
    contourCongestion, contourCongestionBand: bezelContour ? referenceBand(contourCongestion, 'm6') : null,
    bezelContour, hotP90, uniformShare: uniform / n, uniformBand: UNIFORM_BAND,
    hotspots: tiles.filter(t => t.cd > 0).slice(-3).reverse().map(({ area, ...t }) => t),
    contrastProxy: { lRange: percentile(hist, n, 0.95) - percentile(hist, n, 0.05), darkShare: dark / n, alphaCompositedShare },
    fineTexture: residualCount ? residual / residualCount : null,
  };
}
