import fontkit from '@pdf-lib/fontkit';
import { degrees, LineCapStyle, PDFDocument, PDFFont, PDFPage, rgb, RGB } from 'pdf-lib';
import { Page } from '../drawing/display';
import { FONT_BOLD, FONT_REGULAR } from './fonts';

const MM = 72 / 25.4;

function color(hex?: string): RGB {
  let h = (hex ?? '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
}

export interface PdfMeta { title: string; subject?: string; keywords?: string[]; creationDate?: Date }

/** Çizim listesinden vektör PDF. Metin gömülü Noto Sans ile aranabilir ve seçilebilir. */
export async function pagesToPdf(pages: Page[], meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fr = await doc.embedFont(FONT_REGULAR, { subset: false });
  const fb = await doc.embedFont(FONT_BOLD, { subset: false });
  doc.setTitle(meta.title);
  doc.setSubject(meta.subject ?? '');
  doc.setKeywords(meta.keywords ?? []);
  doc.setProducer('Demet');
  doc.setCreator('Demet');
  if (meta.creationDate) { doc.setCreationDate(meta.creationDate); doc.setModificationDate(meta.creationDate); }
  const images = new Map<string, any>();
  for (const pg of pages) {
    const page = doc.addPage([pg.wMm * MM, pg.hMm * MM]);
    const H = pg.hMm * MM;
    for (const pr of pg.prims) await drawPrim(doc, page, pr, H, fr, fb, images);
  }
  return doc.save({ useObjectStreams: false });
}

async function drawPrim(doc: PDFDocument, page: PDFPage, p: Page['prims'][number], H: number, fr: PDFFont, fb: PDFFont, images: Map<string, any>) {
  const X = (v: number) => v * MM, Y = (v: number) => H - v * MM;
  switch (p.t) {
    case 'line':
      page.drawLine({ start: { x: X(p.x1), y: Y(p.y1) }, end: { x: X(p.x2), y: Y(p.y2) }, thickness: p.w * MM, color: color(p.c), dashArray: p.dash?.map((d) => d * MM), lineCap: LineCapStyle.Butt });
      break;
    case 'rect':
      page.drawRectangle({ x: X(p.x), y: Y(p.y + p.h), width: p.w * MM, height: p.h * MM, color: p.fill ? color(p.fill) : undefined, borderColor: p.fill && !p.stroke && (p.lw ?? 0) === 0 ? undefined : color(p.stroke ?? '#000000'), borderWidth: (p.lw ?? 0.25) * MM, borderDashArray: p.dash?.map((d) => d * MM) });
      break;
    case 'circle':
      { const border = !!p.stroke || !p.fill || (p.lw ?? 0) > 0;
        page.drawCircle({ x: X(p.cx), y: Y(p.cy), size: p.r * MM, color: p.fill ? color(p.fill) : undefined, borderColor: border ? color(p.stroke ?? '#000000') : undefined, borderWidth: border ? (p.lw ?? 0.25) * MM : 0 }); }
      break;
    case 'text': {
      const font = p.bold ? fb : fr;
      const size = p.pt;
      const w = font.widthOfTextAtSize(p.s, size);
      const off = p.anchor === 'middle' ? w / 2 : p.anchor === 'end' ? w : 0;
      if (p.rot) page.drawText(p.s, { x: X(p.x), y: Y(p.y) - off, size, font, color: color(p.c), rotate: degrees(90) });
      else page.drawText(p.s, { x: X(p.x) - off, y: Y(p.y), size, font, color: color(p.c) });
      break;
    }
    case 'poly': {
      const d = p.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * MM).toFixed(2)} ${(y * MM).toFixed(2)}`).join(' ') + (p.closed ? ' Z' : '');
      page.drawSvgPath(d, { x: 0, y: H, borderColor: color(p.stroke ?? '#000000'), borderWidth: p.lw * MM, color: p.fill ? color(p.fill) : undefined, borderDashArray: p.dash?.map((v) => v * MM) });
      break;
    }
    case 'image': {
      let img = images.get(p.dataUrl);
      if (!img) {
        const base = p.dataUrl.split(',')[1];
        const bytes = Uint8Array.from(atob(base), (c) => c.charCodeAt(0));
        img = p.dataUrl.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        images.set(p.dataUrl, img);
      }
      const s = Math.min((p.w * MM) / img.width, (p.h * MM) / img.height);
      page.drawImage(img, { x: X(p.x) + (p.w * MM - img.width * s) / 2, y: Y(p.y + p.h) + (p.h * MM - img.height * s) / 2, width: img.width * s, height: img.height * s });
      break;
    }
    case 'pdf': {
      // PDF görünüm dosyasının ilk sayfası vektör olarak gömülür; okunamazsa yer tutucu çerçeve çizilir.
      let pg = images.get('pdf:' + p.data);
      if (pg === undefined) {
        try { const bytes = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0)); [pg] = await doc.embedPdf(bytes, [0]); } catch { pg = null; }
        images.set('pdf:' + p.data, pg);
      }
      if (!pg) { page.drawRectangle({ x: X(p.x), y: Y(p.y + p.h), width: p.w * MM, height: p.h * MM, borderColor: color('#555555'), borderWidth: 0.25 * MM, borderDashArray: [1.5 * MM, MM] }); break; }
      const s = Math.min((p.w * MM) / pg.width, (p.h * MM) / pg.height);
      page.drawPage(pg, { x: X(p.x) + (p.w * MM - pg.width * s) / 2, y: Y(p.y + p.h) + (p.h * MM - pg.height * s) / 2, width: pg.width * s, height: pg.height * s });
      break;
    }
  }
}
