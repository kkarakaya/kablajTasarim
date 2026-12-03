import fontkit from '@pdf-lib/fontkit';
import { MeasureMm, PT_TO_MM } from '../drawing/display';
// Derleme sırasında esbuild 'binary' yükleyicisiyle gömülür; çalışma zamanında ağ yok.
import regular from '../../assets/fonts/NotoSans-Regular-sub.ttf';
import bold from '../../assets/fonts/NotoSans-Bold-sub.ttf';

export const FONT_REGULAR: Uint8Array = regular;
export const FONT_BOLD: Uint8Array = bold;

let measureCache: MeasureMm | null = null;
/** PDF ile aynı yazı tipi metrikleriyle metin genişliği (mm). */
export function fontMeasure(): MeasureMm {
  if (measureCache) return measureCache;
  const fr = fontkit.create(FONT_REGULAR as any) as any;
  const fb = fontkit.create(FONT_BOLD as any) as any;
  const cache = new Map<string, number>();
  measureCache = (text: string, pt: number, isBold?: boolean) => {
    const key = (isBold ? 'b' : 'r') + text;
    let w = cache.get(key);
    if (w === undefined) {
      const f = isBold ? fb : fr;
      w = f.layout(text).advanceWidth / f.unitsPerEm;
      if (cache.size > 50000) cache.clear();
      cache.set(key, w);
    }
    return w * pt * PT_TO_MM;
  };
  return measureCache;
}

function b64(u8: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fontFaceCss(): string {
  return `@font-face{font-family:"Noto Sans";font-weight:400;src:url(data:font/ttf;base64,${b64(FONT_REGULAR)}) format("truetype")}@font-face{font-family:"Noto Sans";font-weight:700;src:url(data:font/ttf;base64,${b64(FONT_BOLD)}) format("truetype")}`;
}
