/* Yerel arşiv: bulunan önizleme kayıtlarını tarayıcının deposunda saklar.
 * Yalnızca arka planda (Firefox arka plan sayfası / Chrome hizmet çalışanı) kullanılır. */
var XArchive = (function () {
  'use strict';

  const IDX = 'arsiv:index';      // { kayitId: {keys, savedAt, queried, title, description, contentKey, size} }
  const REC = 'arsiv:kayit:';     // + kayitId -> tam kayıt
  const MAX_THUMB_BYTES = 2000000;

  /** Bir linkin arşivde eşleşeceği anahtarlar: X gönderileri ID'ye göre, diğer sayfalar adres varyantlarına göre. */
  function keysFor(url) {
    const p = XCache.parseStatusUrl(url);
    if (p) return ['x:' + p.id];
    return XCache.candidateUrls(url);
  }

  /** Alan sırasından bağımsız JSON (depo, nesne alanlarının sırasını değiştirebiliyor). */
  function stableStringify(v) {
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function toBase64(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /** Google'ın küçük resmini indirip veri adresi (data:) olarak döndürür; başarısızsa null. */
  async function fetchThumbnail(url) {
    if (!url) return null;
    try {
      const r = await fetch(url, { credentials: 'omit', cache: 'no-store' });
      const type = (r.headers.get('content-type') || '').split(';')[0].trim();
      if (!r.ok || !type.startsWith('image/')) return null;
      const buf = await r.arrayBuffer();
      if (buf.byteLength > MAX_THUMB_BYTES) return null;
      return `data:${type};base64,${toBase64(buf)}`;
    } catch (_) {
      return null;
    }
  }

  async function getIndex() {
    const o = await browser.storage.local.get({ [IDX]: {} });
    return o[IDX] || {};
  }

  /** Google'dan gelen sonucu arşive kaydeder. Aynı içerik zaten varsa yeniden kaydetmez. */
  async function save(result, inputUrl) {
    if (!result || result.status !== 'found' || result.source === 'archive' || !result.raw) {
      throw new Error('Kaydedilecek bir Google kaydı yok.');
    }
    const contentKey = await sha256Hex(result.queried + '\n' + result.raw);
    const idx = await getIndex();
    const dup = Object.entries(idx).find(([, m]) => m.contentKey === contentKey);
    if (dup) return { ok: true, duplicate: true, id: dup[0], savedAt: dup[1].savedAt };

    const thumbnailData = await fetchThumbnail(result.data && result.data.thumbnail);
    const savedAt = new Date().toISOString();
    const input = inputUrl || result.queried;
    // Parmak izi: kaydın değişmemesi gereken çekirdeği (sorgu, Google'ın ham yanıtı, zaman, görsel)
    const sha256 = await sha256Hex(JSON.stringify({
      queried: result.queried, fetchedAt: result.fetchedAt, raw: result.raw, thumbnailData
    }));
    const id = savedAt.replace(/\D/g, '').slice(0, 14) + '-' + sha256.slice(0, 8);
    const rec = {
      id, savedAt, sha256, contentKey, input,
      queried: result.queried, fetchedAt: result.fetchedAt, raw: result.raw,
      data: result.data, tried: result.tried || [], live: result.live || null, thumbnailData
    };
    idx[id] = {
      keys: Array.from(new Set(keysFor(result.queried).concat(keysFor(input)))),
      savedAt,
      queried: result.queried,
      title: (result.data && result.data.title) || '',
      description: ((result.data && result.data.description) || '').slice(0, 280),
      contentKey,
      hasThumbnail: !!thumbnailData,
      size: JSON.stringify(rec).length
    };
    await browser.storage.local.set({ [REC + id]: rec, [IDX]: idx });
    return { ok: true, id, savedAt, sha256 };
  }

  /** Dosyadan çözümlenmiş bir kaydı arşive ekler (card.js parseImportFile çıktısı). */
  async function importRecord(item, fileName) {
    if (!item || !item.queried || !item.data) throw new Error('Kayıt eksik.');
    const contentKey = await sha256Hex(item.queried + '\n' + (item.raw || stableStringify(item.data)));
    const idx = await getIndex();
    const dup = Object.entries(idx).find(([, m]) => m.contentKey === contentKey);
    if (dup) return { ok: true, duplicate: true, id: dup[0], savedAt: dup[1].savedAt };

    const thumbnailData = item.thumbnailData || await fetchThumbnail(item.data.thumbnail);
    const savedAt = new Date().toISOString();
    const sha256 = await sha256Hex(stableStringify({
      queried: item.queried, fetchedAt: item.fetchedAt || null, raw: item.raw || null,
      data: item.raw ? undefined : item.data, thumbnailData
    }));
    const id = savedAt.replace(/\D/g, '').slice(0, 14) + '-' + sha256.slice(0, 8);
    const rec = {
      id, savedAt, sha256, contentKey, input: item.queried,
      queried: item.queried, fetchedAt: item.fetchedAt || null, raw: item.raw || null,
      data: item.data, tried: item.tried || [], live: item.live || null, thumbnailData,
      imported: {
        at: savedAt, fileName: String(fileName || 'dosya').slice(0, 200), format: item.format,
        originalSavedAt: item.originalSavedAt || null, originalSha256: item.originalSha256 || null,
        fetchedAtApprox: !!item.fetchedAtApprox
      }
    };
    idx[id] = {
      keys: keysFor(item.queried),
      savedAt,
      queried: item.queried,
      title: item.data.title || '',
      description: (item.data.description || '').slice(0, 280),
      contentKey,
      hasThumbnail: !!thumbnailData,
      imported: true,
      size: JSON.stringify(rec).length
    };
    await browser.storage.local.set({ [REC + id]: rec, [IDX]: idx });
    return { ok: true, id, savedAt, sha256 };
  }

  /** Link için arşivdeki en yeni kaydın kimliğini bulur. */
  async function findLatest(url) {
    const keys = new Set(keysFor(url));
    if (!keys.size) return null;
    const idx = await getIndex();
    let best = null;
    for (const [id, m] of Object.entries(idx)) {
      if (m.keys.some((k) => keys.has(k)) && (!best || m.savedAt > best.savedAt)) best = { id, savedAt: m.savedAt };
    }
    return best;
  }

  async function get(id) {
    const o = await browser.storage.local.get(REC + id);
    return o[REC + id] || null;
  }

  /** Listede gösterilecek küçük resimler: saklanan görsel, yoksa Google linki. {id: src} */
  async function thumbnails(ids) {
    const want = (ids || []).slice(0, 500);
    if (!want.length) return {};
    const o = await browser.storage.local.get(want.map((i) => REC + i));
    const out = {};
    for (const id of want) {
      const rec = o[REC + id];
      if (rec) out[id] = rec.thumbnailData || (rec.data && rec.data.thumbnail) || null;
    }
    return out;
  }

  async function list() {
    const idx = await getIndex();
    return Object.entries(idx)
      .map(([id, m]) => Object.assign({ id }, m))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async function remove(id) {
    const idx = await getIndex();
    delete idx[id];
    await browser.storage.local.remove(REC + id);
    await browser.storage.local.set({ [IDX]: idx });
    return { ok: true };
  }

  async function exportAll() {
    const ids = Object.keys(await getIndex());
    if (!ids.length) return [];
    const o = await browser.storage.local.get(ids.map((i) => REC + i));
    return ids.map((i) => o[REC + i]).filter(Boolean);
  }

  /** Arşiv kaydını, kartın çizebileceği sonuç biçimine çevirir. */
  function asResult(rec, extra) {
    return Object.assign({
      status: 'found', source: 'archive', archiveId: rec.id,
      queried: rec.queried, tried: rec.tried, data: rec.data, raw: rec.raw,
      fetchedAt: rec.fetchedAt, live: rec.live, savedAt: rec.savedAt,
      sha256: rec.sha256, thumbnailData: rec.thumbnailData, imported: rec.imported || null
    }, extra || {});
  }

  return { keysFor, sha256Hex, stableStringify, save, importRecord, findLatest, get, thumbnails, list, remove, exportAll, asResult };
})();
