'use strict';

const $ = (id) => document.getElementById(id);

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').className = kind || '';
}

function showCurrent(docId) {
  $('current').textContent = docId ? 'Kayıtlı belge kimliği: ' + docId : 'Henüz bir belge seçilmedi.';
}

browser.storage.local.get({ docId: '' }).then(({ docId }) => {
  const id = XCache.extractDocId(docId);
  if (id) $('doc').value = 'https://docs.google.com/document/d/' + id + '/edit';
  showCurrent(id);
});

async function save() {
  const value = $('doc').value.trim();
  if (!XCache.extractDocId(value)) {
    setStatus('Bu bir Google Docs belge linki gibi görünmüyor. Link docs.google.com/document/d/… ile başlamalı.', 'err');
    return;
  }
  $('save').disabled = true;
  setStatus('Belge doğrulanıyor…');
  try {
    const res = await browser.runtime.sendMessage({ type: 'checkDoc', value });
    if (!res || !res.ok) {
      setStatus((res && res.error) || 'Belge doğrulanamadı.', 'err');
      return;
    }
    await browser.storage.local.set({ docId: res.docId });
    showCurrent(res.docId);
    setStatus('Hazır ✓ Belge doğrulandı ve kaydedildi. Bu sekmeyi kapatabilirsiniz.', 'ok');
  } catch (e) {
    setStatus('Eklenti arka planına ulaşılamadı: ' + e.message, 'err');
  } finally {
    $('save').disabled = false;
  }
}

$('save').addEventListener('click', save);
$('doc').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
