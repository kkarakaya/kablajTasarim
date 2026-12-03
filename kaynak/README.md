# Demet — kaynak kod

Çevrimdışı aviyonik architecture ve harness tasarım uygulaması. Kullanıcıya tek bir `Demet.html` verilir; Node/Python yalnız derleme ortamında gerekir.

## Derleme (tek komut)

Gereken: Node.js 22 LTS (derleme makinesinde).

```
npm ci
npm run release
```

`release` sırasıyla tip denetimi, çekirdek testleri, örnek çıktıları ve `dist/Demet/` paketini üretir. Yalnız uygulama: `npm run build`.

| Komut | İş |
|---|---|
| `npm run build` | `dist/Demet/Demet.html` (JS, CSS, Noto Sans gömülü) + yerel başlatıcı + talimat + lisanslar |
| `npm test` | DOM'dan bağımsız çekirdek testleri (model, kurallar, rotalama, sheet, BOM, test procedure, eski sürüm aktarımı) |
| `npm run outputs` | `samples/` ve `outputs/` dosyalarını uygulamanın çıktı modülleriyle yeniden üretir |
| `npm run perf` | 300 unit / 40.000 pin / 15.000 wire sentetik ölçek ölçümü → `outputs/olcek-olcumu-node.json` |
| `npm run typecheck` | `tsc --noEmit` |

## Yapı

```
src/model      veri modeli (types), işlem/geri al (tx), komutlar, indeks ve arama
src/rules      bağlantı kuralları, eşleme önerisi, üretim açık maddeleri
src/route      dik açılı rotalayıcı (A*, koridor doluluğu, çakışma raporu), şema sahnesi
src/drawing    sayfa çizim listesi (mm), harness drawing, sahne → SVG/sayfa
src/export     PDF (pdf-lib + gömülü Noto Sans), BOM, XLSX/ZIP yazıcı, test procedure
src/io         proje dosyası (sürümlü), eski .ulgen.json dönüştürücü, tablo/katalog içe aktarımı
src/catalog    kaynaklı başlangıç katalog kayıtları
src/ui         Preact arayüzü
launcher/      yalnız 127.0.0.1'e bağlanan yerel başlatıcı (PowerShell, yönetici hakkı gerekmez)
tests/         node:test testleri
scripts/       derleme, test çalıştırıcı, çıktı üretimi, ölçek ölçümü, kontrast ölçümü
```

## Yazı tipi

`assets/fonts/NotoSans-*-sub.ttf`, Noto Sans'ın Latin + Türkçe alt kümesidir (fontTools ile, ligatürler kapalı; PDF metin çıkarımında "fi" bozulmasını önler). Lisans: SIL OFL 1.1 (`assets/fonts/OFL.txt`). Noto Sans ok/geometrik simge glifleri içermediği için sheet metinlerinde bu simgeler kullanılmaz.

## Bağımlılıklar

Çalışma zamanı: preact 10.24.3 (MIT), pdf-lib 1.17.1 (MIT), @pdf-lib/fontkit 1.1.1 (MIT). Derleme: esbuild 0.24.0 (MIT), typescript 5.6.3 (Apache-2.0). Sürümler `package.json` içinde sabitlenmiştir.
