/* X sayfası: Keşfet yönlendirmesini engeller, gönderi yoksa Google önbelleğini gösterir. */
(function () {
  'use strict';

  const STATUS_PATH = /^\/(?:i\/web|i|[A-Za-z0-9_]{1,15})\/status(?:es)?\/\d+/;
  const BLOCK_TARGET = /^\/(?:explore|home)(?:\/|$)/;
  const MISSING_RE = /doesn[’']t exist|does not exist|mevcut değil|no longer exists|artık mevcut değil|kullanılamıyor|unavailable|bu sayfa yok|post was deleted|gönderi silindi/i;

  let lastUserAction = 0;
  let blockedFor = null;     // yönlendirmesi engellenen gönderi ID'si
  let currentId = null;      // şu an izlenen gönderi ID'si
  let lookedUpId = null;     // otomatik sorgusu yapılmış gönderi ID'si
  let watchTimer = null;

  const markUser = () => { lastUserAction = Date.now(); };
  window.addEventListener('pointerdown', markUser, true);
  window.addEventListener('keydown', markUser, true);

  // ---- 1) Yönlendirme koruması (sayfanın history API'sini sarar) ----
  function shouldBlock(url) {
    if (url == null || !STATUS_PATH.test(location.pathname)) return false;
    let target;
    try { target = new URL(String(url), location.href); } catch (_) { return false; }
    if (target.origin !== location.origin || !BLOCK_TARGET.test(target.pathname)) return false;
    return Date.now() - lastUserAction > 1500; // kullanıcı kendisi tıkladıysa engelleme
  }

  function onBlocked() {
    const p = XCache.parseStatusUrl(location.href);
    if (!p) return;
    blockedFor = p.id;
    browser.runtime.sendMessage({ type: 'missing', url: location.href }).catch(() => {});
    autoLookup(p);
  }

  try {
    const pageWin = window.wrappedJSObject;
    const hist = pageWin.history;
    const wrap = (orig) => exportFunction(function (state, title, url) {
      if (shouldBlock(url)) { onBlocked(); return undefined; }
      return orig.call(hist, state, title, url);
    }, pageWin);
    hist.pushState = wrap(hist.pushState);
    hist.replaceState = wrap(hist.replaceState);
  } catch (e) {
    console.warn('[X önbellek] history koruması kurulamadı:', e);
  }

  // ---- 2) Panel (Shadow DOM içinde, X'in stillerinden etkilenmez) ----
  let host = null, mount = null, fab = null;

  function ensurePanel() {
    if (host && host.isConnected) return mount;
    host = document.createElement('div');
    host.id = 'x-onbellek-onizleme';
    Object.assign(host.style, {
      position: 'fixed', top: '64px', left: '50%', transform: 'translateX(-50%)',
      width: 'min(600px, 94vw)', maxHeight: '82vh', overflowY: 'auto', zIndex: '2147483000'
    });
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = XCache.CSS;
    root.appendChild(style);
    mount = document.createElement('div');
    root.appendChild(mount);
    (document.body || document.documentElement).appendChild(host);
    return mount;
  }

  function closePanel() {
    if (host) host.remove();
    host = mount = null;
  }

  function show(state, p) {
    XCache.render(ensurePanel(), state, {
      onClose: closePanel,
      onRetry: () => runLookup(p),
      onSetup: () => browser.runtime.sendMessage({ type: 'openSetup' }),
      onCopy: (text, btn) => navigator.clipboard.writeText(text).then(() => {
        btn.textContent = 'Kopyalandı ✓';
        setTimeout(() => { btn.textContent = 'Metni kopyala'; }, 1500);
      }),
      onSave: XCache.saveHandler(location.href),
      onDownload: (result) => browser.runtime.sendMessage({
        type: 'download',
        filename: XCache.exportFilename(result),
        content: JSON.stringify(XCache.buildExport(result), null, 2)
      })
    });
  }

  async function runLookup(p) {
    const url = location.href;
    const blocked = blockedFor === p.id;
    show({ status: 'loading', url, blocked }, p);
    let result;
    try {
      result = await browser.runtime.sendMessage({ type: 'lookup', url });
    } catch (e) {
      result = { status: 'error', message: 'Eklenti arka planına ulaşılamadı: ' + e.message };
    }
    if (currentId !== p.id) return; // bu arada başka sayfaya geçildi
    show({ status: result.status, url, result, message: result.message, blocked }, p);
  }

  function autoLookup(p) {
    if (lookedUpId === p.id) return;
    lookedUpId = p.id;
    hideFab();
    runLookup(p);
  }

  // Elle sorgu düğmesi (gönderi var görünse de önbelleğe bakmak için)
  function showFab(p) {
    if (fab && fab.isConnected) return;
    fab = document.createElement('button');
    fab.textContent = 'Google önbelleği';
    fab.title = 'Bu gönderinin Google önizleme önbelleğindeki kaydını göster';
    Object.assign(fab.style, {
      position: 'fixed', bottom: '18px', left: '18px', zIndex: '2147483000', padding: '7px 14px',
      borderRadius: '999px', border: '1px solid #1d9bf0', background: '#fff', color: '#1d9bf0',
      font: '600 13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif', cursor: 'pointer',
      boxShadow: '0 2px 10px rgba(0,0,0,.15)'
    });
    fab.addEventListener('click', () => { hideFab(); runLookup(p); });
    (document.body || document.documentElement).appendChild(fab);
  }

  function hideFab() {
    if (fab) fab.remove();
    fab = null;
  }

  // ---- 3) "Gönderi yok" algılama ----
  function hasTweet(id) {
    return !!document.querySelector(`article a[href*="/status/${id}"]`);
  }

  function isMissing(id) {
    const col = document.querySelector('[data-testid="primaryColumn"]');
    if (!col || hasTweet(id)) return false;
    if (col.querySelector('[data-testid="error-detail"], [data-testid="emptyState"]')) return true;
    return MISSING_RE.test((col.innerText || '').slice(0, 800));
  }

  function watch(p) {
    clearInterval(watchTimer);
    const started = Date.now();
    watchTimer = setInterval(() => {
      if (currentId !== p.id) { clearInterval(watchTimer); return; }
      if (isMissing(p.id)) {
        clearInterval(watchTimer);
        browser.runtime.sendMessage({ type: 'missing', url: location.href }).catch(() => {});
        autoLookup(p);
      } else if (hasTweet(p.id) || Date.now() - started > 12000) {
        clearInterval(watchTimer);
        showFab(p);
      }
    }, 400);
  }

  function onLocation() {
    const p = XCache.parseStatusUrl(location.href);
    const id = p ? p.id : null;
    if (id === currentId) return;
    currentId = id;
    closePanel();
    hideFab();
    if (id !== blockedFor) blockedFor = null;
    if (id !== lookedUpId) lookedUpId = null;
    if (p) watch(p);
  }

  setInterval(onLocation, 500);
  window.addEventListener('popstate', onLocation);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onLocation, { once: true });
  } else {
    onLocation();
  }
})();
