# Demet 2.7.0 — Kabul özeti

Tarih: 01.12.2026 (2.0 bölümü) · 27.11.2026 (önceki bölümler) · Donanım: 12th Gen Intel Core i5-1235U, 12 iş parçacığı, 15,7 GB RAM, Windows 11 Enterprise · Tarayıcı: Claude masaüstü uygulamasının gömülü Chromium motoru, 1024×768 ve 1366×768 görüntü alanı · Node 22.11.0 (yalnız derleme ve çekirdek ölçümü).

Tüm ölçümler **otomasyonla** alınmıştır. İnsan kullanıcı testi, fiziksel baskı ve Microsoft Edge üzerinde deneme **yapılmamıştır**.

## 2.7.0'da değişenler — Düzenlenebilir kural paketi, pin yuvası

Tarih: 07.12.2026 · Taban: 2.6.0. Ölçüm ortamı: Linux, Node 22, başsız Google Chrome.

- **Kural listesi tamamen düzenlenebilir** (Ayarlar → Kural paketi…). Her kural aynı sütunları taşır, sütunlar aynı hizadadır: Kod, Ad, Açıklama, Uç A, Uç B, Protokol, Düzey. Yeni kural satırı tablonun son satırıdır ve aynı sütunları kullanır. Kural iç kimliği (`id`) sabit kalır; bulgular, istisnalar ve çıktılar yeni kodu gösterir.
- **Düzey her kural için seçilir:** İncele ya da Engel. Yerleşik kuralda “Kurala göre” kuralın kendi düzeyini korur (ör. R-DIR haberleşmede engel, diğerlerinde incele). İstisnalı bulgu düzey ayarıyla yeniden engele dönmez.
- **Uç koşulu:** yeni kuralda tetikleyicidir; koşula uyan her bağlantı (doğrudan ve splice üzerinden) bulgu verir. Yerleşik kuralda kapsamdır: kural yalnız koşula uyan iki pin arası bağlantıda bulgu verir. Net, mating ve akım bulgularına uç koşulu uygulanmaz. Koşulu olmayan yeni kural yalnız listede durur.
- **Kural silinir ve eklenir.** Silinen kural bulgu vermez; “Geri ekle” silinen yerleşik kuralları geri getirir. Kod ve ad zorunlu, kod benzersiz; geçersiz değişiklik kaydedilmez ve gerekçe gösterilir. Her değişiklik Ctrl+Z ile geri alınır.
- **Referansa belge eklenir** (PDF, görsel, metin; en çok 15 MB). Belge proje dosyasında taşınır. “Aç: dosya adı” belgeyi uygulama içi görüntüleyicide açar; görüntüleyici kapanınca Kural paketi geri gelir. Referans ve belge silinir.
- **Ampasiteye en büyük uzunluk (m) girilir.** Ampasite satırları tabloda düzenlenir ve silinir. Uzunluğu sınırı aşan power wire R-CURRENT engel, uzunluğu girilmemiş wire İncele verir.
- **“Cavity” yerine “Pin yuvası”** (kaan kararı): arayüz, kural metni, teknik resim (tablo başlığı, notlar, önden görünüm açıklaması), BOM notu ve test procedure. Pin tablosu içe aktarımında “pin yuvası” ve “yuva” başlıkları tanınır. Kodda `cavity` alan adı değişmez.
- Kayıt: `rulePack.rules`, `references[].fileId`, `ampacity[].maxLengthM` (hepsi isteğe bağlı). Eski dosyalar değişmeden açılır. Biçim sürümü değişmedi.

Testler: `npm run typecheck` temiz, `npm test` 86/86 (yeni: `tests/rulepack.test.ts`, 7 test). `ciktilar/` içindeki PDF, CSV, XLSX ve SVG örnekleri `npm run outputs` ile yenilendi (ZIP ve ölçüm JSON'ları yenilenmedi).

Başsız Chrome otomasyonu (örnek İHA projesi): kod değiştirme, çift kodun reddi, kural ekleme, silme, “Geri ekle”, referansa PDF ekleme, PDF'i açma ve görüntüleyiciden Kural paketine dönüş çalıştı.

### Doğrulanmadı

- İnsan kullanıcı testi, Edge/Windows.
- Yeni kural yalnız hat türü ve protokol koşulu destekler; başka koşul (yön, polarite, akım) yoktur.
- Ampasite uzunluk sınırı wire segmentinin `lengthMm` değerini kullanır; branch boyundan uzunluk türetilmez.
- `ciktilar/ornek-iha-dokuman-paketi.zip` yeniden üretilmedi; içinde eski “cavity” metni kalır.

## 2.6.0'da değişenler — Katalog: eşler, datasheet, görünüm dosyaları

Tarih: 07.12.2026 · Ölçüm ortamı: Linux, Node 22.23 (testler), Chrome 1366×900 (Playwright ile arayüz denemesi).

- **Mating part (eşler):** parça düzenleyicide eş listesi. Birden çok alternatif eklenir; her eş PN, pin/socket, plug/receptacle ve pin sayısıyla görünür ve × ile kaldırılır. Eş ekleme: arama kutusu (Enter ilk sonucu ekler) ve “Uyumlu öneri” (aile, shell, insert aynı; cinsiyet ve gövde zıt). Karşı parçada tanımlı eş “karşı kayıtta” olarak görünür (iki yön). Kullanıcının eklediği eş “Mating doğrulama: Doğrulanmadı” durumunda başlar; yeni alan ile onaylanır.
- **Datasheet:** parçaya PDF ya da resim eklenir, açılır, değiştirilir, kaldırılır.
- **Görünüm dosyaları:** ön yüz (eşleşme yüzü) ya da arka yüz (kablo girişi) seçilip PDF, PNG ya da JPEG eklenir. Birden çok dosya eklenebilir; yüz sonradan değiştirilebilir. Dosyalar parçaya gömülür ve proje anlık görüntüsüyle taşınır.
- **Teknik resim:** connector önden görünümü kartında kablaj tarafı parçanın görünüm dosyası çizilir (ön yüz tercih, yoksa arka yüz). PDF dosyasının ilk sayfası PDF çıktısına vektör olarak gömülür; ekrandaki önizlemede kesikli yer tutucu çizilir. Görsel varken “ŞEMATİK DİZİLİM” çizilmez; doğrulanmış yüz verisi varsa görselin altında kalır. Parça doğrulanmamışsa turuncu “Parça doğrulanmadı” notu yazılır.
- **Arama:** sonuç satırında “Mates with: …” bağlantıları; arama yapılınca ilk sonuçların eşleri öneri şeridinde görünür. Tıklanınca eş aramaya alınır. Mating part seçerken cihaz parçasının eşleri (iki yön) üstte sıralanır.
- **Düzenle:** parça düzenleyici katalog penceresinin içinde açılır. Kaydet ya da Vazgeç sonrası katalog, arama, filtre ve seçim hedefi (connector) korunur.
- **Kütüphane deposu:** kurum kütüphanesi IndexedDB'ye taşındı (dosyalar localStorage sınırını aşar). Eski localStorage kaydı ilk açılışta taşınır. Kaydetme hatası bildirilir. Kütüphaneye kaydedilen parça, projede aynı PN ve rev ile duran anlık görüntüyü de günceller (geri alınabilir).
- **Doğrulama alanları:** düzenleyicide “Yüz doğrulama” ve “Kontak sınırı doğrulama” seçimleri eklendi. Görünüm dosyası eklenince yüz “yok” durumundan “doğrulanmadı” durumuna geçer; kurum onayı seçilince “doğrulandı” olur; tüm görünümler kalkınca “yok” olur. Teknik resimde parça doğrulanmış ama görünüm doğrulanmamışsa “Görünüm doğrulanmadı” notu yazılır.
- **Kimlik çözümü:** standart parça kütüphaneye kopyalanınca (yeni kimlik) eski kimliğe bağlı eşler kopyaya çözülür.
- **Kod:** `src/catalog/library.ts` (depo, `partIndex`, `matesOf`, `suggestMates`, `addMate`, `removeMate`), yeni `src/ui/catalogFiles.ts`, `src/ui/CatalogDialog.tsx`, `src/drawing/sheet.ts` (`catalogView`), yeni çizim öğesi `pdf` (`display.ts`, `export/pdf.ts`). Proje dosya biçimi geriye uyumlu: yeni alanlar (`CatalogPart.views`, `CatalogPart.datasheet`) isteğe bağlıdır.

**Ölçülen:** testler **78/78** (yeni 7: yüz doğrulama geçişi, görünüm doğrulanmadı notu, çoklu eş ve iki yön, kopya parçada kimlik çözümü, eş önerisi, önden görünümde görsel, PDF görünümün PDF'e gömülmesi). Chrome'da: Düzenle sonrası katalog açık kalır ve arama metni korunur; eş arama ve görünüm ekleme çalışır; kütüphane sayfa yenilemesinden sonra kalır.

**2.6'da doğrulanmayanlar:** büyük (> 5 MB) datasheet ile IndexedDB kotası denenmedi; Edge'de denenmedi; insan kullanıcı testi yapılmadı; `ciktilar/` yenilenmedi (örnek projelerde görünüm dosyası yok, çıktı değişmez).
## 2.6.0'da değişenler — Denetim paneli

Tarih: 07.12.2026 · Taban: main (2.5.0). Ölçüm ortamı: Linux, Node 22, başsız Google Chrome.

- **Denetim sağ panelde.** “Denetim paneli” (dosya menüsü, komut kutusu, Publish) artık diyalog açmaz; panel en sağ sütunda açılır ve açık kalır. Bulguya tıklamak ilgili sayfayı panelin solunda açar (Inspector: wire, connector, pin, kablaj) ve nesneyi şemada / Units'te seçer. Hat dışı bulgularda (ör. mating part seçilmemiş) gerekçedeki connector yolu aranır. Çarpı (✕) paneli kapatır. Esc önce açılan sayfayı, sonra paneli kapatır.
- **Önceki / Sonraki.** Süzülmüş listede sıradaki bulguya geçer ve hattı şemada gösterir (ör. “2 / 10”).
- **Tek tık süzgeç.** Engel / İncele / Tümü / Çözüldü ve kural kodu (R-*) çipleri. Çipe ikinci tık süzgeci kaldırır.
- **Çözüldü işareti.** Bulgunun başındaki kutu işaretlenince bulgu “Çözüldü” listesine geçer; Engel/İncele sayılarına ve üst gezinme / Publish rozetlerine girmez. Kutu kaldırılınca geri gelir. Ctrl+Z ile geri alınır; `layout.resolved` içinde proje dosyasıyla saklanır (anahtar: kural + hat id + gerekçe). Gerekçe metni değişirse bulgu yeniden açık sayılır.
- Üretim onayı ve kablaj “açık madde” sayıları değişmedi: çözüldü işareti onları etkilemez (dürüstlük ilkesi; kalıcı muafiyet için kural paketindeki istisna kullanılır).

### Ölçülen

- `npm run typecheck`, `npm test` (72/72, yeni `tests/checks-panel.test.ts`), `npm run build` geçti.
- Başsız Chrome ile İHA örneği: panel açıldı (11 incele), bulguya tıklama hattın sayfasını panelin solunda açtı (panel açık kaldı), Sonraki seçimi şemadaki hatta taşıdı, bir bulgu çözüldü işaretlendi (İncele 11 → 10, Çözüldü 1), Esc paneli kapattı; konsol hatası yok.

### Doğrulanmayan

- İnsan kullanıcı testi ve Windows / Edge üzerinde deneme yapılmadı. `Demet/Demet.html` paket kopyası bu PR'da güncellenmedi (eşzamanlı PR'larla çakışmasın diye); merge sonrası `npm run build` ile yenilenmeli.

## 2.5.0'da değişenler — Teknik resim seti

Tarih: 07.12.2026 · Ölçüm ortamı: Linux, Node 22.23 (testler, örnek çıktılar, ölçek ölçümü), pdftoppm ile PDF görsel denetimi.

Kablaj drawing artık kurum teknik resim düzeninde, **çok sayfalı bir set** olarak üretilir. Her şey tek sayfaya sıkıştırılmaz; içerik yoğunsa sayfa bölünür.

- **Standart çerçeve (her sayfa):** A3/A4 bölge ızgarası (sütunlar sağdan 1–8 / 1–6, satırlar A–D), sağ altta title block (onay satırları HAZIRLAYAN … KONFİG. YÖN., genel birim/tolerans kutusu, üst takım/proje, logo alanı, boyut, CAGE, rev, doküman no, parça no, durum, ölçek, yayın tarihi, sayfa n/N), sağ üstte revizyon geçmişi ve sayfa rev durumu tablosu, sol üstte döndürülmüş DWG NO / SF kutusu, sol kenarda telif metni. Logo yüklenmemişse “LOGO” yer tutucusu çizilir. Başlıklar TR/EN iki dilli.
- **Sayfa sırası:** 1 Bağlantı şeması (ŞEKİL 1) → Kablaj görünümü (ŞEKİL 2) → Kesitler ve detaylar (sığmazsa ayrı sayfa) → Connector önden görünümleri → Notlar ve BOM (sayfa 1'e sığmazsa) → Wire list.
- **Bağlantı şeması:** uç kutuları solda ve sağda, kullanılan cavity ve sinyal satırlarıyla; hatlar düz ve 90° dönüşlü; splice ortada çubuk olarak. Hat etiketi: not bayrağı + wire no + gauge + boy (ör. “[1] W2-1 · 24 AWG · 1.250 mm”). Mating part ve kontak için BOM balonu. Sığmazsa hatlar uç çiftlerine göre gruplanır ve “ŞEKİL 1 (n. kısım)” sayfalarına bölünür.
- **Sayfa 1'de notlar ve BOM (sığarsa):** kutulu numaralı NOTLAR ve İŞLEMLER; çizimdeki bayraklar aynı numaraya bağlanır. Notlar ilgili sayfayı numarasıyla gösterir (ör. “wire listesindeki (Sayfa 4)”). Kullanıcının kablaj notları (`Harness.notes`) numaralı not olarak eklenir. İşlem referans doküman numarası modelde yok: “girilmedi” yazılır. BOM title block'un üstünde, başlık altta, kalem 1 başlığın hemen üstünde (SIRA NO, MİKTAR, TANIM, PARÇA NO, REV, KAYNAK, REF, NOT).
- **Kablaj görünümü:** iki uçlu kablaj düz demet; dallı kablaj ana güzergâh ve uç bacakları. Connector sembolü (backshell, gövde, kuplaj), uç etiketi kılıfı (P1, P2 …; etiket tekil değilse branch kodu), etiket bloğu (uç, connector yolu, mating part no), BOM balonları ve lider çizgileri, kablaj kimlik etiketi, boy ölçüleri (branch boyu yoksa turuncu “boy AÇIK”). Görünüm **ölçeksizdir**; ölçüler kaynaklı branch değerleridir.
- **Kesitler:** her uç bacağı ve ana güzergâh için kesit işareti (A-A, B-B …) ve kesit görünümü: demet içindeki wire'lar numaralarıyla dairesel dizilir (61 hattan fazlasında yalnız sayı).
- **Detay görünümleri:** her splice için (splice gövdesi, yalıtım kılıfı, giren wire'lar, BOM balonu) ve ilk uç için backshell detayı. Kablaj görünümünde detay dairesi ve harfi.
- **Connector önden görünümleri:** uç başına kart: doğrulanmış parça yüzü varsa gerçek yüz (anahtar, kullanılan cavity dolu); yoksa turuncu “ŞEMATİK DİZİLİM: gerçek cavity konumu değil” uyarısıyla dairesel dizilim. Altında Cavity / Wire / Sinyal / Karşı uç tablosu. Uzun tablo “(devam)” kartına bölünür.
- **Döndürülmüş metin:** çizim listesine `rot: 90` eklendi; SVG önizleme ve PDF aynı geometriyi kullanır.
- **Kod:** `src/drawing/sheet.ts` (set), yeni `sheetFrame.ts` (çerçeve), `sheetKit.ts` (balon, kutulu not numarası, ölçü çizgisi, tablo). Şema görünümüne (`route/`, `SchemaView`) dokunulmadı. Model ve proje dosya biçimi değişmedi.

**Ölçülen (Node):**

| Örnek | A3 sayfa | A4 sayfa |
|---|---|---|
| İki uçlu W2 (7 hat) | 4 | 5 |
| Dallı W1 (4 uç, 4 splice, 23 hat) | 6 | 9 |
| Yoğun fan-out W10 (14 uç, 32 hat) | 8 | 15 |
| Örnek İHA W7 (3 uç, 3 splice) | 5 | 8 |

- Tüm örnek kablajlarda (6 örnek proje, A3 ve A4) sayfa uyarısı 0; en küçük yazı 7 pt (yalnız gri alt başlıklar), çizim ve tablo 8 pt.
- Ölçek ölçümü (300 unit sentetik proje): sheet oluşturma medyan 298 ms (indeks kurulumu dahil), 1 kablaj PDF 1,5 s / 143 KB.
- Testler: **71/71** (main ile birleştirme sonrası) (yeni: çerçeve öğeleri her sayfada, sayfa 1 notlar + BOM ve sayfa bağlantıları, BOM balonları, dallı kablajda kesit ve detay sayısı, yoğun kablajda şema ve önden görünüm bölünmesi ve sayfa sırası, döndürülmüş metin SVG/PDF).

**Dürüst notlar:** Kablaj görünümü ölçeksizdir; modelde ana güzergâh segment boyları yok, yalnız branch boyu var. Backshell, ısıl daralan ve etiket parçaları modelde olmadığı için bunlara BOM balonu çizilmez; yalnız BOM'da olan kalemler (mating part, kontak, wire, splice) balonlanır. Onay satırlarına yalnız ONAYLAYAN (onay kaydı) yazılır; diğer roller elle doldurulur. CAGE kodu modelde yok (“—”).

**2.5'te doğrulanmayanlar:** arayüz önizlemesi tarayıcıda denenmedi (yalnız tip denetimi ve SVG üretim testi); fiziksel baskı yapılmadı; insan kullanıcı testi yapılmadı; `ciktilar/ornek-iha-dokuman-paketi.zip` yeniden üretilmedi (kablaj PDF'leri yenilendi).

## 2.4.0'da değişenler — Az dönüşlü şema, nokta düğüm, kart boyutu

Tarih: 07.12.2026 · Taban: 2.2.0 (2.3.0 geri alındı). Ölçüm ortamı: Linux, Node 22, başsız Google Chrome (SVG görüntüsü).

- **Splice ve hub tek kalın nokta.** Splice/hub artık çubuk ve halka değil; hattın üstünde tek dolu noktadır. Bu düğüme bağlı tüm hatlar aynı noktada biter. Rotalayıcı düğüm ucuna dört yönden girer (sol, sağ, üst, alt). Aynı düğümün hatları ortak bir gövde (trunk) paylaşabilir; gövdeden ayrılma noktasında aynı kalın nokta çizilir. Nokta yarıçapı bağlı en kalın hattan biraz büyüktür. Ekran, SVG ve PDF aynı çizimi kullanır.
- **Düğüm bir karşı portun hizasında.** Konumu elle verilmemiş splice/hub, bağlı connector portlarından birinin yüksekliğine oturur (en çok dalın aynı hizada olduğu yükseklik seçilir). Böylece en az bir dal düz girer.
- **Portlar karşı uca hizalanır.** Konumu elle verilmemiş portlar satır içinde karşı ucun yüksekliğine kayar. Satırlar örtüşüyorsa hat dönüşsüz gider. Port sırası karşı uca göre korunur.
- **Dönüş cezası arttı** (`turn` 64 → 128 px eşdeğeri): rotalayıcı daha az dönüşlü, uzun düz parçaları seçer.
- **Otomatik düzenle (Düzenle) geliştirildi.** İki aday ölçülür, az dönüşlü olan uygulanır: (A) katmanlı yerleşim + bu görünümde “Dönüşleri azalt” araması (kart kaydır, satır uzat, port kaydır), (B) mevcut yerleşim + aynı arama. Tek adımda geri alınır; sabitlenen kartlar yerinde kalır. Süre sınırı 7 s.
- **Connector gizliyken unit adı kartın ortasında** (yatay ve dikey; ekran, SVG, PDF).
- **Kartı kenarından boyutlandırma.** Kartın sol/sağ kenarı genişliği, üst/alt kenarı yüksekliği, köşesi ikisini birden değiştirir. Kayıt `layout.units[u].w/h` (yalnız çizim katmanı). Kart içeriğinden kısa ve 120 px'ten dar olamaz. Unit sağ tık → “Kart boyu ve portlar varsayılan” eski boyuta döner.
- `layout.flags.alignSplices` artık kullanılmaz (düğüm tek nokta). Eski dosyalarda bayrak zararsızdır; “Dönüşleri azalt” ve “Düzenle” bayrağı siler.

### Ölçülen (örnek projeler, kayıtlı yerleşim, yalnız rotalama değişikliği)

| Örnek / görünüm | Dönüş 2.2 → 2.4 | Düz hat 2.2 → 2.4 | Kesişim 2.2 → 2.4 | Rotasız 2.2 → 2.4 |
|---|---|---|---|---|
| İHA Physical | 198 → 127 | 0 → 7 | 188 → 193 | 0 → 0 |
| İHA Kablaj map | 146 → 110 | 0 → 6 | 110 → 100 | 0 → 0 |
| İHA Avionics | 62 → 60 | 0 → 0 | 35 → 35 | 0 → 0 |
| Dallı W1 Physical | 38 → 21 | 0 → 4 | 15 → 14 | 0 → 0 |
| Yoğun fan-out Kablaj map | 42 → 24 | 0 → 2 | 15 → 0 | 2 → 0 |

“Düzenle” sonrası (İHA, 7 s sınır): Kablaj map dönüş 110 → 83, düz 6 → 16; Avionics dönüş 60 → 42, düz 0 → 7 (kesişim 35 → 52). Physical'da iyileşme az (127 → ~125); süre sınırı büyük görünümde aramayı kısıtlıyor.

Testler: `npm run typecheck` temiz, `npm test` 66/66 (yeni: `tests/schematic-trunk.test.ts`, 7 test).

### Doğrulanmadı

- İnsan kullanıcı testi, Edge/Windows.
- Kenardan boyutlandırma ve imleç değişimi arayüzde elle denenmedi (arayüz otomasyonu yok); çekirdek geometri test ile doğrulandı.
- Gövdeden ayrılma noktası olan düğümde birden çok nokta görünür; bu noktaların hepsi aynı splice/hub'dır.

## 2.2.0'da değişenler — Sade şema ve düz hatlar

Tarih: 05.12.2026 · Ölçüm ortamı: Linux, Node 22.23 (rota ölçümleri ve testler), başsız Google Chrome + puppeteer-core (arayüz duman testi), 1600×1000 görüntü alanı.

- **Terim: Harness → Kablaj.** Arayüzde, bildirimlerde ve çıktı metinlerinde (drawing başlığı, BOM/ICD sütunu, MANIFEST, paket klasörü `2-kablaj/`) “Harness” yerine **Kablaj**: adım “3 Kablaj”, görünüm “Kablaj map”, “Kablajlar”. Sayıyla birlikte “5 wire” yerine **“5 hat”**. “Wire list”, “Wire type” gibi terimler İngilizce kaldı. Koddaki tür ve alan adları (`Harness`, `harnessId`) ve proje dosya biçimi değişmedi.
- **Kablaj map: kablaj adı kutu değil, etiket.** İki uçlu kablaj iki connector arasında **tek hat** olarak çizilir; adı (ör. “W1 · D1–D2”) hattın üstünde yazar ve hat yeniden rotalanınca etiket hatla birlikte gider. Çok uçlu kablajda uçlar küçük renkli bir ayrılma noktasında (hub) birleşir; kablaj adı bu noktanın üstünde yazar. Hub hâlâ sürüklenir; tıklayınca kablaj açılır. Tüm görünümlerde hat etiketleri çerçevesiz metindir (zemin rengi kenarla okunur). Sığmayan etiket önce segment ortasına, olmazsa numaralı işaretçiye gider.
- **Hatlar kesiksiz.** Hiçbir görünümde (ekran, SVG, PDF) hat kesikli çizilmez; tür yalnız **renk** ve kalınlıkla ayrışır. Analog (`--analog`) ve bilinmeyen (`--unknown`) türlere ayrı renk verildi; renkler `:root` değişkenlerinde, mevcut kablaj paletinden. Lejant gizlenebilir (önceki gibi).
- **Dönüşleri azalt (üst çubuk).** Hatları olabildiğince düz yapar:
  1. sabitlenmemiş kartları dikeyde kaydırır,
  2. kartı uzatır: connector satırının üstüne boşluk ekler (`layout.rowGap`),
  3. bağlantı noktalarını kart kenarı boyunca kaydırır; satır gerektiği kadar uzar (`layout.portOff`),
  4. splice/hub portlarını karşı connector portuyla aynı yüksekliğe alır (`layout.flags.alignSplices`).
  Böylece karşılıklı connector'lar karşı karşıya gelir. Arama, şema geometrisinin sanal kopyasında yapılır; adaylar gerçek rotalamayla doğrulanır ve yalnız dönüş azalırsa uygulanır (rotasız artmaz, kesişim en çok %25+2 artabilir). Tek adımda geri alınır. Unit sağ tık → “Kart boyu ve portlar varsayılan” bu görünümdeki uzatmayı sıfırlar. Kayıtlar görünüme özgüdür ve yalnız çizim katmanıdır.
- **Connector gizle/göster (üst çubuk, tüm şemalar).** Gizliyken kart yalnız etiket ve adı gösterir; bağlantısız connector yer kaplamaz, kart kısalır. Bayrak projeye kaydedilir (`layout.flags.hideConnectors`), dışa aktarım ve PDF aynı görünümü kullanır.
- **Branch adı gizle/göster (üst çubuk).** Gizliyken Kablaj map'te yalnız kablaj adları kalır (`layout.flags.hideBranches`).
- **Kablaj sekmesi liste görünümünde.** Kart ızgarası yerine tablo: kod, ad, statü, hat, branch, splice, uçlar, durum (engel, mating, açık madde), Aç / Üretim paketi / Haritada göster. Satıra tıklayınca kablaj açılır.
- **Inspector'da Geri.** Inspector ve drawing yan panelindeki listelerden tıklanarak gidilen sayfada (ör. kablaj → branch, wire → pin) X'in yanında **Geri** düğmesi çıkar ve önceki sayfaya döner. Dışarıdan yapılan seçim (şema, sol ağaç, arama) Geri yığınını temizler.
- **Açılır listede vurgu.** Hat (wire) ucunu değiştirirken Connector ve Pin listeleri artık menü olarak açılır; üzerinde durulan connector, pin (ve bağlı hatları) şemada geçici vurgulanır, drawing'de ilgili satır işaretlenir. Inspector'daki connector, pin, hat, kablaj ve branch satırlarının üzerine gelince de aynı vurgu olur. Pin listesinde dolu pinin hangi hatla dolu olduğu yazar.
- **Kaldırılan:** hat Inspector'ındaki “Test Connector’a çıkar” ve “Umbilical’a çıkar” düğmeleri (model komutu `breakoutNet` duruyor; arayüzden çağrılmıyor).

**Ölçülen (Node):**

`scripts/route-bench.ts` (6 örnek proje × 6 görünüm). Kablaj map dışındaki görünümlerin varsayılan çizimi 2.1.0 ile aynı (bayraklar kapalıyken). Kablaj map'te iki uçlu kablaj artık tek hat olduğu için hat sayısı 765 → 712:

| | 2.1.0 | 2.2.0 |
|---|---|---|
| Toplam kesişim | 1368 | 1340 |
| Toplam dönüş | 2086 | 1870 |
| Rotasız hat | 2 | 2 |
| Örnek İHA Kablaj map (kesişim / dönüş) | 129 / 218 (72 hat) | 110 / 146 (55 hat) |

`scripts/bend-bench.ts` — “Dönüşleri azalt”, önce → sonra (dönüş · düz hat · kesişim):

| Örnek / görünüm | Dönüş | Düz hat | Kesişim | Süre |
|---|---|---|---|---|
| İHA Comm | 50 → 38 | 0 → 6 | 27 → 27 | 0,8 s |
| İHA Ground/Return | 78 → 66 | 0 → 9 | 49 → 56 | 1,1 s |
| İHA Physical | 198 → 194 | 0 → 0 | 188 → 193 | 4,5 s |
| İHA Avionics, Kablaj map | değişmedi | | | 0,7 s / 2,6 s |
| Dallı W1 Avionics | 12 → 4 | 0 → 3 | 2 → 0 | 0,05 s |
| Dallı W1 Comm | 8 → 0 | 0 → 4 | 0 → 0 | 0,04 s |
| Yoğun fan-out Physical | 16 → 8 | 0 → 4 | 3 → 3 | 0,03 s |
| İki uçlu W2 (tüm görünümler) | 2–6 → 0 | tümü düz | 0 → 0 | < 0,01 s |

**Dürüst notlar:** Büyük örnek İHA projesinin Physical, Avionics ve Kablaj map görünümlerinde “Dönüşleri azalt” az ya da hiç iyileşme bulmadı: bu görünümlerde hatların çoğu splice'tan geçiyor ya da bir connector birden çok birime gidiyor; tek kart kaydırması hepsini birden düzleyemiyor. Bu durumda düğme “daha az dönüşlü yerleşim bulunamadı” der ve hiçbir şeyi değiştirmez. Physical görünümde arama 4–5 s sürebilir (gerçek rotalama doğrulaması). Kart genişliği değiştirilmez; yalnız yükseklik ve port konumu.

**Arayüzde otomasyonla denenen (başsız Chrome, örnek İHA, konsol hatası 0):** Kablaj map etiketleri, Branch adı gizle, Connector gizle, Comm görünümünde Dönüşleri azalt (Dönüş 50 → 38), Kablaj sekmesi listesi (27 satır), açık madde → branch → Geri ile kablaja dönüş.

**2.2'de doğrulanmayanlar:** insan kullanıcı testi yapılmadı; Microsoft Edge ve Windows'ta denenmedi; açılır liste vurgusu arayüz otomasyonuyla denenmedi (yalnız tip denetimi); `ciktilar/` örnek çıktıları yeniden üretilmedi.

- Testler: **59/59** (yeni `tests/schematic-simplify.test.ts`: kesiksiz hatlar ve ayrı tür renkleri, Kablaj map etiketleri ve branch adı gizleme, connector gizleme, satır boşluğu ve port konumu (undo ve dosya gidiş-dönüşü dahil), Dönüşleri azalt (dönüş azalır, rotasız artmaz, uygulanınca aynı ölçü, deterministik, sabit kart yerinde kalır), Inspector Geri yığını).

## 2.1.0'da değişenler — Schematic düzenleme

Tarih: 05.12.2026 · Ölçüm ortamı: Linux, Node 22.23 (rota ölçümleri ve testler), başsız Google Chrome + puppeteer (arayüz otomasyonu), 1600×1000 görüntü alanı.

- **Her şey sürüklenir, hatlar yeniden rotalanır.** Unit kartları, splice/hub düğümleri, hat etiketleri ve hat segmentleri sürüklenir. Bir hattın segmenti tutulup aşağı/yukarı (dikeyse sağa/sola) kaydırılır; güzergâh projeye kaydedilir (`layout.routes`, görünüme özgü). Kart taşınınca elle verilen güzergâhın ara parçaları yerinde kalır, uçlar portun yeni yüksekliğine kayar. Güzergâh bir kartın içinden geçecek hale gelirse o hat otomatik rotaya döner ve üst çubukta yazılır. Sağ tık → “Güzergâhı otomatiğe döndür”, “Etiketi yerine koy”, boş tuvalde “Tüm elle güzergâhları sıfırla”. Küçük projelerde (sahne < 90 ms) kart sürüklenirken hatlar canlı yeniden çizilir; büyüklerde bırakınca.
- **Snap aç/kapat (üst çubuk, kısayol G).** Açıkken 16 px ızgara görünür; kartlar, düğümler, etiketler, elle kaydırılan segmentler ve otomatik rotalanan hatların köşeleri ızgaraya oturur. Bayrak projeye kaydedilir (`layout.flags.snap`), böylece dışa aktarım ve PDF ekrandakiyle aynı ızgarayı kullanır. Izgaraya sığmayan sıkışık geçitlerde hat ikinci denemede 8 px adımla çizilir.
- **Rotalama: önce kesişmeme, sonra az dönüş.** Kesişim cezası artırıldı, port çıkışları iki doğrultuda sahibine ayrıldı (başka hat port çıkışının üzerinden geçemez), connector içindeki port sırası karşı ucun gerçek satır yüksekliğine göre (yukarı giden üstten, aşağı giden alttan). Ardından kesişimi olan hatlar diğerleri yerindeyken sökülüp yeniden çizilir (en çok 48 yeniden arama, süreye değil sayıya bağlı, sonuç deterministik). Aynı harness'ın paralel hatları ortak koridorda 16 px aralıkla yan yana toplanır (demetleme).
- **Port tarafı:** connector sağ tık → “Portları sola al / sağa al / otomatik”; unit sağ tık → “Yatay çevir”. Hat karşı uca kartın etrafından dolanmadan gider.
- **Kesişimleri azalt (üst çubuk) ve canlı kalite göstergesi.** Üst çubukta “Kesişim N · Dönüş M” sürekli görünür; kart sürüklenirken “Kesişim 12 → 9” biçiminde canlı değişir. “Kesişimleri azalt” sabitlenmemiş kartlar için kaydırma ve yer değiştirme dener, en iyi adayı gerçek rotalamayla doğrular; yalnız gerçekten iyileşirse uygular (tek adımda geri alınır), aksi halde “daha iyi yerleşim bulunamadı” der.
- **Çoklu seçim:** Shift+sürükle kutu seçimi, Shift+tık ile ekle/çıkar, Ctrl+A tümü. Seçili kartlar birlikte sürüklenir, ok tuşlarıyla birlikte taşınır, birlikte silinir (onaylı). Üstte çıkan çubukta sola/sağa/üste/alta hizala, yatay/dikey ortala, yatay/dikey eşit dağıt.
- **Üzerine gelince:** hattın tüm neti vurgulanır, ipucunda wire kodu, net adı ve A → B uçları (en çok 6 wire, kalanı sayı olarak).
- **Lejant ve filtre:** sol altta görünümdeki hat türleri (Harness map'te harness'lar) renk ve çizgi biçimiyle; birine tıklayınca o öne çıkar, diğerleri soluklaşır. Gizlenebilir, tercih hatırlanır.
- **Mini harita ve Geri al / Yinele düğmeleri:** sağ altta tüm şemanın küçük görünümü ve görünür alan çerçevesi; tıklayınca/sürükleyince oraya gidilir. Alt araç çubuğunda Geri al ve Yinele.
- **Inspector:** sağ üstte belirgin X (Esc ile de kapanır), başlık kaydırınca sabit kalır. Wire'ın A ve B ucu Inspector'dan değiştirilir: connector ve cavity seçilir, her aday karşı uçla kural denetiminden geçer; engelli adaylar seçilemez (gerekçesi yazılır), “incele” adaylar işaretlenir. Segment (birden çok wire) ve architecture hattında “Bağlantılar” listesi: her wire'ın iki ucu, tıklayınca o wire'ın düzenleyicisi.
- **Hata önleme:**
  - Connector'dan sürüklerken tüm hedefler renklenir: yeşil uygun öneri var, sarı incele, kesikli çerçeve otomatik öneri yok (elle eşlenebilir), kırmızı hiçbir pin çifti kurulamaz (aynı connector, boş pin yok, tüm hat türleri uyuşmuyor). Kırmızı hedefe bırakılınca eşleme açılmaz, gerekçe gösterilir. “Bağla…” penceresindeki liste de aynı rozetleri taşır.
  - Kart başka kartın üzerine bırakılamaz: grup birlikte en yakın boş yere kayar ve bildirilir. Ok tuşuyla başka karta çarpılmaz. Hizalama sonrası çakışan kart en yakın boş yere kayar.
  - Elle kaydırılan segment bir kartın ya da splice'ın içinden geçecekse önizleme kırmızı olur ve güzergâh değişmez.
  - Wire etkileyen silmeler önce onay ister: kaç unit/connector/pin/wire, hangi harness'lar etkilenecek. Her taşıma, hizalama, segment/etiket/port tarafı değişikliği ve silme sonrası bildirimde “Geri al” düğmesi.
- Yardım penceresine yeni kısayollar eklendi (G, Shift+sürükle, Ctrl+A, hat/etiket sürükleme).

**Ölçülen (Node, `scripts/route-bench.ts`, 6 örnek proje × 6 görünüm, 765 hat):**

| | 2.0.0 | 2.1.0 (Snap kapalı) | 2.1.0 (Snap açık, 16 px) |
|---|---|---|---|
| Toplam kesişim | 1975 | 1368 (−%31) | 1751 (−%11) |
| Toplam dönüş (bend) | 1866 | 2086 (+%12) | 2475 (+%33) |
| Rotasız hat | 2 | 2 | 2 |
| Eş-doğrusal çakışma | 0 px | 0 px | 0 px |

Örnek İHA projesi: physical kesişim 294 → 188, harness map 182 → 129, Avionics 50 → 35. Büyük proje ölçümü (`npm run perf`, alt sistem sahnesi 20 kart, üst üste binen kartlarla): bu makinede medyan 38 ms, rotasız 0 (2.0.0 ölçümü başka donanımda alındığından süre karşılaştırılmadı). Örnek İHA physical sahnesi Node'da ~0,4–0,7 s (2.0.0'da ~0,15 s); Snap aç/kapat arayüzde ~0,5 s.

**Dürüst notlar:** Kesişim azaltılırken dönüş sayısı arttı (kesişimden kaçmak için dolanma). Snap açıkken ızgara kabalaştığı için hem kesişim hem dönüş Snap kapalıya göre daha yüksek. “Kesişimleri azalt” örnek İHA physical görünümünde 1,2 s içinde gerçek rotalamayla daha iyi aday bulamadı (harness map'te 129 → 119 ölçüldü, Node). Rotalama 2.0.0'a göre yavaş; çok büyük sahnede (yüzlerce hat) sürükleme sonrası bekleme hissedilebilir.

**Arayüzde otomasyonla denenen (başsız Chrome, örnek İHA, konsol hatası 0):** Snap aç/kapat, unit sürükleme ve geri al bildirimi, segment sürükleme (geçersizde uyarı, geçerlide kayıt), hover ipucu ve net vurgusu, Shift+kutu seçimi ve “Üste hizala”, connector'dan sürüklemede hedef renkleri ve engelli hedefe bırakınca gerekçe, Inspector X ile kapanma, wire A ucunu Inspector'dan değiştirme, sağ tık “Portları sola al”, “Kesişimleri azalt”, lejant odağı, silme onayı ve Vazgeç, Geri al düğmesi, mini haritaya tıklayarak gezinme.

**2.1'de doğrulanmayanlar:** insan kullanıcı testi yapılmadı; Microsoft Edge ve Windows'ta denenmedi; dokunmatik ekran ve 1366 px altı genişlik denenmedi; `ciktilar/` örnek çıktıları yeniden üretilmedi (2.0.0 rotalamasıyla kalır).

- Testler: **52/52** (yeni `tests/schematic-ux.test.ts`: segment kaydırma, elle güzergâhın kaydı/undo/dosya gidiş-dönüşü ve kart taşınınca uyumu, Snap ızgarası, port tarafı, etiket kayması, sök-yeniden-çiz, determinizm, demetleme, wire ucu değiştirme ve engelde modelin değişmemesi, connector uyumluluğu, çakışma koruması, Kesişimleri azalt).

## 2.0.0'da değişenler

- **Ad: Demet.** “Örgü” yerine **Demet** — kablo demeti (wire bundle/harness) için atölyede kullanılan sözcük. Logo: üç iletkenli bir demet “D” harfini çizer, sarı şerit kablo bağıdır (`demet-logo.svg`). Dosya uzantısı `.demet.json`; `.yada.json`, `.orgu.json` ve `.ulgen.json` açılmaya devam eder.
- **Yeni arayüz: 4 adımlı akış.** Üst çubukta **1 Units → 2 Schematic → 3 Harness → 4 Publish** (klavyede 1–4). Solda unit ve harness ağacı (harness'lar renk kodlu), sağda bağlama duyarlı Inspector. Sol ve sağ paneller sürüklenerek genişletilir (genişlik hatırlanır). Bütün açılır menüler, bağlam menüleri ve diyaloglar en üst katmanda (portal) açılır; panel içinde kırpılmaz.
- **Terimler İngilizce:** Unit, Connector, Pin, Wire, Harness, Branch, Splice, Mating part, Wire list, BOM, Test procedure, Schematic… Türkçe yalnız açıklama cümlelerinde.
- **Schematic'te her şey seçilebilir ve silinebilir:** unit, connector, pin, wire, harness hattı (branch), hub, splice, net. Seçip **Delete**; her silme Ctrl+Z ile geri alınır (arayüzde denendi: W22/D2 silindi → 141→139 wire → Ctrl+Z → 141). Çizgilerin tıklama alanı zoom'dan bağımsız 14 px.
- **Sağ tık bağlam menüsü:** unit (Düzenle, Connector ekle, Datasheet ekle, Şablon olarak kaydet, Konumu sabitle, Sil), connector (Device/Mating part seç, bağla, sil), hat, hub/splice ve boş tuval (Unit ekle, Otomatik düzenle) için ayrı menüler.
- **Harness map — yeni bakış:** her harness tek bir **hub** düğümü ve ondan connector'lara giden renkli branch'ler olarak çizilir; hat kalınlığı wire sayısıyla büyür, hub'da “W7 · 12 wire” yazar. Hub ve splice düğümleri **sürüklenerek** taşınır, konum projeye kaydedilir. Hub'a çift tık → harness drawing.
- **Otomatik düzen:** katmanlı yerleşim (hub'lardan sütunlar, barycenter sıralama, connector satır hizası) + ızgara A* rotalama, durak rezervasyonu, eş-doğrusal çakışma yasağı. Örnekte harness map: ortalama büküm 2,86 → 2,53, kesişim ~179 → ~140; physical görünüm kesişim 286 → 273. Tüm görünümlerde rotasız 0, çakışma 0 px. **Dürüst not:** physical görünümde büküm sayısı (~2,7/hat) belirgin düşmedi.
- **Mating kontrolü:** her connector satırında rozet — mating part boş → **sarı**, seçili ama uyumsuz (shell, insert, cinsiyet, kontak) → **kırmızı**, uyumlu → yeşil. Harness kartlarında “mating boş / uyumsuz” sayaçları; denetimde R-MATE kuralı. AWG kontak aralığı dışındaysa R-AWG.
- **Katalog (484 kayıt):** MIL-DTL-38999 Seri III (348), MIL-DTL-26482 Seri I (76), D-Sub standart (20) ve yüksek yoğunluk (20), Micro-D (18); 2–150 pin. Kayıtlar insert düzenleme tablolarından üretildi (Amphenol, Glenair, ITT Cannon vb. üretir). Parça seçilince pin sayısı, kontak boyu, crimp/PCB, AWG aralığı, pin/socket, plug/receptacle ve **eş parça** kendiliğinden dolar; boş connector'a pinler açılır. **Kurum kütüphanesi:** ekle, düzenle, sil, CSV/JSON dışa aktar, JSON içe aktar.
- **Datasheet ekleri:** unit ve connector'a PDF/görsel eklenir (15 MB'a kadar, proje dosyasına gömülü, çevrimdışı), Inspector'dan tıklayınca açılır pencerede görüntülenir (arayüzde denendi: PDF görüntüleyici açıldı), indirilebilir.
- **Harness adımı:** tüm harness'lar kart olarak (wire/branch/splice sayısı, engel, mating durumu, açık madde); “Aç” ile drawing ekranın içinde, “Üretim paketi” tek tık.
- **Publish adımı:** 6 mimari görünüm küçük resimleri (harness map dahil), tablolar (ICD, proje BOM) ve harness başına üretim paketleri; tek tık doküman paketi (örnekte 146 dosya, harness map SVG/PDF dahil).
- Testler: **37/37** (çekirdek, geometri, sheet, avionics, yeni özellikler: harness/splice silme ve geri alma, mating durumları, katalog aileleri/AWG/eş eşlemesi, dosya eki ve hub konumunun kayıtla taşınması, harness map rotalama ve otomatik düzen).

**2.0'da doğrulanmayanlar:** katalog kayıtları DLA/üretici föyüyle karşılaştırılmadı (hepsi “doğrulanmadı”, üreticiye özel PN üretilmedi); ZIP indirme ve panoya kopyalama test tarayıcısında tetiklenmedi (paket içeriği Node'da doğrulandı); 1366 px altı genişlikte düzen denendi (1024 px), 800 px altı denenmedi.

## 1.2.0'da değişenler

- **RS-422 tabanlı haberleşme ve otomatik çaprazlama.** Her birim pinlerini kendi diliyle tanımlar: TX+/TX− (verici, çıkış), RX+/RX− (alıcı, giriş); iki uç aynı **bağ** adını taşır (ör. `FC-IMU`). Otomatik bağla, TX'i karşı birimin aynı polariteli RX'ine kendisi bağlar; kullanıcı inisiyatifine bırakılmaz. Üç ve daha fazla uçlu bağlarda (PPS dağıtımı, izleme uçları) alıcının dinlediği verici “Kanal / dinlenen” alanından okunur; belirsizse bağlanmaz ve gerekçe yazılır.
- **RS-422 kuralları (bağlantı ve çıktı denetiminde aynı):** TX–TX engel, RX–RX engel, ters polarite (TX+→RX−) engel, farklı bağ “incele”; net düzeyinde tek sürücü, en az bir alıcı, tek polarite, 10 alıcı sınırı; bağ bütünlüğü (diferansiyel çiftin yalnız bir bacağı bağlanırsa engel).
- **Örnek proje (13 birim, 41 konnektör):** Uçuş Bilgisayarı, Güç Ünitesi, Ataletsel Ölçüm Birimi, Küresel Konumlandırma Sistemi, Hava Veri Bilgisayarı, Kontrol Tahrik Sistemi, 4 Servo Eyleyici, Telemetri, **Göbek Bağı** ve **Test Konnektörü**. 16 RS-422 bağı (FC–IMU/GNSS/ADC/CAS/TLM/PSU, CAS–SRV1…4, FC–GSE ve TLM–GSE göbek bağı üzerinden, IMU/GNSS/ADC bakım bağları test konnektörüne), GNSS PPS çoklu alıcı dağıtımı, test konnektöründe FC→IMU, FC→CAS ve PPS izleme uçları, GSE 28 V besleme ve güvenlik ayrıkları (göbek bağı döngüsü, ARM inhibit, reset). Sonuç: 141 tel, 9 splice, 27 kablaj, atlanan net 0, kural engeli 0; tüm görünümler rotalı ve çakışmasız.
- **Göbek bağı / test konnektörü araçları:** Birim ekle menüsünde “Göbek bağı ekle” ve “Test konnektörü ekle”. Tel panelinde “Test konnektörüne çıkar” / “Göbek bağına çıkar”: neti ilk boş cavity'ye splice'lı dalla çıkarır; RS-422 hattında uç otomatik olarak alıcı olur, polariteyi ve dinlenen vericiyi alır (arayüzde denendi: TST/J1/16, RX+, GNSS).
- **Sendeyiz eklemeleri:** *Denetim paneli* (üst çubukta engel/incele sayacı, kurala göre süzme, bulguya tıklayınca tele gitme); *ICD arayüz tablosu* (XLSX: net başına sürücü/alıcı uçlar, bağ, polarite, kablaj, teller; bağ özeti) — Dosya menüsünde ve doküman paketinde; tel panelinde RS-422 verici/alıcı özeti.
- Denetimde kalan 11 “incele” maddesi R-CURRENT'tir: kural paketinde kaynaklı ampasite tablosu tanımlanmadıkça akım yeterliliği bilerek açık bırakılır.

## 1.1.0'da değişenler

- **Ad ve logo:** Ürün adı **Örgü** (kablaj örgüsü). Logo özgün çizimdir: kıvrık çift tel halkasından bir “Ö”, üstte iki konnektör pini (`kaynak/assets/logo/orgu-logo.svg`). Dosya adları `Orgu.html`, `.orgu.json`; Yada 1.0 `.yada.json` dosyaları açılmaya devam eder.
- **Tek “Örnek aç” butonu:** Uçuş Bilgisayarı, Güç Ünitesi, Ataletsel Ölçüm Birimi, Küresel Konumlandırma Sistemi, Kontrol Tahrik Sistemi ve Telemetri. Her birimde 3–4 konnektör (toplam 21), ICD tarzı net adlarıyla pin atamaları: çift beslemeli 28 V güç ve dönüşleri, RS-422 (IMU, GNSS, telemetri), CAN-A/CAN-B, Ethernet, PPS dağıtımı, ayrık denetim, ekranlar ve test/bakım pinleri. Kablolama uygulamanın Otomatik bağla aracıyla üretilir: 50 tel, 4 splice, 9 kablaj, kural engeli 0, tüm görünümler rotalı ve çakışmasız (`tests/avionics.test.ts`).
- **Tek tık araçlar (en az giriş):**
  - *Otomatik bağla:* aynı net adını taşıyan uçları bağlar; 3+ uçlu adları splice'lı dal yapar; engelleri ve tek uçlu adları gerekçesiyle listeler.
  - *Kurum tel varsayılanları:* tel tipi/kesit/renk hat türünden gelir (kural paketinde düzenlenir).
  - *Otomatik öneriler:* kablaj parça ve pafta numarası proje numarasından, eş parça cihaz parçasının katalog eşinden gelir.
  - *Doküman paketi:* tek ZIP'te 5 mimari görünüm (SVG + A3 PDF), her kablaj için teknik resim PDF, tel listesi, BOM, test taslağı (PDF+CSV), proje BOM’u (XLSX), kaynak model ve MANIFEST (örnekte 54 dosya).
  - *Üretim paketi:* teknisyene tek kablajın dosyaları tek ZIP.
  - *Görseli kopyala:* mimari görünüm yüksek çözünürlüklü PNG olarak panoya; tarayıcı izin vermezse PNG indirilir.
- **Genel aviyonik görünümü** konnektör çifti başına tek işlevsel arayüz hattına indirildi (örnekte 28 → 12 hat).
- **Açılır kutular** tek tip tasarıma getirildi; buton, çip, etiket ve tablo hücrelerinde taşma düzeltildi. Birim, şema, kablaj denetçisi, teknik resim önizlemesi ve kural paketi ekranlarında otomatik taşma denetimi temiz.
- Doğrulanmayanlar: “Görseli kopyala”nın panoya yazması ve ZIP indirme, test tarayıcısında indirme/pano izni gerektirdiği için tetiklenmedi; paket içeriği Node testinde doğrulandı.

## Girdi verisi hakkında önemli not

İstekte sözü edilen ekler (önceki Yada sürümleri, `.ulgen.json` dosyaları, 49 işlemli eski görev, 133 px örtüşmeli üç birimli örnek) bu çalışma oturumunda bulunmuyordu. Bu nedenle:

- `.ulgen.json` dönüştürücüsü, yaygın Türkçe/İngilizce alan adlarını tanıyan dayanıklı bir eşleme tablosuyla yazıldı ve **sentetik** bir eski dosyayla test edildi (`ornekler/eski-surum-ornek.ulgen.json`). Gerçek eski dosyayla doğrulanmadı.
- 133 px vakası, tarif edilen geometriye göre (A solda iki konnektörlü, B üstte, C altta) yeniden kuruldu.
- 49 işlemli eski görev birebir tekrarlanamadı; yeni sürüm ölçümü 35 işlem hedefine göre verildi.

## A. İlk iş (gerçek arayüzde, uygulama içi işlem sayacıyla)

Sayım kuralı: her tıklama, her alan girişi (yaz + Enter/odak kaybı = 1), her yapıştırma, her sürükleme ve her kısayol 1 işlem. Sayaç uygulamaya gömülüdür (`window.__yadaOps`).

| Akış | İşlem | Dağılım | Otomasyon süresi |
|---|---|---|---|
| Sıfırdan: yeni proje → A (J1, J2), B (J1), C (J1) → pin tablolarını yapıştır → A/J1→B/J1 ve A/J2→C/J1 sürükle-bağla → W1 teknik resim | **21** (hedef ≤ 35) | 11 tıklama, 4 alan, 4 yapıştırma, 2 sürükleme | 118 s (araç gecikmesi dahil, insan süresi değildir) |
| Kayıtlı şablonla aynı iş | **15** | 12 tıklama, 1 alan, 2 sürükleme | 18 s |

Sıfırdan akışta bir “Sığdır” tıklaması gereksizdi; sonradan şema görünümüne girerken otomatik sığdırma eklendi. Pinler yapıştırma ile girildi (4 pin/konnektör); pinleri tek tek yazmak işlem sayısını artırır.

## B. Geometri (otomatik testler, `tests/geometry.test.ts`)

| Vaka | Sonuç |
|---|---|
| Üç birimli vaka | Örtüşme **0 px**, A'da iki ayrı port (farklı y), iki rota, kart içinden geçen segment yok |
| Kimlik ve giriş sırası değiştirildi | Rota geometrisi birebir aynı |
| Kaydet → yeniden aç | Rota geometrisi birebir aynı |
| Engelli çıkış (C kartı A portunun önünde) | 0 px, tüm kenarlar rotalı |
| Çakışan kilitli kartlar | İlk denemede rota yok; alternatif yön (karşı kenardan çıkış) ile 2/2 rotalandı |
| Yoğun fan-out (8 uç) | 8/8 rotalı, 0 px, 5 kesişim (boşluklu çizim), sığmayan 2 etiket numaralı işaretçiyle |
| Gerçek splice (dallı W1) | 4 splice düğümü, 16 kenar, 16/16 rotalı, 0 px; her tel bir kenarda temsil ediliyor |

Her beklenen fiziksel kenar sahnede ya rotalı ya da kimliği ve iki ucu yazan açık uyarıyla (kesik kırmızı çizgi) bulunur; test bunu `rotalı + uyarılı = beklenen` olarak doğrular.

## C. Üretim okunurluğu

Dosyalar `ciktilar/` klasöründe, uygulamanın kendi çizim ve PDF modülleriyle üretildi.

| Çıktı | Sayfa | Not |
|---|---|---|
| `W2-A3.pdf`, `W2-A4.pdf` | 1 / 1 | İki uçlu, 7 tel; doğrulanmış örnek yüz görünümü (YDX-ÖRNEK, gerçek parça değil), pin eşlemesi, tel tablosu |
| `W1-A3.pdf` | 2 | Sayfa 1: ana güzergâh, D1–D4 çağrıları, SP1–SP4, 23 telin tamamı; sayfa 2: uç detayları ve ana paftaya dönüş referansı |
| `W3-yuz-eksik-taslak-A3.pdf` | 1 | Doğrulanmış yüz yok → okunur pin listesi; eş parça seçilmemiş uç kırmızı; durum TASLAK |

- **W1-23 izi:** tablo satırı “W1/SP4 → D/J1/12, dal D4”; D4 kutusu “Teller: … W1-23”; SP4 altında “W1-15, W1-22, W1-23”. Önizlemede “W1-23” araması bu üç yeri vurgular (arayüzde denendi).
- Gerçek A3 (1190,55 × 841,89 pt) ve A4 sayfa boyu; vektör çizgi; gömülü Noto Sans ile aranabilir/seçilebilir metin; Türkçe karakterler doğru (PDF metin çıkarımıyla kontrol edildi).
- Yazı boyu: çizim etiketleri ve tablolar ≥ 8 pt; yalnız antet alt başlıkları 7 pt gri.
- Gri ton: hat türleri tabloda metinle, mimaride desen + etiketle ayrışır; splice dolu düğüm. Fiziksel gri ton baskı **yapılmadı**.
- BOM ve PDF aynı model özetini (Kaynak model …) ve aynı tel/uç kayıtlarını kullanır; BOM satırları “Model kayıtları” sütununda kaynak tel/dal/splice kodlarını listeler.

## D. Model ve kural (otomatik testler, `tests/core.test.ts`)

Güç–haberleşme engeli (“A/J1/2 haberleşme, C/J1/2 güç. Hat türleri uyuşmuyor.”), belirsiz eşlemenin açık bırakılması, açıklanabilir toplu bağlama, dal ekle → geri al → yinele, izin dışı ikinci sonlandırma engeli, eksik tür verisinin “İncele” taslağı olarak taşınması, eski dosya aktarımı → kaydet → aç (model özeti aynı), işlem yarıda hata verirse modelin değişmemesi: **27/27 test geçti**.

## E. Ölçek ve çevrimdışı çalışma

Sentetik proje: 300 birim, 2.000 konnektör, 40.000 pin, 15.000 tel, 750 kablaj (14 MB).

| Ölçüm | Tarayıcı (Chromium 156) | Node çekirdeği |
|---|---|---|
| Açılış (okuma + doğrulama + indeks + ilk çizim) | 1,24 s (ilk), 0,43 s (önbellekli) | 0,41 s (n=3) |
| Arama (10 sorgu × 5) | medyan **31 ms**, p95 36 ms (hedef 200 ms) | medyan 59 ms (n=100) |
| Pin görünümü (seçim + çizim) | medyan 133 ms (n=5) | 0,01 ms veri erişimi |
| Karşı uca git | medyan 131 ms (n=5) | < 1 ms |
| Alt sistem şeması açılışı (20 birim) | 133 ms | 25 ms sahne |
| Pan/zoom kare süresi | medyan 33 ms, p95 50 ms, ilk karede tek 1,0 s sıçrama (n=30) | — |
| Seçili teli izleme | 65 ms | — |
| PDF önizleme açılışı | 1,27 s | sahne 0,32 s + PDF 0,46 s |

Darboğazlar: (1) her anlamsal düzenlemeden sonra tam indeks yeniden kurulumu (~0,26 s, 40.000 pinde); artımlı indeks gerekli. (2) Pan/zoom'da Preact yeniden çizimi; dönüşümün doğrudan DOM'a uygulanması kare süresini düşürür. (3) Önizlemede sayfa SVG'sine gömülü yazı tipi. Ağır hesap henüz işçiye (Web Worker) taşınmadı. 80 birimin üstünde şema, tüm projeyi tek tuvalde rotalamak yerine alt sistem/kablaj kapsamıyla açılır.

**Çevrimdışı:** paket hiçbir CDN, uzak font veya telemetri içermez; içerik güvenlik politikası `connect-src 'none'` ile ağ isteklerini engeller (denendi: `fetch` reddedildi). Oturum boyunca ağ kaydında yalnız `127.0.0.1` yüklemeleri var, dış istek **0**.

**Açılış yolları:** Yerel başlatıcı (`Orgu-Yerel-Baslat.cmd`, yalnız 127.0.0.1) ile açılış denendi ve çalıştı. **Gerçek `file://` çift tıklama açılışı bu ortamda doğrulanamadı** (test tarayıcısı `file://` açamıyor); Chrome/Edge'de çift tıklayarak denenmeli. Proje oluştur → düzenle → tarayıcıyı yeniden yükle sonrası kurtarma kopyası korundu (3 birim, 2 kablaj, 8 tel). Dosyaya kaydetme (File System Access iletişim kutusu) otomasyonda denenmedi.

**Erişilebilirlik:** Arayüz metin/zemin çiftleri ölçüldü, hepsi ≥ 4,5:1 (en düşük 5,34:1; `ciktilar/kontrast-olcumu.json`). %125 ve %200 yakınlaştırma ile tam klavye akışı (birim → konnektör → pin) tasarlandı fakat ölçülerek doğrulanmadı.

## Katalog kapsamı (`ciktilar/katalog-kapsami.csv`)

- MIL-DTL-38999 Seri III: 5 kayıt (D38999/26WB35SN, /20WB35PN, /24WB35PN, /26WD35SN, /20WD35PN) ve iki M39029 kontak. Parça numarası yapısından girildi; DLA detay föyüyle sayfa karşılaştırması yapılmadığı için **tüm doğrulama alanları “doğrulanmadı”**, yüz verisi yok.
- MIL-DTL-83513: yalnız /01 ve /02 detay föyü düzeyinde kayıt; tahmini dash numarası eklenmedi.
- YDX-ÖRNEK kayıtları gerçek parça değildir; yüz görünümü çizimini göstermek için vardır.

## Açık maddeler ve yeniden üretme adımları

| Madde | Durum | Yeniden üretme / sonraki adım |
|---|---|---|
| Gerçek `.ulgen.json` ile dönüştürücü | Doğrulanmadı | Eski dosyayı Proje aç ile açın; rapordaki aktarılmayan alanlara göre `src/io/legacy.ts` `FIELD` tablosunu genişletin |
| 49 işlemli eski görevle birebir karşılaştırma | Yapılmadı | Eski görev adımları verildiğinde aynı sayaçla (`__yadaResetOps()` → görev → `__yadaOps`) ölçün |
| `file://` çift tıklama, Edge, fiziksel A3/A4 ve gri ton baskı, insan kullanıcı testi | Yapılmadı | `Örgü/Orgu.html` çift tıklama; `ciktilar/*.pdf` gerçek ölçekte yazdırma |
| Katalog doğrulaması (DLA föyü, üretici çizimi, yüz verisi) | Kurumca yapılmalı | Katalog → kayıt seç; `verification` ve `source.page/approval` güncellenir |
| Akım kuralı | Net düzeyinde toplam yük; segment bazlı aşağı akış birikimi yok | Kural paketinde kaynaklı ampasite tablosu tanımlanmadıkça kontrol “açık” kalır |
| İster ilişkilendirme arayüzü | Veri modeli var, arayüz yok | — |
| Artımlı indeks, Web Worker, pan/zoom optimizasyonu | Yapılmadı | `npm run perf` ile ölçün |
| Hat etiketi–hat çakışması | Etiketler kart ve diğer etiketlerle çakışmaz; hat üzerine binebilir | — |

## Kapanış sorusu

“Yeni bir proje geldiğinde birimleri bir kez tanımlayıp, aynı gün tekrar çizmeden hem dokümana koyacağım aviyonik mimariyi hem teknisyenin kullanacağı kablaj teknik resmini alabiliyor muyum?”

Evet, bu sürümün kapsamında: aynı modelden 21 işlemde (şablonla 15) W1 teknik resmi açıldı; aynı model `ciktilar/` altındaki mimari SVG/PDF, W1/W2/W3 PDF'leri, BOM XLSX/CSV ve test taslağını üretti. Üretime esas statü için kurum katalog doğrulaması, parça numaraları, kaynaklı boylar ve onay kaydı hâlâ gerekli; uygulama bunları her paftada “açık üretim maddesi” olarak listeler ve TASLAK statüsünü korur.
