'use strict';

const params = new URLSearchParams(location.search);
if (params.get('popup')) document.body.classList.add('popup');

const style = document.createElement('style');
style.textContent = XCache.CSS;
document.head.appendChild(style);

const $ = (id) => document.getElementById(id);
const resultBox = $('result');
const blocked = params.get('blocked') === '1';

function show(state) {
  XCache.render(resultBox, state, {
    onRetry: () => search(state.url),
    onSetup: openSetup,
    onCopy: (text, btn) => navigator.clipboard.writeText(text).then(() => {
      btn.textContent = 'Kopyalandı ✓';
      setTimeout(() => { btn.textContent = 'Metni kopyala'; }, 1500);
    }),
    onSave: XCache.saveHandler(state.url),
    onDownload: (result) => browser.runtime.sendMessage({
      type: 'download',
      filename: XCache.exportFilename(result),
      content: JSON.stringify(XCache.buildExport(result), null, 2)
    })
  });
}

async function search(url) {
  show({ status: 'loading', url, blocked });
  let result;
  try {
    result = await browser.runtime.sendMessage({ type: 'lookup', url });
  } catch (e) {
    result = { status: 'error', message: 'Eklenti arka planına ulaşılamadı: ' + e.message };
  }
  show({ status: result.status, url, result, message: result.message, blocked });
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const value = $('url').value.trim();
  if (value) search(value);
});

// Kurulum: belge seçilmemişse uyarı göster
const openSetup = () => browser.runtime.sendMessage({ type: 'openSetup' }).then(() => { if (params.get('popup')) window.close(); });
$('open-setup').addEventListener('click', (e) => { e.preventDefault(); openSetup(); });
$('banner-setup').addEventListener('click', openSetup);
browser.storage.local.get({ docId: '' }).then(({ docId }) => {
  if (!XCache.extractDocId(docId)) $('setup-banner').hidden = false;
});

// Açılışta: ?url= verildiyse (yönlendirmeden gelindiyse) ya da açık sekme bir X gönderisiyse otomatik ara
(async () => {
  let url = params.get('url');
  if (!url && params.get('popup')) {
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (tab && XCache.parseStatusUrl(tab.url)) url = tab.url;          // X gönderisi: hemen ara
      else if (tab && /^https?:/.test(tab.url || '')) $('url').value = tab.url; // diğer sayfalar: yalnızca doldur
    } catch (_) { /* yok say */ }
  }
  if (blocked && url) {
    const p = $('open-original');
    p.style.display = 'block';
    p.append('Asıl sayfa: ');
    const a = document.createElement('a');
    a.href = url; a.textContent = url; a.rel = 'noopener noreferrer';
    p.appendChild(a);
  }
  if (url) {
    $('url').value = url;
    search(url);
  }
})();
