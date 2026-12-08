// Photo edits for the customizer: quarter-turn rotate, mirror, straighten
// (tilt), fit/fill, brightness, contrast, saturation, one-tap filters and
// auto-enhance. Everything runs on the customer's device with plain canvas
// pixel work, so it behaves the same on every phone browser (no reliance on
// canvas `filter`, which older iPhones don't support).

export type FilterId = 'none' | 'bw' | 'vintage' | 'warm' | 'cool' | 'vivid';

export interface PhotoEdits {
  /** Quarter turns, clockwise. */
  rotate: 0 | 90 | 180 | 270;
  /** Mirror left to right. */
  flip: boolean;
  /** Straighten: small turn in degrees (also set by two-finger rotate). */
  tilt: number;
  /** Show the whole photo inside the spot instead of filling it. */
  fit: boolean;
  /** -50 … 50 */
  brightness: number;
  /** -50 … 50 */
  contrast: number;
  /** -100 … 100 */
  saturation: number;
  filter: FilterId;
}

export const NO_EDITS: PhotoEdits = { rotate: 0, flip: false, tilt: 0, fit: false, brightness: 0, contrast: 0, saturation: 0, filter: 'none' };

export const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'none', label: 'Original' },
  { id: 'bw', label: 'Black & White' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'vivid', label: 'Vivid' },
];

export const TILT_LIMIT = 30;

const colourEdited = (e: PhotoEdits) => e.brightness !== 0 || e.contrast !== 0 || e.saturation !== 0 || e.filter !== 'none';

/** Identifies the pixels an edit produces (geometry handled at draw time is left out). */
export const editKey = (e: PhotoEdits) => `${e.rotate}|${e.flip ? 1 : 0}|${e.brightness}|${e.contrast}|${e.saturation}|${e.filter}`;

export const sizeOf = (src: CanvasImageSource) =>
  src instanceof HTMLImageElement
    ? { w: src.naturalWidth, h: src.naturalHeight }
    : { w: (src as HTMLCanvasElement).width, h: (src as HTMLCanvasElement).height };

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Applies quarter turns, mirror and colour edits; returns the source itself when there is nothing to do. */
export function renderEdited(src: CanvasImageSource, e: PhotoEdits, maxSide = Infinity): CanvasImageSource {
  const { w: sw, h: sh } = sizeOf(src);
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  if (e.rotate === 0 && !e.flip && !colourEdited(e) && k === 1) return src;
  const w = Math.round(sw * k);
  const h = Math.round(sh * k);
  const turned = e.rotate === 90 || e.rotate === 270;
  const out = document.createElement('canvas');
  out.width = turned ? h : w;
  out.height = turned ? w : h;
  const ctx = out.getContext('2d', { willReadFrequently: colourEdited(e) });
  if (!ctx) return src;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((e.rotate * Math.PI) / 180);
  if (e.flip) ctx.scale(-1, 1);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  if (colourEdited(e)) applyColour(ctx, out.width, out.height, e);
  return out;
}

function applyColour(ctx: CanvasRenderingContext2D, w: number, h: number, e: PhotoEdits) {
  let bright = 1 + e.brightness / 100;
  let contrast = (100 + e.contrast) / 100;
  let sat = 1 + e.saturation / 100;
  let rMul = 1;
  let bMul = 1;
  let sepia = 0;
  switch (e.filter) {
    case 'bw': sat = 0; contrast *= 1.06; break;
    case 'vintage': sepia = 0.8; contrast *= 0.94; bright *= 1.03; break;
    case 'warm': rMul = 1.08; bMul = 0.9; break;
    case 'cool': rMul = 0.92; bMul = 1.08; break;
    case 'vivid': sat *= 1.35; contrast *= 1.1; break;
  }
  // Brightness, tint and contrast per channel through lookup tables.
  const lut = (mul: number) => {
    const t = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) t[v] = clamp255((v * bright * mul - 128) * contrast + 128);
    return t;
  };
  const lr = lut(rMul);
  const lg = lut(1);
  const lb = lut(bMul);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = lr[d[i]];
    let g = lg[d[i + 1]];
    let b = lb[d[i + 2]];
    if (sat !== 1) {
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      r = y + (r - y) * sat;
      g = y + (g - y) * sat;
      b = y + (b - y) * sat;
    }
    if (sepia) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r = r + (sr - r) * sepia;
      g = g + (sg - g) * sepia;
      b = b + (sb - b) * sepia;
    }
    d[i] = clamp255(r);
    d[i + 1] = clamp255(g);
    d[i + 2] = clamp255(b);
  }
  ctx.putImageData(img, 0, 0);
}

/** One-tap enhance: brightens a dark photo a little and adds some contrast and colour. */
export function autoEnhance(src: CanvasImageSource): Pick<PhotoEdits, 'brightness' | 'contrast' | 'saturation'> {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { brightness: 5, contrast: 10, saturation: 15 };
  ctx.drawImage(src, 0, 0, 64, 64);
  const d = ctx.getImageData(0, 0, 64, 64).data;
  let sum = 0;
  let sq = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    sum += y;
    sq += y * y;
  }
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  const brightness = Math.round(Math.max(-15, Math.min(25, ((128 - mean) / 128) * 35)));
  const contrast = sd < 45 ? 16 : sd < 60 ? 10 : 4;
  return { brightness, contrast, saturation: 15 };
}

/** Scale that draws a `w`×`h` photo, tilted by `tiltDeg`, over a spot `rw`×`rh`. */
export function photoScale(w: number, h: number, rw: number, rh: number, e: Pick<PhotoEdits, 'tilt' | 'fit'>, zoom: number) {
  if (e.fit) return Math.min(rw / w, rh / h) * zoom;
  const t = (Math.abs(e.tilt) * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  // Large enough that the tilted photo still covers the whole spot.
  return Math.max((rw * c + rh * s) / w, (rw * s + rh * c) / h) * zoom;
}

/** Plain-words list of a photo's edits, for the order message. Empty when untouched. */
export function describeEdits(e: PhotoEdits): string[] {
  const out: string[] = [];
  if (e.rotate === 90) out.push('rotated right');
  if (e.rotate === 180) out.push('turned upside down');
  if (e.rotate === 270) out.push('rotated left');
  if (e.flip) out.push('mirrored');
  if (e.tilt) out.push(`straightened ${e.tilt > 0 ? '+' : ''}${Math.round(e.tilt)}°`);
  if (e.fit) out.push('whole photo shown (fit)');
  if (e.filter !== 'none') out.push(FILTERS.find((f) => f.id === e.filter)!.label);
  const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`;
  if (e.brightness) out.push(`brightness ${signed(e.brightness)}`);
  if (e.contrast) out.push(`contrast ${signed(e.contrast)}`);
  if (e.saturation) out.push(`saturation ${signed(e.saturation)}`);
  return out;
}
