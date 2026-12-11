/* Ortak yardımcılar: link çözümleme, Snowflake zamanı, Google yanıtını ayrıştırma ve kart çizimi.
 * Arka plan, içerik betiği ve görüntüleyici sayfası bu dosyayı paylaşır. */
var XCache = (function () {
  'use strict';

  const X_EPOCH = 1288834974657n;
  /** Google Docs linkinden ya da doğrudan yapıştırılmış kimlikten belge kimliğini çıkarır; geçersizse ''. */
  function extractDocId(value) {
    const s = String(value || '').trim();
    const m = s.match(/\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : '';
  }
  const HOST_RE = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/i;
  const PATH_RE = /^\/(?:(i\/web|i)|([A-Za-z0-9_]{1,15}))\/status(?:es)?\/(\d{1,20})(?:\/|$)/;

  /** x.com / twitter.com gönderi linkini çözer: {user, id} ya da null. */
  function parseStatusUrl(input) {
    let url;
    try { url = new URL(String(input).trim()); } catch (_) { return null; }
    if (!HOST_RE.test(url.hostname)) return null;
    const m = url.pathname.match(PATH_RE);
    if (!m) return null;
    return { user: m[2] || null, id: m[3] };
  }

  /** Kullanıcı girdisini http(s) URL'sine çevirir; şema yoksa https:// ekler. */
  function normalizeInput(input) {
    let s = String(input || '').trim();
    if (!s) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u : null;
    } catch (_) {
      return null;
    }
  }

  const TRACKING_PARAM = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|igshid|mc_cid|mc_eid|_ga|_gl|ref_src|ref_url|si)$/i;

  function toggleSlash(u) {
    const v = new URL(u);
    if (v.pathname === '/') return null;
    if (v.pathname.endsWith('/')) v.pathname = v.pathname.slice(0, -1);
    else if (!/\.[a-z0-9]{2,5}$/i.test(v.pathname)) v.pathname += '/';
    else return null;
    return v;
  }

  function toggleWww(u) {
    const v = new URL(u);
    if (v.hostname.startsWith('www.')) v.hostname = v.hostname.slice(4);
    else if (v.hostname.split('.').length === 2) v.hostname = 'www.' + v.hostname;
    else return null;
    return v;
  }

  /** Herhangi bir sayfa için denenecek adres varyantları (en olası önce, en fazla 8). */
  function genericCandidates(u) {
    const out = [];
    const add = (x) => { if (x) { const s = x.toString(); if (!out.includes(s)) out.push(s); } };
    const asTyped = new URL(u); asTyped.hash = '';
    const clean = new URL(asTyped);
    [...clean.searchParams.keys()].forEach((k) => { if (TRACKING_PARAM.test(k)) clean.searchParams.delete(k); });
    const secure = new URL(clean); secure.protocol = 'https:';

    add(asTyped);
    add(clean);
    add(secure);
    const slash = toggleSlash(secure);
    const www = toggleWww(secure);
    add(slash);
    add(www);
    add(www && toggleSlash(www));
    return out.slice(0, 8);
  }

  /** Google önbelleğinde denenecek link biçimleri (kayıt URL'ye göre tutuluyor). */
  function candidateUrls(input) {
    const p = parseStatusUrl(input);
    if (p) {
      const path = p.user ? `${p.user}/status/${p.id}` : `i/web/status/${p.id}`;
      return [`https://x.com/${path}`, `https://twitter.com/${path}`];
    }
    const u = normalizeInput(input);
    return u ? genericCandidates(u) : [];
  }

  /** Canlılık testi için önbellekte olamayacak, sayfayı değiştirmeyen bir adres. */
  function cacheBusterUrl(link) {
    const u = new URL(link);
    u.searchParams.set('_xc', Math.random().toString(36).slice(2, 10));
    return u.toString();
  }

  /** Snowflake ID'den oluşturulma zamanı. 2010 öncesi (Snowflake olmayan) ID'lerde null. */
  function snowflakeDate(id) {
    try {
      const offset = BigInt(id) >> 22n;
      if (offset < 86400000n) return null;
      return new Date(Number(offset + X_EPOCH));
    } catch (_) {
      return null;
    }
  }

  function formatTR(date) {
    if (!date) return '';
    return date.toLocaleString('tr-TR', {
      timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric',
      weekday: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }) + ' (TSİ)';
  }

  function unwrapGoogleRedirect(u) {
    try {
      const url = new URL(u);
      if (/(^|\.)google\.com$/.test(url.hostname) && url.pathname === '/url') return url.searchParams.get('q') || u;
    } catch (_) { /* yok say */ }
    return u;
  }

  /** docs.google.com/.../linkdetails yanıtını ayrıştırır. */
  function parseLinkDetails(text) {
    if (typeof text !== 'string') return { kind: 'invalid' };
    const body = text.replace(/^\)\]\}'\s*/, '');
    if (!body.trim().startsWith('[')) return { kind: 'invalid' };
    let j;
    try { j = JSON.parse(body); } catch (_) { return { kind: 'invalid' }; }
    if (!Array.isArray(j)) return { kind: 'invalid' };
    const a = Array.isArray(j[3]) ? j[3] : [];
    if (j[0] === 1 && (a[0] || a[2])) {
      return {
        kind: 'found',
        data: {
          title: a[0] || '',
          thumbnail: a[1] || null,
          description: a[2] || '',
          originalWidth: typeof a[3] === 'number' ? a[3] : null,
          originalHeight: typeof a[4] === 'number' ? a[4] : null,
          favicon: a[5] || null,
          target: a[6] ? unwrapGoogleRedirect(a[6]) : null,
          xPreviewImage: a[8] || null
        }
      };
    }
    return { kind: 'empty', code: j[0] };
  }

  /** Başlıktan hesap adını çıkarır: 'Diva Magazin on X: "..." / X' → 'Diva Magazin'. */
  function authorFromTitle(title) {
    const m = String(title || '').match(/^(.*?) on (?:X|Twitter):/);
    return m ? m[1] : null;
  }

  const LIVE_TEXT = {
    gone: 'Sayfaya şu an Google üzerinden ulaşılamıyor; bu kayıt Google\'ın önbelleğinden geliyor.',
    live: 'Sayfa şu an hâlâ yayında görünüyor; bu önizleme sayfanın güncel hali olabilir.'
  };
  const LIVE_SHORT = {
    gone: 'Sayfa Google üzerinden erişilemiyordu (önbellek kaydı)',
    live: 'Sayfa hâlâ yayındaydı'
  };

  function buildExport(result) {
    const p = parseStatusUrl(result.queried);
    const d = p && snowflakeDate(p.id);
    const out = {
      aciklama: 'Google Docs bağlantı önizleme önbelleğinden (linkdetails) alınan kayıt.',
      sorgulanan_link: result.queried,
      cekilme_zamani_utc: result.fetchedAt,
      canlilik_testi: result.live ? { sonuc: result.live, aciklama: LIVE_TEXT[result.live] || 'Belirlenemedi.' } : null,
      denenen_linkler: result.tried,
      onizleme: result.data,
      ham_yanit: result.raw,
      olusturan: 'Google Önbellek Önizleme (bilgehnbilge tarafından oluşturuldu)'
    };
    if (p) out.gonderi_zamani_snowflake = d ? { utc: d.toISOString(), tsi: formatTR(d) } : null;
    if (result.savedAt) {
      out.kaynak = result.source === 'archive' ? 'yerel arşiv' : 'Google önbelleği';
      out.arsive_kaydedilme_utc = result.savedAt;
      out.sha256 = result.sha256 || null;
      out.kucuk_resim_verisi = result.thumbnailData || null;
      if (result.imported) {
        out.ice_aktarma = {
          dosya: result.imported.fileName,
          bicim: IMPORT_FORMATS[result.imported.format] || result.imported.format,
          ilk_arsivlenme_utc: result.imported.originalSavedAt || null,
          ilk_sha256: result.imported.originalSha256 || null,
          sorgu_zamani_yaklasik: !!result.imported.fetchedAtApprox
        };
        // Yeniden içe aktarılırken ilk arşivlenme bilgisi korunsun
        out.arsive_kaydedilme_utc = result.imported.originalSavedAt || result.savedAt;
      }
    }
    return out;
  }

  /** Bir arşiv kaydını (archive-store.js biçimi) dışa aktarma nesnesine çevirir. */
  function buildArchiveExport(rec) {
    return buildExport({
      source: 'archive', queried: rec.queried, fetchedAt: rec.fetchedAt, live: rec.live, tried: rec.tried,
      data: rec.data, raw: rec.raw, savedAt: rec.savedAt, sha256: rec.sha256, thumbnailData: rec.thumbnailData,
      imported: rec.imported || null
    });
  }

  // ---- İçe aktarma: dosyadan arşive eklenebilecek kayıtları çıkarır ----

  const IMPORT_FORMATS = {
    'eklenti': 'eklentinin dışa aktardığı kayıt',
    'eklenti-toplu': 'eklentinin toplu arşiv dışa aktarımı',
    'elle': 'elle hazırlanmış önizleme dosyası (ham Google yanıtı yok)',
    'ham-yanit': 'ham Google linkdetails yanıtı'
  };

  function fromExtensionExport(o, format) {
    if (!o || !o.sorgulanan_link || !o.onizleme) return null;
    return {
      format,
      queried: o.sorgulanan_link,
      fetchedAt: o.cekilme_zamani_utc || null,
      raw: o.ham_yanit || null,
      data: o.onizleme,
      tried: Array.isArray(o.denenen_linkler) ? o.denenen_linkler : [],
      live: (o.canlilik_testi && o.canlilik_testi.sonuc) || null,
      thumbnailData: typeof o.kucuk_resim_verisi === 'string' && o.kucuk_resim_verisi.startsWith('data:image/') ? o.kucuk_resim_verisi : null,
      originalSavedAt: o.arsive_kaydedilme_utc || null,
      originalSha256: o.sha256 || null
    };
  }

  /**
   * Bir dosyanın içeriğini çözümler.
   * Dönen değer: {items: [...], error?} — her öğe arşiv deposunun importRecord() biçiminde.
   */
  function parseImportFile(text, lastModified) {
    const t = String(text || '').replace(/^﻿/, '');
    // 1) Ham Google yanıtı: )]}' ile başlar
    if (/^\s*\)\]\}'/.test(t)) {
      const p = parseLinkDetails(t);
      if (p.kind !== 'found') return { items: [], error: 'Ham yanıtta önizleme kaydı yok.' };
      if (!p.data.target || !normalizeInput(p.data.target)) return { items: [], error: 'Ham yanıttan sorgulanan link çıkarılamadı.' };
      return {
        items: [{
          format: 'ham-yanit', queried: p.data.target, raw: t, data: p.data, tried: [], live: null,
          fetchedAt: lastModified ? new Date(lastModified).toISOString() : null, fetchedAtApprox: true
        }]
      };
    }
    let o;
    try { o = JSON.parse(t); } catch (_) { return { items: [], error: 'Dosya JSON değil.' }; }
    // 2) Eklentinin toplu dışa aktarımı
    if (o && Array.isArray(o.kayitlar)) {
      const items = o.kayitlar.map((k) => fromExtensionExport(k, 'eklenti-toplu')).filter(Boolean);
      return items.length ? { items } : { items: [], error: 'Toplu dosyada okunabilir kayıt yok.' };
    }
    // 3) Eklentinin tek kayıt dışa aktarımı (ham yanıt içerir)
    if (o && o.sorgulanan_link && o.onizleme && 'ham_yanit' in o) {
      const it = fromExtensionExport(o, 'eklenti');
      // Ham yanıt varsa önizleme alanlarını ondan yeniden üret (tutarlılık için)
      if (o.ham_yanit) {
        const p = parseLinkDetails(o.ham_yanit);
        if (p.kind === 'found') it.data = p.data;
      }
      return { items: [it] };
    }
    // 4) Elle hazırlanmış dosya (Türkçe alan adlarıyla önizleme)
    if (o && o.sorgulanan_link && o.onizleme && ('baslik' in o.onizleme || 'aciklama_metni' in o.onizleme)) {
      const z = o.onizleme;
      const size = z.orijinal_gorsel_boyutu || {};
      return {
        items: [{
          format: 'elle',
          queried: o.sorgulanan_link,
          fetchedAt: o.cekilme_zamani_utc || null,
          raw: null,
          data: {
            title: z.baslik || '',
            thumbnail: z.kucuk_resim_google_kopyasi || null,
            description: z.aciklama_metni || '',
            originalWidth: typeof size.genislik === 'number' ? size.genislik : null,
            originalHeight: typeof size.yukseklik === 'number' ? size.yukseklik : null,
            favicon: z.site_simgesi || null,
            target: z.google_yonlendirme_hedefi || null,
            xPreviewImage: z.x_onizleme_gorseli || null
          },
          tried: [],
          live: null
        }]
      };
    }
    return { items: [], error: 'Dosya biçimi tanınmadı.' };
  }

  /** "Arşive kaydet" düğmesinin davranışı: arka plana gönderir, düğmenin yazısını günceller. */
  function saveHandler(inputUrl) {
    return async (result, btn) => {
      btn.disabled = true;
      btn.textContent = 'Kaydediliyor…';
      try {
        const res = await browser.runtime.sendMessage({ type: 'archiveSave', result, input: inputUrl });
        if (!res || !res.ok) throw new Error((res && res.error) || 'bilinmeyen hata');
        btn.textContent = res.duplicate ? 'Zaten arşivde ✓' : 'Arşive kaydedildi ✓';
        btn.title = res.duplicate ? 'Aynı içerik daha önce kaydedilmiş.' : 'SHA-256: ' + res.sha256;
      } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Kaydedilemedi, tekrar dene';
        btn.title = String((e && e.message) || e);
      }
    };
  }

  function exportFilename(result) {
    const p = parseStatusUrl(result.queried);
    if (p) return `${p.user || 'x'}_${p.id}_google_onizleme.json`;
    let slug = 'sayfa';
    try {
      const u = new URL(result.queried);
      slug = (u.hostname.replace(/^www\./, '') + u.pathname).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+$/, '').slice(0, 80);
    } catch (_) { /* yok say */ }
    return `${slug}_google_onizleme.json`;
  }

  // ---- Kart çizimi (innerHTML kullanılmaz; dış veri yalnızca textContent ile yazılır) ----

  function el(doc, tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(doc, label, onClick, cls) {
    const b = el(doc, 'button', 'xc-btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /**
   * container içine kartı çizer.
   * state: {status: 'loading'|'found'|'empty'|'error', url, result, message, blocked}
   * actions: {onClose, onRetry, onCopy(text, btn), onDownload(result), onSave(result, btn)}
   */
  function render(container, state, actions) {
    const doc = container.ownerDocument;
    actions = actions || {};
    container.textContent = '';
    const card = el(doc, 'div', 'xc-card');

    const p = parseStatusUrl(state.url || (state.result && state.result.queried));
    const date = p && snowflakeDate(p.id);
    const fromArchive = state.status === 'found' && state.result && state.result.source === 'archive';

    const head = el(doc, 'div', 'xc-head');
    head.appendChild(el(doc, 'span', 'xc-badge' + (fromArchive ? ' xc-badge-archive' : ''),
      fromArchive ? 'Yerel arşiv' : 'Google önbelleği'));
    head.appendChild(el(doc, 'span', 'xc-headtitle', p ? 'Gönderi önizlemesi' : 'Sayfa önizlemesi'));
    if (actions.onClose) head.appendChild(button(doc, '✕', actions.onClose, 'xc-close'));
    card.appendChild(head);

    if (state.blocked) {
      card.appendChild(el(doc, 'div', 'xc-note',
        'X bu sayfayı Keşfet\'e yönlendirmeye çalıştı; yönlendirme engellendi.'));
    }

    if (state.status === 'loading') {
      card.appendChild(el(doc, 'div', 'xc-msg', 'Google önbelleği sorgulanıyor…'));
    } else if (state.status === 'error' || state.status === 'empty') {
      const msg = state.status === 'empty'
        ? `Google önbelleğinde bu ${p ? 'gönderi' : 'sayfa'} için kayıt bulunamadı.`
        : (state.message || 'Bilinmeyen bir hata oluştu.');
      card.appendChild(el(doc, 'div', 'xc-msg xc-' + state.status, msg));
      const tried = state.result && state.result.tried;
      if (state.status === 'empty' && tried && tried.length) {
        const det = el(doc, 'details', 'xc-tried');
        det.appendChild(el(doc, 'summary', null, `Denenen adresler (${tried.length})`));
        const ul = el(doc, 'ul');
        tried.forEach((t) => ul.appendChild(el(doc, 'li', null, t.link)));
        det.appendChild(ul);
        card.appendChild(det);
      }
      const needsSetup = state.result && state.result.code === 'nodoc';
      if (needsSetup && actions.onSetup) {
        const row = el(doc, 'div', 'xc-actions');
        row.appendChild(button(doc, 'Kurulumu aç', actions.onSetup, 'xc-btn-primary'));
        card.appendChild(row);
      } else if (actions.onRetry) {
        const row = el(doc, 'div', 'xc-actions');
        row.appendChild(button(doc, 'Tekrar dene', actions.onRetry));
        card.appendChild(row);
      }
    } else if (state.status === 'found') {
      const r = state.result;
      const d = r.data;
      if (fromArchive) {
        const how = r.imported ? ' tarihinde dosyadan içe aktarıldı' : ' tarihinde kaydedildi';
        card.appendChild(el(doc, 'div', 'xc-note xc-archive',
          'Kaynak: yerel arşiv · ' + formatTR(new Date(r.savedAt)) + how +
          (r.googleNote ? '. ' + r.googleNote + '.' : '.')));
      } else if (r.live && LIVE_TEXT[r.live]) {
        card.appendChild(el(doc, 'div', 'xc-note xc-live-' + r.live, LIVE_TEXT[r.live]));
      }
      if (p) {
        const author = authorFromTitle(d.title);
        if (author) card.appendChild(el(doc, 'div', 'xc-author', author + (p.user ? '  @' + p.user : '')));
        card.appendChild(el(doc, 'div', 'xc-text', d.description || d.title));
      } else {
        let host = '';
        try { host = new URL(r.queried).hostname.replace(/^www\./, ''); } catch (_) { /* yok say */ }
        if (host) card.appendChild(el(doc, 'div', 'xc-site', host));
        if (d.title) card.appendChild(el(doc, 'div', 'xc-title', d.title));
        if (d.description) card.appendChild(el(doc, 'div', 'xc-text', d.description));
      }

      const imgSrc = (fromArchive && r.thumbnailData) || d.thumbnail;
      if (imgSrc) {
        const fig = el(doc, 'figure', 'xc-fig');
        const img = doc.createElement('img');
        img.src = imgSrc;
        img.alt = 'Google küçük resmi';
        img.referrerPolicy = 'no-referrer';
        fig.appendChild(img);
        const dims = d.originalWidth && d.originalHeight ? ` · orijinal ${d.originalWidth}×${d.originalHeight}` : '';
        const what = fromArchive && r.thumbnailData ? 'Arşivde saklanan kopya' : 'Google\'ın küçültülmüş kopyası';
        fig.appendChild(el(doc, 'figcaption', null, what + dims));
        card.appendChild(fig);
      }

      const dl = el(doc, 'dl', 'xc-meta');
      const addRow = (k, v, href) => {
        if (!v) return;
        dl.appendChild(el(doc, 'dt', null, k));
        const dd = el(doc, 'dd');
        if (href) {
          const a = el(doc, 'a', null, v);
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
          dd.appendChild(a);
        } else {
          dd.textContent = v;
        }
        dl.appendChild(dd);
      };
      addRow('Gönderi zamanı (ID)', date ? formatTR(date) : null);
      addRow('Önbellek kaydı', r.queried, r.queried);
      if (r.fetchedAt) {
        addRow(fromArchive ? 'Google sorgu zamanı' : 'Sorgulama zamanı',
          formatTR(new Date(r.fetchedAt)) + (r.imported && r.imported.fetchedAtApprox ? ' (yaklaşık, dosya tarihi)' : ''));
      }
      if (fromArchive) {
        if (r.imported) {
          addRow('İçe aktarılan dosya', r.imported.fileName + ' · ' + (IMPORT_FORMATS[r.imported.format] || r.imported.format));
          if (r.imported.originalSavedAt) addRow('İlk arşivlenme', formatTR(new Date(r.imported.originalSavedAt)));
          if (!r.raw) addRow('Ham Google yanıtı', 'Yok; kayıt elle hazırlanmış dosyadan alındı');
        }
        addRow(r.imported ? 'Arşive eklenme' : 'Arşive kaydedilme', formatTR(new Date(r.savedAt)));
        if (r.live && LIVE_SHORT[r.live]) addRow('Kaydedilirken', LIVE_SHORT[r.live]);
        addRow('Parmak izi (SHA-256)', r.sha256);
      } else if (r.archivedAt) {
        addRow('Yerel arşiv', 'Bu sayfanın arşivde bir kaydı var (' + formatTR(new Date(r.archivedAt)) + ')');
      }
      if (p && d.title && d.description && d.title.indexOf(d.description.slice(0, 40)) === -1) addRow('Başlık', d.title);
      if (r.tried && r.tried.length > 1) addRow('Denenen adres', String(r.tried.length));
      card.appendChild(dl);

      const row = el(doc, 'div', 'xc-actions');
      if (actions.onSave && !fromArchive) {
        row.appendChild(button(doc, 'Arşive kaydet', (ev) => actions.onSave(r, ev.currentTarget), 'xc-btn-primary'));
      }
      if (actions.onCopy) row.appendChild(button(doc, 'Metni kopyala', (ev) => actions.onCopy(d.description || d.title, ev.currentTarget)));
      if (actions.onDownload) row.appendChild(button(doc, 'JSON indir', () => actions.onDownload(r)));
      if (d.thumbnail) {
        const a = el(doc, 'a', 'xc-btn', 'Görseli aç');
        a.href = d.thumbnail; a.target = '_blank'; a.rel = 'noopener noreferrer';
        row.appendChild(a);
      }
      card.appendChild(row);
    }

    if (state.status !== 'found' && date) {
      card.appendChild(el(doc, 'div', 'xc-sub', 'Gönderi zamanı (ID): ' + formatTR(date)));
    }
    card.appendChild(el(doc, 'div', 'xc-foot', 'bilgehnbilge tarafından oluşturuldu'));
    container.appendChild(card);
  }

  const CSS = `
    .xc-card{font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
      color:#0f1419;background:#fff;border:1px solid #cfd9de;border-radius:16px;padding:14px 16px;
      box-shadow:0 8px 28px rgba(0,0,0,.18);box-sizing:border-box}
    .xc-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}
    .xc-badge{background:#1d9bf0;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px}
    .xc-headtitle{font-weight:700;flex:1}
    .xc-close{border:none;background:transparent;font-size:16px;cursor:pointer;padding:2px 6px;color:inherit}
    .xc-note{background:#fff4e5;color:#7a4b00;border-radius:10px;padding:6px 10px;font-size:12.5px;margin-bottom:10px}
    .xc-msg{padding:8px 0}
    .xc-error{color:#b3261e}
    .xc-live-gone{background:#e6f4ea;color:#0d5c2e}
    .xc-archive{background:#eef0ff;color:#2d3a8c}
    .xc-badge-archive{background:#5b5bd6}
    .xc-btn.xc-btn-primary{background:#1d9bf0;border-color:#1d9bf0;color:#fff}
    .xc-btn.xc-btn-primary:hover{background:#1a8cd8}
    .xc-btn:disabled{opacity:.75;cursor:default}
    .xc-site{font-size:12.5px;color:#536471;margin-bottom:2px}
    .xc-title{font-weight:700;font-size:16px;margin-bottom:6px;word-wrap:break-word}
    .xc-tried{font-size:12.5px;color:#536471;margin:4px 0 8px}
    .xc-tried ul{margin:4px 0 0;padding-left:18px;word-break:break-all}
    .xc-author{font-weight:700;margin-bottom:4px}
    .xc-text{white-space:pre-wrap;word-wrap:break-word;font-size:15px;margin-bottom:10px}
    .xc-fig{margin:0 0 10px;text-align:center}
    .xc-fig img{max-width:100%;max-height:320px;border-radius:12px;border:1px solid #eff3f4}
    .xc-fig figcaption{font-size:12px;color:#536471;margin-top:4px}
    .xc-meta{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;font-size:12.5px;margin:0 0 10px}
    .xc-meta dt{color:#536471}
    .xc-meta dd{margin:0;word-break:break-all}
    .xc-meta a{color:#1d9bf0}
    .xc-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
    .xc-btn{display:inline-block;border:1px solid #cfd9de;background:#fff;color:#0f1419;border-radius:999px;
      padding:5px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none}
    .xc-btn:hover{background:#f7f9f9}
    .xc-sub{font-size:12.5px;color:#536471;margin-top:6px}
    .xc-foot{font-size:11px;color:#8b98a5;margin-top:12px;text-align:right}
    @media (prefers-color-scheme: dark){
      .xc-card{background:#15202b;color:#e7e9ea;border-color:#38444d}
      .xc-note{background:#3a2a0f;color:#ffd79a}
      .xc-live-gone{background:#0f2e1c;color:#9be0b4}
      .xc-archive{background:#1e2150;color:#c3c8ff}
      .xc-meta dt,.xc-fig figcaption,.xc-sub,.xc-site,.xc-tried{color:#8b98a5}
      .xc-fig img{border-color:#38444d}
      .xc-btn{background:#15202b;color:#e7e9ea;border-color:#38444d}
      .xc-btn:hover{background:#1e2732}
      .xc-error{color:#f4877f}
    }`;

  const api = {
    extractDocId, CSS, parseStatusUrl, normalizeInput, candidateUrls, cacheBusterUrl, snowflakeDate, formatTR,
    parseLinkDetails, authorFromTitle, buildExport, buildArchiveExport, exportFilename, saveHandler, render,
    parseImportFile, IMPORT_FORMATS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
