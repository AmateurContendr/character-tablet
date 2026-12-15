import { useEffect, useRef, useState } from 'react';

/** A deterministic tilt per piece, so the pile looks scattered but doesn't jump around between visits. */
function tilt(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 41) - 20); // -20..20 degrees
}

/**
 * One shard on its own: the layer image is a full canvas with the piece somewhere on it, so it is cropped to the
 * piece's visible (non-transparent) pixels before showing it.
 */
function LooseShard({ src, label, id }: { src: string; label: string; id: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      const scratch = document.createElement('canvas');
      scratch.width = w; scratch.height = h;
      const ctx = scratch.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
        if (data[(y * w + x) * 4 + 3]! > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; }
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      const out = ref.current;
      if (!out) return;
      out.width = cw; out.height = ch;
      out.getContext('2d')?.drawImage(img, x0, y0, cw, ch, 0, 0, cw, ch);
      setReady(true);
    };
    img.src = src;
  }, [src]);
  return (
    <li className="flex flex-col items-center justify-end gap-2">
      <canvas ref={ref} role="img" aria-label={label} className={`max-h-40 max-w-full drop-shadow-[0_6px_10px_rgba(0,0,0,0.6)] transition-opacity duration-500 ${ready ? 'opacity-100' : 'opacity-0'}`}
        style={{ transform: `rotate(${tilt(id)}deg)` }} />
      <span className="text-sm font-semibold text-[#f3efe6]">{label}</span>
    </li>
  );
}

/** The scrambled view: the shards the party holds, loose and unnumbered, with no outline of the whole. */
export function LooseShards({ pieces }: { pieces: { id: string; label: string; image_url?: string }[] }) {
  const shown = pieces.filter((p) => p.image_url);
  if (!shown.length) return <p className="py-10 text-center text-[#f3efe6]">No shards recovered yet.</p>;
  return (
    <ul className="grid grid-cols-2 gap-6 py-4 sm:grid-cols-3">
      {shown.map((p) => <LooseShard key={p.id} id={p.id} src={p.image_url!} label={p.label} />)}
    </ul>
  );
}
