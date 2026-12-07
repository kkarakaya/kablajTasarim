import { SignalKind } from '../model/types';
import { approxMeasure, Scene, SplicePoint, VIEW_LABEL } from '../route/schematic';
import { Page, PAPER, PaperSize, Prim } from './display';

/** Hat türü renk kodları. Hatlar daima düz (kesiksiz) çizilir; tür yalnız renk ve kalınlıkla ayrışır (lejant). */
export const KIND_STYLE: Record<SignalKind, { c: string; w: number; tag: string }> = {
  comm: { c: '#2459D3', w: 2, tag: 'H' },
  power: { c: '#985000', w: 3.2, tag: 'G' },
  ground: { c: '#126548', w: 2, tag: 'T' },
  discrete: { c: '#6941AB', w: 2, tag: 'A' },
  shield: { c: '#526178', w: 1.6, tag: 'E' },
  analog: { c: '#0E7490', w: 2, tag: 'AN' },
  unknown: { c: '#9D174D', w: 1.6, tag: '?' },
};

/** Düğüm noktası yarıçapı: bağlı en kalın hattan belirgin biçimde kalın, küçük nokta */
export function nodeDotR(s: Scene, sp: SplicePoint): number {
  let w = 0;
  for (const e of s.edges) if (e.from.spliceId === sp.spliceId || e.to.spliceId === sp.spliceId) w = Math.max(w, e.width ?? KIND_STYLE[e.kind].w);
  return Math.round((Math.max(w, 2) / 2 + 2.5) * 2) / 2;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface SvgOpts { forExport?: boolean; fontFace?: string; title?: string; showPins?: boolean; inner?: boolean }

/** Sahneyi SVG'ye çevirir. Uygulama ve dışa aktarım aynı geometriyi kullanır; dışa aktarımda UI süsleri yok. */
export function sceneToSvg(s: Scene, o: SvgOpts = {}): string {
  const b = s.bounds;
  const titleH = o.forExport && o.title ? 36 : 0;
  const legendH = o.forExport ? 30 + Math.ceil(s.markers.length / 3) * 18 + (s.unrouted.length ? 18 : 0) : 0;
  const vb = `${b.x} ${b.y - titleH} ${b.w} ${b.h + titleH + legendH}`;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${o.forExport ? ` width="${b.w}" height="${b.h + titleH + legendH}"` : ''} font-family="Noto Sans, sans-serif" class="scene">`);
  if (o.fontFace) out.push(`<style>${o.fontFace}</style>`);
  if (o.forExport) out.push(`<rect x="${b.x}" y="${b.y - titleH}" width="${b.w}" height="${b.h + titleH + legendH}" fill="#FFFFFF"/>`);
  if (titleH) out.push(`<text x="${b.x + 16}" y="${b.y - 12}" font-size="18" font-weight="700" fill="#182230">${esc(o.title!)}</text>`);
  // Hatlar: önce halo (kesişimde boşluk), sonra çizgi
  const markerDefs = new Set<string>();
  for (const e of s.edges) {
    const st0 = KIND_STYLE[e.kind];
    const st = e.color ? { c: e.color, w: e.width ?? 3, tag: '' } : st0;
    const pts = e.points.map((q) => `${q.x},${q.y}`).join(' ');
    const hl = `data-edge="${esc(e.id)}"`;
    if (e.arrow) markerDefs.add(st.c);
    const arrowAttr = e.arrow ? ` marker-end="url(#arr${st.c.slice(1)})"${e.arrow === 'both' ? ` marker-start="url(#arrs${st.c.slice(1)})"` : ''}` : '';
    out.push(`<g class="edge${e.ok ? '' : ' unrouted'}" ${hl}>`);
    if (!o.forExport) out.push(`<polyline points="${pts}" fill="none" stroke="transparent" stroke-width="12" class="hit"/>`);
    out.push(`<polyline points="${pts}" fill="none" stroke="${o.forExport ? '#FFFFFF' : 'var(--canvas,#FBFCFE)'}" stroke-width="${st.w + 4}" class="halo"/>`);
    out.push(`<polyline points="${pts}" fill="none" stroke="${e.ok ? st.c : '#A61B2B'}" stroke-width="${st.w}" stroke-linejoin="round" class="line"${arrowAttr}/>`);
    out.push('</g>');
  }
  if (markerDefs.size) {
    out.push('<defs>');
    for (const c of markerDefs) {
      out.push(`<marker id="arr${c.slice(1)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>`);
      out.push(`<marker id="arrs${c.slice(1)}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10,0 L0,5 L10,10 z" fill="${c}"/></marker>`);
    }
    out.push('</defs>');
  }
  // Kartlar
  for (const c of s.cards) {
    out.push(`<g class="card" data-unit="${c.unitId}">`);
    out.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="10" fill="#FFFFFF" stroke="#B9C6D6" stroke-width="1.2" class="card-bg"/>`);
    if (s.compact) {
      // Connector'lar gizli: etiket ve ad kartın ortasında (yatay ve dikey); portlar kart kenarında kalır
      const tagW = approxMeasure(c.tag, 16, true) + 8;
      const nameChars = Math.max(0, Math.floor((c.w - 24 - tagW) / 7.4));
      const name = nameChars >= 4 ? trunc(c.name, nameChars) : '';
      const totalW = tagW + (name ? approxMeasure(name, 14) : -8);
      const x0 = c.x + Math.max(10, (c.w - totalW) / 2), ty = c.y + c.h / 2 + 6;
      out.push(`<text x="${x0}" y="${ty}" font-size="16" font-weight="700" fill="#182230">${esc(c.tag)}</text>`);
      if (name) out.push(`<text x="${x0 + tagW}" y="${ty}" font-size="14" fill="#182230">${esc(name)}</text>`);
      for (const r of c.rows) for (const pt of r.ports) out.push(`<rect x="${pt.x - 3}" y="${pt.y - 3}" width="6" height="6" fill="#182230" data-port="${esc(pt.edgeId)}"/>`);
      out.push('</g>');
      continue;
    }
    out.push(`<text x="${c.x + 14}" y="${c.y + 24}" font-size="17" font-weight="700" fill="#182230">${esc(c.tag)}</text>`);
    const tagW = approxMeasure(c.tag, 17, true) + 8;
    const nameChars = Math.max(6, Math.floor((c.w - 28 - tagW) / 7.4));
    out.push(`<text x="${c.x + 14 + tagW}" y="${c.y + 24}" font-size="14" fill="#182230">${esc(trunc(c.name, nameChars))}</text>`);
    if (c.sub) out.push(`<text x="${c.x + 14}" y="${c.y + 42}" font-size="12" fill="#4B5D72">${esc(trunc(c.sub, 32))}</text>`);
    for (const r of c.rows) {
      out.push(`<g class="conn" data-conn="${r.connectorId}">`);
      out.push(`<rect x="${c.x + 6}" y="${r.y + 2}" width="${c.w - 12}" height="${r.h - 4}" rx="6" fill="#F3F6FA" stroke="#D8E0E9" class="conn-bg"/>`);
      out.push(`<text x="${c.x + 16}" y="${r.y + r.h / 2 + 5}" font-size="14" font-weight="700" fill="#182230">${esc(r.label)}</text>`);
      if (r.part) out.push(`<text x="${c.x + 56}" y="${r.y + r.h / 2 + 5}" font-size="12" fill="#4B5D72">${esc(trunc(r.part, 19))}</text>`);
      if (r.mate && r.mate !== 'ok' && r.mate !== 'unknown') { const mc = r.mate === 'bad' ? '#A61B2B' : '#C27C00'; out.push(`<g class="mate ${r.mate}"><rect x="${c.x + 6}" y="${r.y + 2}" width="4" height="${r.h - 4}" rx="2" fill="${mc}"/><circle cx="${c.x + c.w - 44}" cy="${r.y + r.h / 2}" r="6" fill="${mc}"/><text x="${c.x + c.w - 44}" y="${r.y + r.h / 2 + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${r.mate === 'bad' ? '×' : '!'}</text><title>${esc(r.mateText ?? '')}</title></g>`); }
      for (const pt of r.ports) out.push(`<rect x="${pt.x - 3}" y="${pt.y - 3}" width="6" height="6" fill="#182230" data-port="${esc(pt.edgeId)}"/>`);
      if (!o.forExport) out.push(`<g class="handle" data-handle="${r.connectorId}"><circle cx="${c.x + c.w - 22}" cy="${r.y + r.h / 2}" r="8" fill="#FFFFFF" stroke="#2459D3" stroke-width="1.5"/><path d="M${c.x + c.w - 26} ${r.y + r.h / 2}h8m-4 -4v8" stroke="#2459D3" stroke-width="1.6"/><title>Sürükleyerek başka bir connector’a bağla</title></g>`);
      out.push('</g>');
    }
    out.push('</g>');
  }
  // Splice / hub: hattın üstünde tek kalın nokta (çubuk ve halka yok). Ortak gövdeden ayrılan dallarda aynı nokta.
  for (const sp of s.splices) {
    const r = nodeDotR(s, sp);
    const fill = sp.kind === 'hub' ? sp.color ?? '#182230' : '#182230';
    const dots = [{ x: sp.x, y: sp.y }, ...(sp.dots ?? [])].map((q) => `<circle cx="${q.x}" cy="${q.y}" r="${r}" fill="${fill}"/>`).join('');
    const hit = o.forExport ? '' : `<circle cx="${sp.x}" cy="${sp.y}" r="${r + 6}" fill="transparent" class="hit"/>`;
    const halo = o.forExport ? '#FFFFFF' : 'var(--canvas,#FBFCFE)';
    if (sp.kind === 'hub') {
      // Kablaj ayrılma noktası; kablaj adı kutu değil, noktanın üstünde etiket
      out.push(`<g class="hub" data-hub="${sp.harnessId}" data-node="${esc(sp.spliceId)}">${hit}${dots}<text x="${sp.x}" y="${sp.y - r - 8}" text-anchor="middle" font-size="13" font-weight="700" fill="${sp.color}" stroke="${halo}" stroke-width="4" paint-order="stroke" stroke-linejoin="round">${esc(sp.code)}</text><title>${esc(`${sp.code} · ${sp.label ?? ''} · ${sp.wires ?? 0} hat`)}</title></g>`);
      continue;
    }
    out.push(`<g class="splice" data-splice="${sp.spliceId}" data-node="${sp.spliceId}">${hit}${dots}<text x="${sp.x}" y="${sp.y - r - 7}" text-anchor="middle" font-size="12" font-weight="700" fill="#182230" stroke="${halo}" stroke-width="4" paint-order="stroke" stroke-linejoin="round">${esc(sp.code)}</text></g>`);
  }
  // Etiketler
  for (const l of s.labels) {
    const e = s.edges.find((x) => x.id === l.edgeId)!;
    const st = { c: e.color ?? KIND_STYLE[e.kind].c };
    if (l.marker) out.push(`<g class="label" data-edge="${esc(l.edgeId)}"><circle cx="${l.x + 9}" cy="${l.y + 9}" r="9" fill="#FFFFFF" stroke="${st.c}" stroke-width="1.5"/><text x="${l.x + 9}" y="${l.y + 13}" text-anchor="middle" font-size="11" font-weight="700" fill="#182230">${l.marker}</text></g>`);
    // Etiket kutusuz yazılır (hattın üstünde metin); zemin rengi kenar çizgisi okunurluk sağlar
    else out.push(`<g class="label" data-edge="${esc(l.edgeId)}"><rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" fill="transparent" class="hit"/><text x="${l.x + 5}" y="${l.y + 13}" font-size="12" font-weight="${e.color ? 700 : 600}" fill="${e.color ?? '#182230'}" stroke="${o.forExport ? '#FFFFFF' : 'var(--canvas,#FBFCFE)'}" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round">${esc(l.text)}</text></g>`);
  }
  // Rotalanamayan bağlantı uyarısı
  for (const u of s.unrouted) {
    const e = s.edges.find((x) => x.id === u.edgeId)!;
    const m = e.points[0], n = e.points[e.points.length - 1];
    out.push(`<g class="warn" data-edge="${esc(u.edgeId)}"><text x="${(m.x + n.x) / 2}" y="${(m.y + n.y) / 2 - 6}" text-anchor="middle" font-size="12" font-weight="700" fill="#A61B2B">⚠ Rota bulunamadı: ${esc(u.from)} → ${esc(u.to)}</text></g>`);
  }
  if (o.forExport) {
    let ly = b.y + b.h + 20;
    let lx = b.x + 16;
    for (const k of ['comm', 'power', 'ground', 'discrete', 'shield', 'analog'] as SignalKind[]) {
      const st = KIND_STYLE[k];
      out.push(`<line x1="${lx}" y1="${ly}" x2="${lx + 34}" y2="${ly}" stroke="${st.c}" stroke-width="${st.w}"/><text x="${lx + 40}" y="${ly + 4}" font-size="12" fill="#182230">${{ comm: 'Comm', power: 'Power', ground: 'Ground/Return', discrete: 'Discrete', shield: 'Shield/Drain', analog: 'Analog' }[k as 'comm']}</text>`);
      lx += 150;
    }
    s.markers.forEach((mk, i) => {
      if (i % 3 === 0) { ly += 18; lx = b.x + 16; }
      out.push(`<text x="${lx}" y="${ly + 4}" font-size="12" fill="#182230">(${mk.n}) ${esc(mk.text)}</text>`);
      lx += 260;
    });
    if (s.unrouted.length) out.push(`<text x="${b.x + 16}" y="${ly + 22}" font-size="12" font-weight="700" fill="#A61B2B">Rota bulunamayan bağlantı: ${s.unrouted.length}. Ayrıntı için bağlantı listesine bakın.</text>`);
  }
  out.push('</svg>');
  if (o.inner) return out.slice(1, -1).join('');
  return out.join('');
}
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s);

/** Architecture görünümünü sheet sayfasına sığdır (PDF). */
export function sceneToPage(s: Scene, paper: PaperSize, title: string, info: string): Page {
  const { w: W, h: H } = PAPER[paper];
  const m = 12, top = 22;
  const sc = Math.min((W - 2 * m) / s.bounds.w, (H - top - m - 10) / s.bounds.h);
  const X = (x: number) => m + (x - s.bounds.x) * sc, Y = (y: number) => top + (y - s.bounds.y) * sc;
  const pr: Prim[] = [];
  pr.push({ t: 'rect', x: m - 4, y: m - 4, w: W - 2 * m + 8, h: H - 2 * m + 8, lw: 0.5 });
  pr.push({ t: 'text', x: m, y: m + 4, s: title, pt: 12, bold: true });
  pr.push({ t: 'text', x: W - m, y: m + 4, s: info, pt: 7, anchor: 'end', c: '#555555' });
  const lw = (px: number) => Math.max(0.2, px * sc);
  for (const e of s.edges) {
    const st = { c: e.color ?? KIND_STYLE[e.kind].c, w: e.width ?? KIND_STYLE[e.kind].w };
    pr.push({ t: 'poly', pts: e.points.map((q) => [X(q.x), Y(q.y)] as [number, number]), lw: lw(st.w + 4), stroke: '#FFFFFF' });
    pr.push({ t: 'poly', pts: e.points.map((q) => [X(q.x), Y(q.y)] as [number, number]), lw: lw(st.w), stroke: e.ok ? st.c.toUpperCase() : '#A61B2B' });
  }
  const ptOf = (px: number) => (px * sc) / (25.4 / 72);
  for (const c of s.cards) {
    pr.push({ t: 'rect', x: X(c.x), y: Y(c.y), w: c.w * sc, h: c.h * sc, lw: lw(1.2), stroke: '#8899AA', fill: '#FFFFFF' });
    if (s.compact) { pr.push({ t: 'text', x: X(c.x + c.w / 2), y: Y(c.y + c.h / 2 + 5), s: `${c.tag}  ${c.name}`, pt: Math.max(6, ptOf(15)), bold: true, anchor: 'middle' }); continue; }
    pr.push({ t: 'text', x: X(c.x + 14), y: Y(c.y + 24), s: `${c.tag}  ${c.name}`, pt: Math.max(6, ptOf(15)), bold: true });
    for (const r of c.rows) {
      pr.push({ t: 'rect', x: X(c.x + 6), y: Y(r.y + 2), w: (c.w - 12) * sc, h: (r.h - 4) * sc, lw: lw(1), stroke: '#D8E0E9', fill: '#F3F6FA' });
      pr.push({ t: 'text', x: X(c.x + 16), y: Y(r.y + r.h / 2 + 5), s: r.label + (r.part ? '  ' + r.part : ''), pt: Math.max(6, ptOf(13)) });
    }
  }
  for (const sp of s.splices) {
    const r = nodeDotR(s, sp);
    const fill = sp.kind === 'hub' ? sp.color ?? '#182230' : '#182230';
    for (const q of [{ x: sp.x, y: sp.y }, ...(sp.dots ?? [])]) pr.push({ t: 'circle', cx: X(q.x), cy: Y(q.y), r: Math.max(0.5, r * sc), fill });
    pr.push({ t: 'text', x: X(sp.x), y: Y(sp.y - r - 7), s: sp.code, pt: Math.max(6, ptOf(12)), anchor: 'middle', bold: true });
  }
  for (const l of s.labels) {
    if (l.marker) pr.push({ t: 'rect', x: X(l.x), y: Y(l.y), w: l.w * sc, h: l.h * sc, fill: '#FFFFFF', stroke: '#777777', lw: 0.15 });
    pr.push({ t: 'text', x: X(l.x + (l.marker ? 9 : 5)), y: Y(l.y + 13), s: l.text, pt: Math.max(6, ptOf(12)), anchor: l.marker ? 'middle' : 'start' });
  }
  // numaralı işaretçi açıklamaları ve rotasız bağlantılar
  const notes = [...s.markers.map((mk) => `(${mk.n}) ${mk.text}`), ...s.unrouted.map((u) => `Rota bulunamadı: ${u.from} > ${u.to}`)];
  notes.forEach((t, i) => pr.push({ t: 'text', x: m + (i % 4) * ((W - 2 * m) / 4), y: H - m - 2 - Math.floor(i / 4) * 3.6, s: t, pt: 8, c: t.startsWith('Rota') ? '#A61B2B' : '#182230' }));
  return { wMm: W, hMm: H, prims: pr, refs: {}, title: `${VIEW_LABEL[s.view]}` };
}
