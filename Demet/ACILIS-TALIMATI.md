# Demet — Açılış talimatı

Demet kurulum gerektirmez. İnternet, Node veya Python gerekmez.

## 1. Normal açılış

1. ZIP dosyasını bir klasöre çıkarın (ZIP içinden çalıştırmayın).
2. `Demet/Demet.html` dosyasına çift tıklayın. Chrome veya Edge'de açılır.
3. Açılış ekranında proje adını yazıp **Yeni proje**ye basın, **Proje aç** ile bir `.demet.json` dosyası seçin veya **Örnek aç** ile 13 unit'lik RS-422 örneğini açın.

## 2. Kurum politikası dosya açılışını engellerse

`Demet/Demet-Yerel-Baslat.cmd` dosyasına çift tıklayın. Yalnız bu bilgisayardan (127.0.0.1) erişilebilen küçük bir yerel sunucu açar ve Demet'i tarayıcıda başlatır. Ağdan erişilemez, yönetici hakkı istemez. İş bitince siyah pencereyi kapatın.

## 3. Dört adım (üst çubuk, klavyede 1–4)

1. **Units** — **Unit ekle** → ad → Enter. **Connector ekle** → **Device part seç**: katalogdan parça seçince pin sayısı, kontak, AWG aralığı, pin/socket, plug/receptacle ve mating part kendiliğinden dolar. Pin tablosunu Excel'den yapıştırın (Pin, Signal, Type). RS-422 pinlerini cihazın kendi diliyle yazın (TX+, TX−, RX+, RX−), iki uca aynı **link** adını verin; çaprazlamayı Demet yapar.
2. **Schematic** — **Otomatik bağla** → **Hepsini bağla**. Görünümler: Kablaj map, Physical, Avionics, Comm, Power, Ground/Return. Her şeye tıklayıp seçebilir, **Delete** ile silebilir, **sağ tık** ile o nesnenin menüsünü açabilirsiniz. Unit kartlarını, kablaj hub'larını ve splice'ları sürükleyin; **Düzenle** düğmesi otomatik yerleşim yapar. **Dönüşleri azalt** hatları olabildiğince düz yapar. **Connector** ve **Branch adı** düğmeleri görünümü sadeleştirir. Her işlem **Ctrl+Z** ile geri alınır.
3. **Kablaj** — tüm kablajlar liste olarak; connector satırındaki rozet: **sarı** = mating part seçilmemiş, **kırmızı** = uyumsuz, **yeşil** = uyumlu. **Aç** → drawing, **Üretim paketi** → teknisyene tek ZIP.
4. **Publish** — **Doküman paketini indir**: mimari görseller (SVG + A3 PDF), her kablaj için drawing PDF, wire list, BOM, test procedure, proje BOM'u, ICD tablosu, MANIFEST. Küçük resme tıklayın → SVG/PNG/PDF veya **Görseli kopyala** → Word/PowerPoint'te Ctrl+V.

**Datasheet:** unit veya connector seçin → sağ panel **Dosya ekle (PDF, görsel)**. Dosya proje içine gömülür; adına tıklayınca açılır pencerede görüntülenir.

**Paneller:** sol ve sağ panelin kenarını sürükleyerek genişletin. **Ara** kutusu (Ctrl+K) nesneleri ve komutları bulur.

## 4. Kaydetme

- **Kaydet (Ctrl+S)**: Chrome/Edge bir kayıt yeri sorar; sonraki kayıtlar aynı dosyaya yazılır. Kayıt sırasında hata olursa son başarılı dosya korunur.
- Tarayıcı dosya erişimine izin vermezse proje **İndirilenler** klasörüne indirilir.
- Demet her değişiklikten sonra tarayıcıda bir **kurtarma kopyası** tutar. Bu kopya kalıcı proje dosyası değildir; paylaşmak için **Kaydet** kullanın.
- Kurum kütüphanesine eklediğiniz katalog parçaları bu tarayıcıda saklanır; başka bilgisayara taşımak için Katalog → Kurum kütüphanesi → **JSON dışa aktar**.

## 5. Eski dosyalar

**Proje aç** ile Yada `.ulgen.json` / `.yada.json` veya Örgü `.orgu.json` dosyasını seçin. Demet dosyayı dönüştürür, aktarılamayan alanları gösterir. Özgün dosya değiştirilmez.

Kısayollar için **?** tuşu.
