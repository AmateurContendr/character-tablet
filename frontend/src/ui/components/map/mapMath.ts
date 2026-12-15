/** Pan and zoom math for the map viewer. Pure functions, so they are unit-tested (mapMath.test.ts). */

/** scale = screen pixels per picture pixel; tx/ty = where the picture's top-left corner sits in the viewport. */
export interface View { scale: number; tx: number; ty: number }
export interface Size { w: number; h: number }

export const MAX_SCALE = 4;

/** The scale that fits the whole picture in the viewport. */
export function fitScale(vp: Size, img: Size): number {
  if (!vp.w || !vp.h || !img.w || !img.h) return 1;
  return Math.min(vp.w / img.w, vp.h / img.h);
}

/** The whole picture, centred. */
export function fitView(vp: Size, img: Size): View {
  const scale = fitScale(vp, img);
  return { scale, tx: (vp.w - img.w * scale) / 2, ty: (vp.h - img.h * scale) / 2 };
}

export function minScale(vp: Size, img: Size): number {
  return Math.min(fitScale(vp, img), 1) * 0.75;
}

/** Keep at least a quarter of the viewport covered by the picture, so it can't be panned away and lost. */
export function clampView(v: View, vp: Size, img: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(minScale(vp, img), v.scale));
  const w = img.w * scale;
  const h = img.h * scale;
  const keepX = Math.min(w, vp.w) / 4;
  const keepY = Math.min(h, vp.h) / 4;
  const tx = Math.min(vp.w - keepX, Math.max(keepX - w, v.tx));
  const ty = Math.min(vp.h - keepY, Math.max(keepY - h, v.ty));
  return { scale, tx, ty };
}

/** Zoom by `factor` keeping the viewport point (px, py) over the same spot of the picture. */
export function zoomAt(v: View, factor: number, px: number, py: number, vp: Size, img: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(minScale(vp, img), v.scale * factor));
  const k = scale / v.scale;
  return clampView({ scale, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k }, vp, img);
}

/** The picture fraction (0-1, origin top-left) under a viewport point, or null when the point is off the picture. */
export function toFraction(px: number, py: number, v: View, img: Size): { x: number; y: number } | null {
  const x = (px - v.tx) / (img.w * v.scale);
  const y = (py - v.ty) / (img.h * v.scale);
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.round(x * 1e5) / 1e5, y: Math.round(y * 1e5) / 1e5 };
}

/** Where a pin goes on the stage: x * width and y * height of the picture, at the current zoom. */
export function pinOffset(pin: { x: number; y: number }, v: View, img: Size): { left: number; top: number } {
  return { left: pin.x * img.w * v.scale, top: pin.y * img.h * v.scale };
}
