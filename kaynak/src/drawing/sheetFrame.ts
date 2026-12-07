// Standart teknik resim çerçevesi: bölge ızgarası, title block (sağ alt), revizyon geçmişi ve sayfa rev durumu (sağ üst),
// döndürülmüş DWG NO kutusu (sol üst) ve sol kenarda telif metni.
import { modelHash } from '../model/project';
import { Id, Project } from '../model/types';
import { PAPER, PaperSize } from './display';
import { B, BODY, GRAY, Rect, SMALL, WARN } from './sheetKit';

export interface FrameGeom {
  W: number; H: number;
  /** dış çerçeve */ ox0: number; oy0: number; ox1: number; oy1: number;
  /** iç çerçeve (çizim alanı sınırı) */ L: number; R: number; T: number; Bt: number;
  zs: number; strip: number; tbW: number; tbH: number; revH: number; revW: number;
  cols: number; rows: number;
}

export function frameGeom(paper: PaperSize): FrameGeom {
  const { w: W, h: H } = PAPER[paper];
  const a3 = paper === 'A3';
  const o = a3 ? 10 : 7, zs = a3 ? 5 : 4.5, strip = a3 ? 10 : 8;
  const L = o + strip + zs, R = W - o - zs, T = o + zs, Bt = H - o - zs;
  return { W, H, ox0: o, oy0: o, ox1: W - o, oy1: H - o, L, R, T, Bt, zs, strip, tbW: a3 ? 196 : 176, tbH: 40, revH: a3 ? 17 : 15, revW: a3 ? 236 : 176, cols: a3 ? 8 : 6, rows: 4 };
}

/** Çizim alanı: üstte revizyon bandı, altta title block hariç. `low`: title block solundaki alt şerit. */
export function contentRects(g: FrameGeom): { main: Rect; low: Rect } {
  const top = g.T + g.revH + 3;
  const bot = g.Bt - g.tbH - 3;
  return {
    main: { x: g.L + 3, y: top, w: g.R - g.L - 6, h: bot - top },
    low: { x: g.L + 3, y: g.Bt - g.tbH, w: g.R - g.tbW - g.L - 7, h: g.tbH - 2 },
  };
}

export interface FrameInfo {
  p: Project; hId: Id; paper: PaperSize; status: string; generatedAt?: string; appVersion?: string;
}

export function drawFrame(b: B, g: FrameGeom, f: FrameInfo, pageNo: number, total: number, sheetTitle: string) {
  const { p } = f;
  const h = p.harnesses[f.hId];
  const rev = h.revision || p.revision || '—';
  const dwg = h.drawingNo || h.partNumber || '—';
  // dış ve iç çerçeve
  b.rect(g.ox0, g.oy0, g.ox1 - g.ox0, g.oy1 - g.oy0, { lw: 0.35 });
  b.rect(g.L, g.T, g.R - g.L, g.Bt - g.T, { lw: 0.7 });
  // bölge ızgarası: sütunlar sağdan 1..N, satırlar alttan A..
  const colW = (g.R - g.L) / g.cols, rowH = (g.Bt - g.T) / g.rows;
  const zl = g.L - g.zs; // sol bölge şeridi
  for (let i = 0; i < g.cols; i++) {
    const x = g.L + i * colW, n = String(g.cols - i);
    if (i > 0) { b.line(x, g.oy0, x, g.T, 0.25); b.line(x, g.Bt, x, g.oy1, 0.25); }
    b.text(x + colW / 2, g.oy0 + g.zs - 1.4, n, BODY, { anchor: 'middle' });
    b.text(x + colW / 2, g.oy1 - 1.4, n, BODY, { anchor: 'middle' });
  }
  for (let j = 0; j < g.rows; j++) {
    const y = g.T + j * rowH, ch = String.fromCharCode(65 + g.rows - 1 - j);
    if (j > 0) { b.line(zl, y, g.L, y, 0.25); b.line(g.R, y, g.ox1, y, 0.25); }
    b.text(zl + g.zs / 2, y + rowH / 2 + 1.2, ch, BODY, { anchor: 'middle' });
    b.text(g.R + g.zs / 2, y + rowH / 2 + 1.2, ch, BODY, { anchor: 'middle' });
  }
  b.line(zl, g.T, zl, g.Bt, 0.25);
  b.line(g.L, g.oy0, g.L, g.T, 0.25); b.line(g.R, g.oy0, g.R, g.T, 0.25);
  b.line(g.L, g.Bt, g.L, g.oy1, 0.25); b.line(g.R, g.Bt, g.R, g.oy1, 0.25);
  // sol üst: döndürülmüş DWG NO / SF kutusu
  const sx = g.ox0, sw = g.strip;
  const dh = Math.min(62, (g.Bt - g.T) * 0.32);
  b.rect(sx, g.oy0, sw, dh, { lw: 0.35 });
  b.line(sx, g.oy0 + 14, sx + sw, g.oy0 + 14, 0.25);
  b.text(sx + sw / 2 - 0.6, g.oy0 + 7, 'SF/SH', SMALL, { anchor: 'middle', rot: 90, c: GRAY });
  b.text(sx + sw - 1.6, g.oy0 + 7, String(pageNo), BODY, { anchor: 'middle', rot: 90, bold: true });
  b.text(sx + sw / 2 - 0.6, g.oy0 + 14 + 2, 'DWG NO', SMALL, { rot: 90, c: GRAY, anchor: 'end' });
  b.text(sx + sw - 1.6, g.oy0 + dh - 2, dwg, BODY, { rot: 90, bold: true });
  // sol kenar: telif metni
  const copy = 'Bu dokümanın tüm hakları saklıdır. Yazılı izin olmadan kopyalanamaz, çoğaltılamaz, üçüncü kişilere verilemez.';
  b.text(sx + sw / 2 + 1.2, g.oy1 - 4, copy, SMALL, { rot: 90, c: GRAY, maxW: g.oy1 - g.oy0 - dh - 8 });
  revisionTables(b, g, f, total, rev);
  titleBlock(b, g, f, pageNo, total, rev, dwg, sheetTitle);
  // kaynak satırı: dış çerçevenin altında
  const cat = [...new Set(Object.values(p.catalog).map((x) => x.catalogPackage || x.source.document))].slice(0, 3).join(', ') || 'yok';
  const info = `Kaynak model ${modelHash(p)} · model rev ${p.modelRev} · katalog: ${cat} · kural paketi ${p.rulePack.id} v${p.rulePack.version} · ${f.generatedAt ?? ''} · Demet ${f.appVersion ?? ''}`;
  b.text(g.ox0, g.oy1 + (g.H - g.oy1) * 0.72, info, SMALL, { c: GRAY, maxW: g.W - 2 * g.ox0 - 50 });
  b.text(g.ox1, g.oy1 + (g.H - g.oy1) * 0.72, `${h.code} · ${pageNo}/${total}`, SMALL, { c: GRAY, anchor: 'end' });
}

function revisionTables(b: B, g: FrameGeom, f: FrameInfo, total: number, rev: string) {
  const { p } = f;
  const h = p.harnesses[f.hId];
  const x1 = g.R, x0 = g.R - g.revW, y0 = g.T, H = g.revH;
  const histW = Math.round(g.revW * 0.52);
  const stW = g.revW - histW;
  // sayfa rev durumu
  const sx0 = x0, r1 = H / 3;
  b.rect(sx0, y0, stW, H, { lw: 0.35 });
  b.text(sx0 + stW / 2, y0 + r1 - 1.3, 'SAYFA REV DURUMU / REV STATUS OF SHEETS', SMALL, { anchor: 'middle', c: GRAY, maxW: stW - 2 });
  b.line(sx0, y0 + r1, sx0 + stW, y0 + r1, 0.25);
  b.line(sx0, y0 + 2 * r1, sx0 + stW, y0 + 2 * r1, 0.2);
  const labW = 13;
  const cells = Math.max(total, 1);
  const cw = (stW - labW) / cells;
  b.line(sx0 + stW - labW, y0 + r1, sx0 + stW - labW, y0 + H, 0.25);
  b.text(sx0 + stW - labW / 2, y0 + 2 * r1 - 1.3, 'SY/SH', SMALL, { anchor: 'middle', c: GRAY });
  b.text(sx0 + stW - labW / 2, y0 + H - 1.3, 'REV', SMALL, { anchor: 'middle', c: GRAY });
  if (cw >= 4.2) {
    for (let i = 0; i < cells; i++) {
      const cx = sx0 + stW - labW - (i + 1) * cw; // sağdan sola 1..N
      b.line(cx, y0 + r1, cx, y0 + H, 0.15);
      b.text(cx + cw / 2, y0 + 2 * r1 - 1.2, String(i + 1), BODY, { anchor: 'middle' });
      b.text(cx + cw / 2, y0 + H - 1.2, rev, BODY, { anchor: 'middle', maxW: cw - 0.6 });
    }
  } else {
    b.text(sx0 + (stW - labW) / 2, y0 + 2 * r1 - 1.2, `1–${cells}`, BODY, { anchor: 'middle' });
    b.text(sx0 + (stW - labW) / 2, y0 + H - 1.2, `tümü ${rev}`, BODY, { anchor: 'middle' });
  }
  // revizyon geçmişi
  const hx0 = x0 + stW;
  b.rect(hx0, y0, histW, H, { lw: 0.35 });
  b.text(hx0 + histW / 2, y0 + r1 - 1.3, 'REVİZYON GEÇMİŞİ / REVISION HISTORY', SMALL, { anchor: 'middle', c: GRAY });
  b.line(hx0, y0 + r1, x1, y0 + r1, 0.25);
  b.line(hx0, y0 + 2 * r1, x1, y0 + 2 * r1, 0.2);
  const cw2 = [0.12, 0.1, 0.46, 0.15, 0.17].map((k) => k * histW);
  const heads = ['BÖLGE', 'REV', 'DEĞİŞİKLİK AÇIKLAMASI', 'TARİH', 'ONAY'];
  const ap = h.approval;
  const vals = ap
    ? ['—', ap.revision, 'Onaylı yayın', ap.date, ap.by]
    : ['—', rev, f.status === 'TASLAK' ? 'TASLAK: onaylanmadı' : 'Yayın', '', ''];
  let cx = hx0;
  heads.forEach((hd, i) => {
    if (i > 0) b.line(cx, y0 + r1, cx, y0 + H, 0.15);
    b.text(cx + cw2[i] / 2, y0 + 2 * r1 - 1.3, hd, SMALL, { anchor: 'middle', c: GRAY, maxW: cw2[i] - 1 });
    b.text(cx + 1, y0 + H - 1.2, vals[i], BODY, { maxW: cw2[i] - 2, c: vals[i].startsWith('TASLAK') ? WARN : '#000' });
    cx += cw2[i];
  });
}

function titleBlock(b: B, g: FrameGeom, f: FrameInfo, pageNo: number, total: number, rev: string, dwg: string, sheetTitle: string) {
  const { p } = f;
  const h = p.harnesses[f.hId];
  const x0 = g.R - g.tbW, y0 = g.Bt - g.tbH, x1 = g.R, y1 = g.Bt;
  b.rect(x0, y0, g.tbW, g.tbH, { fill: '#FFFFFF', lw: 0.6 });
  // sol: onaylar
  const aw = g.tbW * 0.33;
  const roles: [string, string][] = [['HAZIRLAYAN', 'PREPARED'], ['TEKNİSYEN', 'TECHNICIAN'], ['MÜHENDİS', 'ENGINEER'], ['KONTROL', 'CHECKED'], ['ONAYLAYAN', 'APPROVED'], ['KONFİG. YÖN.', 'CM']];
  const rh = g.tbH / roles.length;
  const c1 = aw * 0.42, c2 = aw * 0.36;
  b.line(x0 + c1, y0, x0 + c1, y1, 0.2); b.line(x0 + c1 + c2, y0, x0 + c1 + c2, y1, 0.2);
  b.line(x0 + aw, y0, x0 + aw, y1, 0.35);
  roles.forEach(([tr, en], i) => {
    const yy = y0 + i * rh;
    if (i > 0) b.line(x0, yy, x0 + aw, yy, 0.15);
    b.text(x0 + 1, yy + rh * 0.5, tr, SMALL, { c: GRAY, maxW: c1 - 1.5 });
    b.text(x0 + 1, yy + rh - 0.6, en, SMALL, { c: GRAY, maxW: c1 - 1.5 });
    if (tr === 'ONAYLAYAN' && h.approval) {
      b.text(x0 + c1 + 1, yy + rh - 1.6, h.approval.by, BODY, { maxW: c2 - 2 });
      b.text(x0 + c1 + c2 + 1, yy + rh - 1.6, h.approval.date, BODY, { maxW: aw - c1 - c2 - 2 });
    }
  });
  // orta: genel toleranslar, üst takım
  const mx0 = x0 + aw, mw = g.tbW * 0.2;
  b.line(mx0 + mw, y0, mx0 + mw, y1, 0.35);
  b.text(mx0 + 1, y0 + 3.4, 'AKSİ BELİRTİLMEDİKÇE', SMALL, { c: GRAY });
  b.text(mx0 + 1, y0 + 6.4, 'UNLESS OTHERWISE SPECIFIED', SMALL, { c: GRAY, maxW: mw - 2 });
  b.text(mx0 + 1, y0 + 10.6, 'Birim / unit: mm', BODY);
  b.text(mx0 + 1, y0 + 14.6, 'Tolerans: notlara bakın', BODY, { maxW: mw - 2 });
  b.line(mx0, y0 + 26, mx0 + mw, y0 + 26, 0.25);
  b.line(mx0 + mw / 2, y0 + 26, mx0 + mw / 2, y1, 0.15);
  b.text(mx0 + 1, y0 + 29.2, 'ÜST TAKIM', SMALL, { c: GRAY });
  b.text(mx0 + 1, y0 + 32, 'NEXT ASSY', SMALL, { c: GRAY });
  b.text(mx0 + mw / 2 + 1, y0 + 29.2, 'PROJE', SMALL, { c: GRAY });
  b.text(mx0 + mw / 2 + 1, y0 + 32, 'USED ON', SMALL, { c: GRAY });
  b.text(mx0 + mw / 2 + 1, y1 - 1.6, p.number || '—', BODY, { maxW: mw / 2 - 2 });
  // sağ: logo + başlık, kimlik satırları
  const rx0 = mx0 + mw, rw = x1 - rx0;
  const r0 = 13, r = (g.tbH - r0) / 3;
  const logoW = 28;
  b.line(rx0, y0 + r0, x1, y0 + r0, 0.35);
  b.line(rx0 + logoW, y0, rx0 + logoW, y0 + r0, 0.25);
  if (p.settings.logoDataUrl) b.prims.push({ t: 'image', x: rx0 + 1.2, y: y0 + 1.2, w: logoW - 2.4, h: r0 - 2.4, dataUrl: p.settings.logoDataUrl });
  else { b.rect(rx0 + 2, y0 + 2, logoW - 4, r0 - 4, { lw: 0.2, stroke: '#999999' }); b.text(rx0 + logoW / 2, y0 + r0 / 2 + 1.2, 'LOGO', BODY, { anchor: 'middle', c: GRAY }); }
  b.text(rx0 + logoW + 1.5, y0 + 4.6, `${h.code} — ${h.name}`, 10, { bold: true, maxW: rw - logoW - 3 });
  b.text(rx0 + logoW + 1.5, y0 + 8.4, p.name, BODY, { maxW: rw - logoW - 3 });
  b.text(rx0 + logoW + 1.5, y0 + 11.8, sheetTitle, BODY, { bold: true, maxW: rw - logoW - 3 });
  const row = (k: number, cells: [string, string, number, string?][]) => {
    const yy = y0 + r0 + k * r;
    if (k > 0) b.line(rx0, yy, x1, yy, 0.25);
    let cx = rx0;
    cells.forEach(([cap, val, frac, col], i) => {
      const w = rw * frac;
      if (i > 0) b.line(cx, yy, cx, yy + r, 0.2);
      b.text(cx + 1, yy + 2.9, cap, SMALL, { c: GRAY, maxW: w - 1.5 });
      b.text(cx + 1, yy + r - 1.3, val, BODY, { bold: true, maxW: w - 2, c: col });
      cx += w;
    });
  };
  row(0, [['BOYUT / SIZE', f.paper, 0.17], ['KOD / CAGE', '—', 0.2], ['REV', rev, 0.13], ['DOKÜMAN NO / DRAWING NO', dwg, 0.5]]);
  row(1, [['PARÇA NO / PART NO', h.partNumber || 'GİRİLMEDİ', 0.5, h.partNumber ? undefined : WARN], ['DURUM / STATUS', f.status, 0.5, f.status === 'TASLAK' ? WARN : undefined]]);
  row(2, [['ÖLÇEK / SCALE', 'ÖLÇEKSİZ', 0.25], ['YAYIN TARİHİ / DATE', h.approval?.date ?? f.generatedAt ?? '—', 0.45], ['SAYFA / SHEET', `${pageNo}/${total}`, 0.3]]);
}
