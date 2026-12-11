# Google Önbellek Önizleme

Silinen ya da değiştirilen web sayfalarının ve **X (Twitter)** gönderilerinin, Google'ın bağlantı önizleme önbelleğinde kalan **başlık, açıklama ve görselini** gösteren Chrome ve Firefox tarayıcı eklentisi.

*A Chrome/Firefox extension that shows the cached Google link preview (title, description, image) of deleted web pages and X posts.*

## Özellikler

- **X'te otomatik arama:** Bir gönderi "Bu sayfa mevcut değil" dediğinde Google önbelleğini sorgular ve kaydı sayfanın üstünde bir kart olarak gösterir: tam metin, Google'daki küçük resim, gönderi zamanı.
- **Keşfet yönlendirmesini engeller:** X, olmayan bir gönderiden `/explore` veya `/home` sayfasına geçmeye çalıştığında adres gönderi linkinde kalır. Kullanıcı kendisi tıkladığında engellenmez.
- **Herhangi bir sayfa için genel mod:** Araç çubuğu penceresine bir link yapıştırılır. Eklenti birebir adresi ve yaygın varyantlarını (takip parametresiz, `https`, `www`'lu/`www`'suz, sondaki `/`) sırayla dener.
- **Canlılık testi:** Kayıt bulunduğunda sayfanın hâlâ yayında olup olmadığını kontrol eder. Böylece gördüğünüzün önbellekteki bir kalıntı mı, güncel önizleme mi olduğu anlaşılır.
- **Gönderi zamanı:** X gönderilerinde, ID'nin içindeki Snowflake zaman damgasından gönderi zamanı hesaplanır.
- **Yerel arşiv:** Kullanıcı isterse karttaki **Arşive kaydet** düğmesiyle kaydı tarayıcıda saklar. Saklanan kayıtta metin, Google'ın ham yanıtı, küçük resmin kendisi ve bir SHA-256 parmak izi bulunur. Google'da kayıt kalmadığında ya da Google'a ulaşılamadığında arşivdeki kopya **"Kaynak: yerel arşiv"** etiketiyle gösterilir.
- **Dışa aktarma:** Metni kopyalama, tek bir kaydı ya da tüm arşivi JSON olarak indirme.
- **İçe aktarma:** Daha önce dışa aktarılmış kayıtlar, ham Google `linkdetails` yanıtları ve elle hazırlanmış önizleme JSON'ları arşive geri yüklenebilir.

## Kurulum

Hazır paketler [Releases](../../releases/latest) sayfasında.

### Chrome / Edge / Brave
1. `google-onbellek-onizleme-chrome-<sürüm>.zip` dosyasını indirip bir klasöre çıkarın.
2. `chrome://extensions` sayfasını açın, sağ üstten **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** deyip çıkardığınız klasörü (içinde `manifest.json` olan) seçin.

### Firefox (142+)
- **Geçici:** `google-onbellek-onizleme-firefox-<sürüm>.zip` dosyasını çıkarın; `about:debugging#/runtime/this-firefox` → **Geçici Eklenti Yükle** → `manifest.json`. Firefox kapanınca eklenti kaldırılır.
- **Kalıcı:** Firefox zip'ini [addons.mozilla.org](https://addons.mozilla.org/developers/) üzerinden "unlisted" (On your own) olarak imzalatın ve çıkan `.xpi` dosyasını kurun.

Kaynak koddan kurmak için depodaki `chrome/` ya da `firefox/` klasörünü aynı şekilde yükleyebilirsiniz.

**Gereksinim:** Tarayıcıda bir Google hesabıyla giriş yapılmış olmalı.

### İlk kurulum
Eklenti yüklendiğinde bir kurulum sayfası açılır. Google önizleme kayıtlarını yalnızca bir Google Docs belgesi üzerinden okuttuğu için, erişiminiz olan bir belgenin linkini bir kez girmeniz gerekir:
1. Yeni bir boş belge açın ([docs.new](https://docs.new)) ya da erişiminiz olan herhangi bir belgeyi kullanın.
2. Belgenin linkini kurulum sayfasına yapıştırıp **Doğrula ve kaydet**'e basın.

Eklenti belgeye hiçbir şey yazmaz; belge boş kalabilir ve kimseyle paylaşılması gerekmez. Belge kimliği yalnızca tarayıcıda saklanır. Kurulum sayfasına daha sonra araç çubuğu penceresindeki **Ayarlar** bağlantısından dönülebilir. Kurulum yapılmadan da yerel arşivdeki kayıtlar görüntülenebilir.

## Nasıl çalışır?

Google Docs'a bir link yapıştırıldığında Google o sayfayı kendi sunucusundan bir kez çeker. Sayfanın önizleme etiketlerini (`og:title`, `og:description`, `og:image`) **linke bağlı olarak** önbelleğinde saklar. Docs bu kaydı şu uç noktadan okur:

```
https://docs.google.com/document/d/<belge-id>/linkdetails?linkurl=<link>
```

Yanıt `)]}'` önekiyle başlayan bir JSON dizisidir:

| Sıra | İçerik |
|---|---|
| 0 | Başlık (`og:title`) |
| 1 | Küçük resim (Google kopyası, `encrypted-tbn*.gstatic.com`) |
| 2 | Açıklama (`og:description`; X'te tweet metninin tamamı) |
| 3–4 | Orijinal görselin genişliği ve yüksekliği |
| 5 | Site simgesi |
| 6 | Google yönlendirme linki |
| 8 | Sitenin kendi önizleme görseli (X'te `jf.x.com/images/media-preview/<id>`) |

Sayfa silindikten sonra da Google önbelleği yenileyene kadar bu kayıt durur. Eklenti, giriş yapılmış Google oturumuyla bu uç noktayı sorgular. Sorgu için Google oturumunda erişim olan herhangi bir Docs belgesi yeterlidir; linkin belgede olması gerekmez. Hangi belgenin kullanılacağını kullanıcı kurulumda seçer (aşağıya bakın).

**Canlılık testi:** Kayıt bulunduğunda link, önbellekte olamayacak bir parametreyle (`?_xc=<rastgele>`) bir kez daha sorgulanır. Google sayfayı o an çekebiliyorsa sayfa yayındadır; çekemiyorsa gösterilen kayıt önbellekten gelmektedir.

**Yerel arşiv:** Kayıtlar tarayıcının eklenti deposunda (`storage.local`) tutulur ve araç çubuğu penceresindeki **Yerel arşiv** bağlantısından açılan sayfada listelenir; buradan aranabilir, görüntülenebilir, silinebilir ve topluca dışa aktarılabilir. Aynı içerik ikinci kez kaydedilmez. Bir link sorgulandığında önce Google'a bakılır; Google'da kayıt yoksa ya da Google'a ulaşılamazsa arşivdeki en yeni kayıt gösterilir. X gönderileri arşivde gönderi ID'siyle eşleşir, diğer sayfalar adres varyantlarıyla. Parmak izi; sorgulanan adres, Google'ın ham yanıtı, sorgu zamanı ve küçük resim verisinden hesaplanır ve kaydın sonradan değiştirilmediğini doğrulamaya yarar.

**İçe aktarma:** Arşiv sayfasındaki **İçe aktar** düğmesi şu dosyaları tanır: eklentinin tek kayıt ya da toplu dışa aktarımları, `linkdetails` uç noktasının ham yanıtı (`)]}'` ile başlayan dosya) ve Türkçe alan adlarıyla (`sorgulanan_link`, `onizleme.baslik`, `onizleme.aciklama_metni` …) hazırlanmış önizleme dosyaları. İçe aktarılan kayıtlar listede ve kartta "içe aktarıldı" olarak işaretlenir; dosya adı, biçimi ve varsa ilk arşivlenme zamanı saklanır. Ham yanıt dosyalarında Google sorgu zamanı bilinmediği için dosyanın değiştirilme tarihi "yaklaşık" olarak kullanılır. Aynı içerik ikinci kez eklenmez.

**Gönderi zamanı:** X gönderi ID'si bir Snowflake'tir: `(id >> 22) + 1288834974657` gönderinin oluşturulduğu Unix milisaniyesini verir.

## Bilinen sınırlar

- **Kayıt yalnızca sayfa silinmeden önce önizletildiyse vardır.** Birinin linki bir Google servisine yapıştırmış olması gerekir.
- **Önbelleğin ne zaman yenileneceği bilinmez.** Kayıt her an kaybolabilir; önemli bulguları hemen dışa aktarın.
- **Sayfanın tamamı değil, yalnızca önizleme etiketleri saklanır.** Haber sitelerinde açıklama genelde kısa bir özettir.
- **Kaydın ne zaman çekildiği bilinmez.** Önizleme, içeriğin bir noktada var olduğunu gösterir, hangi tarihte var olduğunu göstermez.
- **Canlılık testi yaklaşıktır.** Bilinmeyen parametreye hata veren ya da silinen içerik için "200 OK" dönen (soft 404) sitelerde yanılabilir.
- **Yerel arşiv yalnızca o tarayıcıdadır.** Eklenti kaldırılırsa ya da tarayıcı verisi silinirse kayıtlar kaybolur; düzenli dışa aktarın. Arşiv kendi ürettiğiniz bir kayıttır; parmak izi bütünlüğü gösterir, bağımsız bir tanıklık yerine geçmez.
- **`linkdetails`, Google'ın belgelenmemiş iç uç noktasıdır.** Haber verilmeden değişebilir.
- **X sayfa içi yönlendirme engellendiğinde arka planda Keşfet içeriğini gösterebilir.** Adres ve kart yerinde kalır.

## Gizlilik

Eklenti, sorgulanan linki yalnızca Google'a (`docs.google.com`) gönderir; arşive kaydederken küçük resmi Google'ın görsel sunucusundan (`gstatic.com`) indirir. Başka bir sunucuya veri gönderilmez. Ayarlar ve kullanıcının kendi kaydettiği arşiv kayıtları dışında hiçbir şey saklanmaz.

## Dosyalar

| Dosya | Görev |
|---|---|
| `*/card.js` | Ortak yardımcılar: link çözümleme, varyantlar, Snowflake zamanı, Google yanıtını ayrıştırma, kart çizimi |
| `*/content.js` | X sayfası: "gönderi yok" algılama, otomatik sorgu, kart paneli |
| `*/viewer.html`, `*/viewer.js` | Araç çubuğu penceresi ve yönlendirme sonrası görüntüleyici |
| `*/setup.html`, `*/setup.js` | İlk kurulum ve ayarlar: belge seçimi ve doğrulaması |
| `*/archive.html`, `*/archive.js` | Yerel arşiv sayfası: listeleme, arama, görüntüleme, silme, dışa aktarma |
| `*/archive-store.js` | Arşiv deposu: kaydetme, eşleştirme, SHA-256, küçük resmi veri olarak saklama |
| `firefox/background.js` | Google sorgusu, indirme, `webRequest` ile başlık düzenleme ve tam sayfa yönlendirme koruması (MV2) |
| `chrome/background.js` | Aynı işlevler: hizmet çalışanı, `declarativeNetRequest` ve `webNavigation` ile (MV3) |
| `chrome/main-world.js` | Chrome: sayfa bağlamında `history` API'sini sararak Keşfet yönlendirmesini engeller |
| `*/shim.js` | Chrome'da `browser.*` adlarını `chrome.*`'a bağlar (Firefox'ta etkisizdir) |

---

[Doğruluk Payı](https://www.dogrulukpayi.com) için bilgehnbilge tarafından oluşturuldu.
