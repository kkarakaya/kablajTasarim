// Sayfa bağımsız çizim listesi (mm). Önizleme SVG'si ve PDF aynı listeden üretilir.

export type Prim =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; dash?: number[]; c?: string }
  | { t: 'rect'; x: number; y: number; w: number; h: number; lw?: number; stroke?: string; fill?: string; dash?: number[] }
  | { t: 'circle'; cx: number; cy: number; r: number; lw?: number; stroke?: string; fill?: string }
  | { t: 'text'; x: number; y: number; s: string; pt: number; bold?: boolean; anchor?: 'start' | 'middle' | 'end'; c?: string; ref?: string; /** 90: metin aşağıdan yukarı okunur (saat yönü tersine döndürülmüş) */ rot?: 90 }
  | { t: 'poly'; pts: [number, number][]; lw: number; stroke?: string; fill?: string; closed?: boolean; dash?: number[] }
  | { t: 'image'; x: number; y: number; w: number; h: number; dataUrl: string }
  /** PDF dosyasının ilk sayfası. PDF çıktısında vektör olarak gömülür; SVG önizlemede yer tutucu çerçeve çizilir. */
  | { t: 'pdf'; x: number; y: number; w: number; h: number; data: string; name: string };

export interface RefRect { x: number; y: number; w: number; h: number }
export interface Page { wMm: number; hMm: number; prims: Prim[]; title: string; refs: Record<string, RefRect[]> }

/** metin genişliği (mm) */
export type MeasureMm = (text: string, pt: number, bold?: boolean) => number;

export const PT_TO_MM = 25.4 / 72;
export const PAPER = { A3: { w: 420, h: 297 }, A4: { w: 297, h: 210 } } as const;
export type PaperSize = keyof typeof PAPER;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function pageToSvg(pg: Page, opts: { fontFace?: string; highlight?: string[] } = {}): string {
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pg.wMm} ${pg.hMm}" width="${pg.wMm}mm" height="${pg.hMm}mm" font-family="Noto Sans, sans-serif">`);
  if (opts.fontFace) out.push(`<style>${opts.fontFace}</style>`);
  out.push(`<rect x="0" y="0" width="${pg.wMm}" height="${pg.hMm}" fill="#fff"/>`);
  const hl = new Set(opts.highlight ?? []);
  for (const [ref, rs] of Object.entries(pg.refs)) if (hl.has(ref)) for (const r of rs) out.push(`<rect x="${r.x - 0.6}" y="${r.y - 0.6}" width="${r.w + 1.2}" height="${r.h + 1.2}" fill="#FFE58A" stroke="#2459D3" stroke-width="0.35" rx="0.8"/>`);
  for (const p of pg.prims) {
    switch (p.t) {
      case 'line': out.push(`<line x1="${f(p.x1)}" y1="${f(p.y1)}" x2="${f(p.x2)}" y2="${f(p.y2)}" stroke="${p.c ?? '#000'}" stroke-width="${p.w}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}"` : ''}/>`); break;
      case 'rect': out.push(`<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" fill="${p.fill ?? 'none'}" stroke="${p.stroke ?? (p.fill ? 'none' : '#000')}" stroke-width="${p.lw ?? 0.25}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}"` : ''}/>`); break;
      case 'circle': out.push(`<circle cx="${f(p.cx)}" cy="${f(p.cy)}" r="${f(p.r)}" fill="${p.fill ?? 'none'}" stroke="${p.stroke ?? (p.fill && !(p.lw ?? 0) ? 'none' : '#000')}" stroke-width="${p.lw ?? 0.25}"/>`); break;
      case 'text': out.push(`<text x="${f(p.x)}" y="${f(p.y)}" font-size="${f(p.pt * PT_TO_MM)}" ${p.bold ? 'font-weight="700" ' : ''}text-anchor="${p.anchor === 'middle' ? 'middle' : p.anchor === 'end' ? 'end' : 'start'}"${p.rot ? ` transform="rotate(-90 ${f(p.x)} ${f(p.y)})"` : ''} fill="${p.c ?? '#000'}"${p.ref ? ` data-ref="${esc(p.ref)}"` : ''}>${esc(p.s)}</text>`); break;
      case 'poly': out.push(`<${p.closed ? 'polygon' : 'polyline'} points="${p.pts.map(([x, y]) => f(x) + ',' + f(y)).join(' ')}" fill="${p.fill ?? 'none'}" stroke="${p.stroke ?? '#000'}" stroke-width="${p.lw}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}"` : ''}/>`); break;
      case 'image': out.push(`<image x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" href="${p.dataUrl}" preserveAspectRatio="xMidYMid meet"/>`); break;
      case 'pdf': {
        const fs = f(8 * PT_TO_MM), cx = f(p.x + p.w / 2), cy = p.y + p.h / 2;
        out.push(`<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" fill="none" stroke="#555555" stroke-width="0.25" stroke-dasharray="1.5 1"/>`);
        out.push(`<text x="${cx}" y="${f(cy - 1)}" font-size="${fs}" text-anchor="middle" fill="#555555">PDF görünüm: ${esc(p.name)}</text>`);
        out.push(`<text x="${cx}" y="${f(cy + 3)}" font-size="${fs}" text-anchor="middle" fill="#555555">PDF çıktısında gömülür</text>`);
        break;
      }
    }
  }
  out.push('</svg>');
  return out.join('');
}
const f = (n: number) => (Math.round(n * 100) / 100).toString();
