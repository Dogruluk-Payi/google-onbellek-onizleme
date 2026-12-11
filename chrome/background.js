/* Chrome (Manifest V3) hizmet çalışanı: Google önbelleği sorgusu, indirme ve yönlendirme koruması. */
'use strict';
importScripts('shim.js', 'card.js', 'archive-store.js');

const linkDetailsUrl = (docId, link) =>
  `https://docs.google.com/document/d/${encodeURIComponent(docId)}/linkdetails?linkurl=${encodeURIComponent(link)}`;

const HEADER_RULE_ID = 1;
const REDIRECT_RULE_BASE = 1000;
const REDIRECT_TARGET_RE = '^https?://(?:www\\.|mobile\\.)?(?:x|twitter)\\.com/(?:explore|home)(?:[/?#]|$)';

async function getDocId() {
  const { docId } = await chrome.storage.local.get({ docId: '' });
  return XCache.extractDocId(docId);
}

const NODOC = {
  status: 'error', code: 'nodoc',
  message: 'Kurulum gerekli: Google önbelleğini sorgulamak için ayarlardan erişebildiğiniz bir Google Docs belgesi seçin.'
};

/** Belgenin sorgu için kullanılabilir olup olmadığını dener (Google'dan geçerli bir yanıt geliyor mu). */
async function checkDoc(value) {
  const docId = XCache.extractDocId(value);
  if (!docId) return { ok: false, error: 'Bu bir Google Docs belge linki ya da kimliği gibi görünmüyor.' };
  try {
    await syncHeaderRule(docId);
    const { resp, parsed } = await queryGoogle(docId, 'https://www.google.com/');
    if (parsed.kind === 'invalid') {
      return { ok: false, error: `Belgeye erişilemedi (HTTP ${resp.status}). Chrome'da bu belgeyi açabilen Google hesabıyla giriş yapmış olun.` };
    }
    return { ok: true, docId };
  } catch (e) {
    return { ok: false, error: 'Google\'a bağlanılamadı: ' + e.message };
  }
}

function openSetup() {
  return chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') }).then(() => true);
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') openSetup();
});

/** Eklentinin Google'a giden isteklerini belge sayfasından gelmiş gibi gösterir (Origin/Referer). */
async function syncHeaderRule(docId) {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [HEADER_RULE_ID],
    addRules: [{
      id: HEADER_RULE_ID,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'origin', operation: 'remove' },
          { header: 'referer', operation: 'set', value: `https://docs.google.com/document/d/${docId}/edit` }
        ]
      },
      condition: {
        urlFilter: '|https://docs.google.com/document/d/*/linkdetails',
        tabIds: [chrome.tabs.TAB_ID_NONE],
        resourceTypes: ['xmlhttprequest', 'other']
      }
    }]
  });
}

async function queryGoogle(docId, link) {
  const resp = await fetch(linkDetailsUrl(docId, link), { credentials: 'include', cache: 'no-store' });
  const text = await resp.text();
  return { resp, text, parsed: XCache.parseLinkDetails(text) };
}

/** Önbellekte olamayacak bir varyantı sorar: Google canlı çekebiliyorsa sayfa yayında demektir. */
async function liveCheck(docId, link) {
  try {
    const { parsed } = await queryGoogle(docId, XCache.cacheBusterUrl(link));
    if (parsed.kind === 'found') return 'live';
    if (parsed.kind === 'empty') return 'gone';
  } catch (_) { /* yok say */ }
  return 'unknown';
}

async function lookup(input) {
  const candidates = XCache.candidateUrls(input);
  if (!candidates.length) {
    return { status: 'error', code: 'badurl', message: 'Bu geçerli bir web adresi değil (http/https).' };
  }
  const docId = await getDocId();
  if (!docId) return NODOC;
  try { await syncHeaderRule(docId); } catch (e) { console.warn('[önbellek] başlık kuralı kurulamadı', e); }
  const tried = [];
  for (const link of candidates) {
    let resp, text, parsed;
    try {
      ({ resp, text, parsed } = await queryGoogle(docId, link));
    } catch (e) {
      return { status: 'error', code: 'network', message: 'Google\'a bağlanılamadı: ' + e.message };
    }
    if (parsed.kind === 'invalid') {
      const auth = /accounts\.google\.com|ServiceLogin/i.test(resp.url) || [401, 403].includes(resp.status);
      return {
        status: 'error',
        code: auth ? 'auth' : 'invalid',
        httpStatus: resp.status,
        message: auth
          ? 'Google oturumu bulunamadı ya da ayarlardaki belgeye erişiminiz yok. Chrome\'da Google hesabınıza giriş yapın ve belge ID\'sini kontrol edin.'
          : `Google beklenmeyen bir yanıt döndürdü (HTTP ${resp.status}).`
      };
    }
    tried.push({ link, sonuc: parsed.kind === 'found' ? 'kayit_var' : `bos (kod ${parsed.code})` });
    if (parsed.kind === 'found') {
      const fetchedAt = new Date().toISOString();
      const live = await liveCheck(docId, link);
      return { status: 'found', queried: link, tried, data: parsed.data, raw: text, fetchedAt, live };
    }
  }
  return { status: 'empty', tried };
}

async function download(filename, content) {
  // Hizmet çalışanında Blob URL yok; veri URL'si kullanılır.
  const url = 'data:application/json;charset=utf-8,' + encodeURIComponent(content);
  await chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' });
  return true;
}

// ---- Yönlendirme koruması ----
const viewerPath = (url) => '/viewer.html?blocked=1&url=' + encodeURIComponent(url);

/** "Gönderi yok" denen sekmede 30 sn boyunca tam sayfa /explore yüklemesini görüntüleyiciye çevirir. */
async function armRedirectGuard(tabId, url) {
  const id = REDIRECT_RULE_BASE + tabId;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [{
      id,
      priority: 2,
      action: { type: 'redirect', redirect: { extensionPath: viewerPath(url) } },
      condition: { regexFilter: REDIRECT_TARGET_RE, resourceTypes: ['main_frame'], tabIds: [tabId] }
    }]
  });
  setTimeout(() => disarmRedirectGuard(tabId), 30000);
}

function disarmRedirectGuard(tabId) {
  return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [REDIRECT_RULE_BASE + tabId] }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => disarmRedirectGuard(tabId));

// Sunucu tarafı (30x) yönlendirme: gönderi linki /explore'a yönlenirse görüntüleyiciyi aç.
const pendingStatus = new Map(); // tabId -> gönderi URL'si
chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId !== 0) return;
  if (XCache.parseStatusUrl(d.url)) pendingStatus.set(d.tabId, d.url);
  else pendingStatus.delete(d.tabId);
});
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;
  const original = pendingStatus.get(d.tabId);
  pendingStatus.delete(d.tabId);
  if (original && new RegExp(REDIRECT_TARGET_RE, 'i').test(d.url) &&
      (d.transitionQualifiers || []).includes('server_redirect')) {
    chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL(viewerPath(original)) });
  }
});

/** Google'a sorar; Google'da kayıt yoksa ya da Google'a ulaşılamazsa yerel arşive bakar. */
async function lookupWithArchive(input) {
  const g = await lookup(input);
  let hit = null;
  try { hit = await XArchive.findLatest(input); } catch (_) { /* yok say */ }
  if (g.status === 'found') {
    if (hit) g.archivedAt = hit.savedAt;
    return g;
  }
  if (hit) {
    const rec = await XArchive.get(hit.id);
    if (rec) {
      return XArchive.asResult(rec, {
        googleNote: g.status === 'empty' ? 'Google\'da artık kayıt yok'
          : g.code === 'nodoc' ? 'Google sorgusu için kurulum gerekli' : 'Google\'a şu an ulaşılamadı'
      });
    }
  }
  return g;
}

/** Arşiv işlemleri: hata olursa {ok:false, error} döner (iki tarayıcıda da aynı biçim). */
async function archiveAction(msg) {
  try {
    switch (msg.type) {
      case 'archiveSave': return await XArchive.save(msg.result, msg.input);
      case 'archiveList': return { ok: true, items: await XArchive.list() };
      case 'archiveThumbs': return { ok: true, thumbs: await XArchive.thumbnails(msg.ids) };
      case 'archiveGet': {
        const rec = await XArchive.get(msg.id);
        return rec ? { ok: true, result: XArchive.asResult(rec) } : { ok: false, error: 'Kayıt bulunamadı.' };
      }
      case 'archiveDelete': return await XArchive.remove(msg.id);
      case 'archiveImport': {
        const results = [];
        for (const item of (msg.items || [])) {
          try { results.push(await XArchive.importRecord(item, msg.fileName)); } catch (e) { results.push({ ok: false, error: String(e.message || e) }); }
        }
        return { ok: true, results };
      }
      case 'archiveExport': return { ok: true, records: await XArchive.exportAll() };
      default: return { ok: false, error: 'Bilinmeyen işlem.' };
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

// ---- Mesajlar (Chrome'da yanıt sendResponse ile döner) ----
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  let work = null;
  if (msg.type === 'lookup') work = lookupWithArchive(msg.url);
  else if (msg.type === 'download') work = download(msg.filename, msg.content);
  else if (msg.type === 'checkDoc') work = checkDoc(msg.value);
  else if (msg.type === 'openSetup') work = openSetup();
  else if (typeof msg.type === 'string' && msg.type.startsWith('archive')) work = archiveAction(msg);
  else if (msg.type === 'missing' && sender.tab) work = armRedirectGuard(sender.tab.id, msg.url).then(() => true);
  else if (msg.type === 'clear' && sender.tab) work = disarmRedirectGuard(sender.tab.id).then(() => true);
  if (!work) return false;
  work.then(sendResponse, (e) => sendResponse({ status: 'error', message: String((e && e.message) || e) }));
  return true;
});
