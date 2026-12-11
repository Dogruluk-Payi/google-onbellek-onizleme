# Google Önbellek Önizleme

Silinen ya da değiştirilen web sayfalarının ve **X (Twitter)** gönderilerinin, Google'ın bağlantı önizleme önbelleğinde kalan **başlık, açıklama ve görselini** gösteren Chrome ve Firefox tarayıcı eklentisi.

*A Chrome/Firefox extension that shows the cached Google link preview (title, description, image) of deleted web pages and X posts.*

## Özellikler

- **X'te otomatik arama:** Bir gönderi "Bu sayfa mevcut değil" dediğinde Google önbelleğini sorgular ve kaydı sayfanın üstünde bir kart olarak gösterir: tam metin, Google'daki küçük resim, gönderi zamanı.
- **Keşfet yönlendirmesini engeller:** X, olmayan bir gönderiden `/explore` veya `/home` sayfasına geçmeye çalıştığında adres gönderi linkinde kalır. Kullanıcı kendisi tıkladığında engellenmez.
- **Herhangi bir sayfa için genel mod:** Araç çubuğu penceresine bir link yapıştırılır. Eklenti birebir adresi ve yaygın varyantlarını (takip parametresiz, `https`, `www`'lu/`www`'suz, sondaki `/`) sırayla dener.
- **Canlılık testi:** Kayıt bulunduğunda sayfanın hâlâ yayında olup olmadığını kontrol eder. Böylece gördüğünüzün önbellekteki bir kalıntı mı, güncel önizleme mi olduğu anlaşılır.
- **Gönderi zamanı:** X gönderilerinde, ID'nin içindeki Snowflake zaman damgasından gönderi zamanı hesaplanır.
- **Dışa aktarma:** Metni kopyalama ve kaydı (ham Google yanıtı dahil) JSON olarak indirme.

## Kurulum

### Chrome / Edge / Brave
1. Depoyu indirin (**Code → Download ZIP**) ve bir klasöre çıkarın.
2. `chrome://extensions` sayfasını açın, sağ üstten **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** deyip `chrome/` klasörünü seçin.

### Firefox (142+)
- **Geçici:** `about:debugging#/runtime/this-firefox` → **Geçici Eklenti Yükle** → `firefox/manifest.json`. Firefox kapanınca eklenti kaldırılır.
- **Kalıcı:** `firefox/` klasörünü [addons.mozilla.org](https://addons.mozilla.org/developers/) üzerinden "unlisted" (On your own) olarak imzalatın ve çıkan `.xpi` dosyasını kurun.

**Gereksinim:** Tarayıcıda bir Google hesabıyla giriş yapılmış olmalı.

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

Sayfa silindikten sonra da Google önbelleği yenileyene kadar bu kayıt durur. Eklenti, giriş yapılmış Google oturumuyla bu uç noktayı sorgular. Sorgu için Google oturumunda erişim olan herhangi bir Docs belgesi yeterlidir; linkin belgede olması gerekmez. Belge ID'si eklentinin **Ayarlar** bölümünden değiştirilebilir.

**Canlılık testi:** Kayıt bulunduğunda link, önbellekte olamayacak bir parametreyle (`?_xc=<rastgele>`) bir kez daha sorgulanır. Google sayfayı o an çekebiliyorsa sayfa yayındadır; çekemiyorsa gösterilen kayıt önbellekten gelmektedir.

**Gönderi zamanı:** X gönderi ID'si bir Snowflake'tir: `(id >> 22) + 1288834974657` gönderinin oluşturulduğu Unix milisaniyesini verir.

## Bilinen sınırlar

- **Kayıt yalnızca sayfa silinmeden önce önizletildiyse vardır.** Birinin linki bir Google servisine yapıştırmış olması gerekir.
- **Önbelleğin ne zaman yenileneceği bilinmez.** Kayıt her an kaybolabilir; önemli bulguları hemen dışa aktarın.
- **Sayfanın tamamı değil, yalnızca önizleme etiketleri saklanır.** Haber sitelerinde açıklama genelde kısa bir özettir.
- **Kaydın ne zaman çekildiği bilinmez.** Önizleme, içeriğin bir noktada var olduğunu gösterir, hangi tarihte var olduğunu göstermez.
- **Canlılık testi yaklaşıktır.** Bilinmeyen parametreye hata veren ya da silinen içerik için "200 OK" dönen (soft 404) sitelerde yanılabilir.
- **`linkdetails`, Google'ın belgelenmemiş iç uç noktasıdır.** Haber verilmeden değişebilir.
- **X sayfa içi yönlendirme engellendiğinde arka planda Keşfet içeriğini gösterebilir.** Adres ve kart yerinde kalır.

## Gizlilik

Eklenti, sorgulanan linki yalnızca Google'a (`docs.google.com`) gönderir. Başka bir sunucuya veri gönderilmez, ayarlar dışında hiçbir şey kaydedilmez.

## Dosyalar

| Dosya | Görev |
|---|---|
| `*/card.js` | Ortak yardımcılar: link çözümleme, varyantlar, Snowflake zamanı, Google yanıtını ayrıştırma, kart çizimi |
| `*/content.js` | X sayfası: "gönderi yok" algılama, otomatik sorgu, kart paneli |
| `*/viewer.html`, `*/viewer.js` | Araç çubuğu penceresi ve yönlendirme sonrası görüntüleyici; ayarlar |
| `firefox/background.js` | Google sorgusu, indirme, `webRequest` ile başlık düzenleme ve tam sayfa yönlendirme koruması (MV2) |
| `chrome/background.js` | Aynı işlevler: hizmet çalışanı, `declarativeNetRequest` ve `webNavigation` ile (MV3) |
| `chrome/main-world.js` | Chrome: sayfa bağlamında `history` API'sini sararak Keşfet yönlendirmesini engeller |
| `chrome/shim.js` | `browser.*` adlarını `chrome.*`'a bağlar |

---

[Doğruluk Payı](https://www.dogrulukpayi.com) için bilgehnbilge tarafından oluşturuldu.
