# Demet — çalışma notları

Demet, çevrimdışı çalışan bir aviyonik architecture ve harness (kablaj) tasarım uygulamasıdır. Kullanıcıya tek dosya verilir: `Demet/Demet.html`. Bu repo 2.0.0 sürümünü taban alır; geliştirme bu formattan, tasarım dilinden ve terimlerden **sapmadan** yapılır.

## Klasörler

- `kaynak/` — kaynak kod (TypeScript + Preact, esbuild, pdf-lib). Ayrıntı: `kaynak/README.md`.
- `Demet/` — dağıtılan paket (`Demet.html`, yerel başlatıcı `.cmd/.ps1`, talimat, lisanslar). Elle düzenlenmez; `npm run build` ile üretilir.
- `ciktilar/` — uygulamanın kendi modülleriyle üretilmiş örnek çıktılar (PDF, SVG, XLSX, CSV, ZIP). `npm run outputs` ile yenilenir.
- `ornekler/` — örnek proje dosyaları (`*.demet.json`), pin tablosu, katalog CSV, sentetik eski sürüm dosyası.
- `KABUL-OZETI.md`, `ACILIS-TALIMATI.md` — kökte ve `kaynak/docs/` içinde aynı kopya bulunur; ikisi birlikte güncellenir.

## Komutlar (`kaynak/` içinde, Node 22)

`npm ci` · `npm run typecheck` · `npm test` · `npm run outputs` · `npm run build` · `npm run release` (hepsi sırayla) · `npm run perf`

## Terimler

- Arayüzdeki terimler **İngilizce**: Unit, Connector, Pin, Wire, Branch, Splice, Hub, Net, Mating part, Device, Wire list, BOM, ICD, Test procedure, Schematic, Inspector, Publish. **İstisna (2.2.0, kaan kararı):** “Harness” yerine her yerde **Kablaj** (Kablaj map, Kablajlar, kablajı…); sayıyla birlikte “N wire” yerine **“N hat”** (ör. “5 hat”). **İstisna (2.6.0, kaan kararı):** “Cavity” yerine her yerde **Pin yuvası** (connector gövdesinde kontağın oturduğu yuva; krimp değildir). Kodda tür ve alan adları (`Harness`, `harnessId`, `cavity`) değişmez.
- Türkçe yalnız açıklama cümlelerinde, uyarı gerekçelerinde, kod yorumlarında ve dokümanlarda kullanılır. Örnek: “A/J1/2 haberleşme, C/J1/2 güç. Hat türleri uyuşmuyor.”
- Kimlik biçimleri: kablaj (harness) `W1…`, splice `SP1…`, branch çağrısı `D1…`, wire `W1-23`, uç `Unit/Connector/Pin yuvası` (ör. `TST/J1/16`).
- Unit rolleri: `avionics`, `umbilical`, `test`. Sinyal türleri: `comm`, `power`, `ground`, `discrete`, `shield`, `analog`, `unknown`.

## Arayüz ve tasarım dili

- 4 adımlı akış: **1 Units → 2 Schematic → 3 Kablaj → 4 Publish** (klavyede 1–4). Solda unit/harness ağacı, sağda bağlama duyarlı Inspector. Paneller genişletilebilir.
- Menüler, bağlam menüleri ve diyaloglar portal ile en üst katmanda açılır.
- Renkler `kaynak/src/ui/app.css` `:root` değişkenlerinden gelir (`--primary`, `--ok/--warn/--err`, hat türleri `--comm/--power/--ground/--discrete/--shield`). Yeni sabit renk eklenmez; metin/zemin kontrastı ≥ 4,5:1.
- Durum rozetleri: yeşil uyumlu, sarı eksik, kırmızı uyumsuz/engel.
- Şemada hatlar daima düz (kesiksiz) çizgidir; hat türü yalnız renk ve kalınlıkla ayrışır, açıklaması gizlenebilir lejanttadır. Kablaj adı kutu değil, hattın üstünde etikettir.
- Splice ve hub şemada hattın üstünde tek kalın noktadır (çubuk ya da halka yok; 2.4.0, kaan kararı). Hatlar dik açılı ve az dönüşlü rotalanır.
- Inspector içinde tıklanarak gidilen sayfada **Geri** düğmesi bulunur. Açılır listede üzerinde durulan nesne şemada vurgulanır.
- Kablaj teknik resmi (2.5.0, kaan kararı) kurum teknik resim düzenindedir ve çok sayfalı settir: bölge ızgaralı çerçeve, sağ altta title block, sağ üstte revizyon geçmişi ve sayfa rev durumu; sayfalar bağlantı şeması → kablaj görünümü (balon, ölçü, kesit, detay) → connector önden görünümleri → notlar ve BOM → wire list. Her şey tek sayfaya sıkıştırılmaz; yoğunsa bölünür. Not bayrakları kutulu numara, BOM balonları daire içinde kalem numarasıdır. Kurum logosu kopyalanmaz; logo alanı proje logosu ya da yer tutucudur.
- Yazı tipi gömülü Noto Sans alt kümesi. Sheet metinlerinde ok ve geometrik simge glifleri kullanılmaz.
- Çevrimdışı: CDN, uzak font ve telemetri kullanılmaz. CSP `connect-src 'none'` korunur.

## Model ve kurallar

- Bağlantılar daima kararlı `id` ile kurulur. Görünen adlar (`tag`, `label`, `code`) değiştirilebilir.
- Her değişiklik `src/model/tx.ts` işlemi ile yapılır. Hata olursa model yarım kalmaz; her işlem geri alınabilir (Ctrl+Z).
- Eksik sayı `null`, sıfır `0` olarak saklanır.
- Proje dosyası `.demet.json` (`FORMAT = 'demet.project'`, sürümlü). `.orgu.json`, `.yada.json` ve `.ulgen.json` açılmaya devam etmelidir.
- Kural kodları `R-*` biçimindedir (`src/rules/check.ts`): R-KIND, R-PROTO, R-POL, R-TERM, R-STATE, R-MATE, R-DIR, R-UNKNOWN, R-CURRENT, R-SAME, R-AWG, R-RS, R-REF. Sonuç düzeyleri: engel ve incele.
- Kural paketi düzenlenebilir (2.6.0, kaan kararı): kod, ad, açıklama değişir; kural silinir ve kullanıcı kuralı eklenir (`rulePack.rules`, `src/rules/pack.ts`). Bulgu `ruleId` iç kimliği sabittir; arayüz `code` gösterir.
- RS-422: TX+/TX−, RX+/RX−. Aynı bağ adı taşıyan uçlar otomatik çaprazlanır; belirsiz durumda bağlanmaz ve gerekçe yazılır.
- Dürüstlük ilkesi: doğrulanmamış veri “doğrulanmadı” ya da “İncele” olarak işaretlenir ve çizim TASLAK statüsünde kalır. Tahmini parça numarası üretilmez.

## Çalışma düzeni

- Davranış değiştiren her iş `kaynak/tests/` altında test ile gelir.
- Sürüm notları `KABUL-OZETI.md` içinde “X.Y.Z'de değişenler” başlığıyla yazılır. Ölçülenle ölçülmeyen ayrı yazılır ve doğrulanmayanlar açıkça belirtilir.
