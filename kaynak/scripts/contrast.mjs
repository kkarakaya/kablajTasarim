// WCAG kontrast oranı ölçümü: arayüzdeki metin/zemin çiftleri.
const L = (hex) => { const c = hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const pairs = [
  ['Ana metin / yüzey', '#182230', '#FFFFFF'], ['Ana metin / uygulama zemini', '#182230', '#F6F8FB'], ['İkincil metin / yüzey', '#4B5D72', '#FFFFFF'],
  ['İkincil metin / zemin', '#4B5D72', '#F6F8FB'], ['Birincil eylem metni (beyaz) / #2459D3', '#FFFFFF', '#2459D3'], ['Seçili metin / seçili yüzey', '#2459D3', '#EAF0FF'],
  ['Başarı / başarı zemini', '#126548', '#E7F4EE'], ['Uyarı / uyarı zemini', '#8A5200', '#FFF4E0'], ['Engel / engel zemini', '#A61B2B', '#FCEBEC'],
  ['Engel metni (beyaz) / #A61B2B bildirim', '#FFFFFF', '#A61B2B'], ['Tuval metni / tuval', '#182230', '#FBFCFE'], ['Sheet gri (#555) / beyaz', '#555555', '#FFFFFF'],
];
const rows = pairs.map(([n, a, b]) => ({ çift: n, oran: +ratio(a, b).toFixed(2), sonuç: ratio(a, b) >= 4.5 ? 'geçer' : 'KALIR' }));
console.table(rows);
import('node:fs').then((fs) => fs.writeFileSync('outputs/kontrast-olcumu.json', JSON.stringify(rows, null, 2)));
