import { describe, expect, it } from 'vitest';
import { clampView, fitView, MAX_SCALE, pinOffset, toFraction, zoomAt } from './mapMath';

const vp = { w: 800, h: 600 };
const img = { w: 1600, h: 800 };

describe('map pan and zoom', () => {
  it('fits and centres the picture', () => {
    expect(fitView(vp, img)).toEqual({ scale: 0.5, tx: 0, ty: 100 });
  });

  it('places pins at x*width, y*height scaled by zoom', () => {
    expect(pinOffset({ x: 0.25, y: 0.5 }, { scale: 0.5, tx: 0, ty: 0 }, img)).toEqual({ left: 200, top: 200 });
    expect(pinOffset({ x: 0.25, y: 0.5 }, { scale: 2, tx: -50, ty: 9 }, img)).toEqual({ left: 800, top: 800 });
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const v = fitView(vp, img);
    const before = toFraction(300, 250, v, img)!;
    const after = toFraction(300, 250, zoomAt(v, 2, 300, 250, vp, img), img)!;
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
  });

  it('limits zoom and stops the picture being panned out of sight', () => {
    expect(zoomAt(fitView(vp, img), 1000, 0, 0, vp, img).scale).toBe(MAX_SCALE);
    const lost = clampView({ scale: 0.5, tx: 5000, ty: -5000 }, vp, img);
    expect(lost.tx).toBeLessThan(vp.w);
    expect(lost.ty + img.h * lost.scale).toBeGreaterThan(0);
  });

  it('turns a tap into picture fractions, and ignores taps off the picture', () => {
    const v = { scale: 0.5, tx: 0, ty: 100 };
    expect(toFraction(400, 300, v, img)).toEqual({ x: 0.5, y: 0.5 });
    expect(toFraction(400, 50, v, img)).toBeNull();
  });
});
