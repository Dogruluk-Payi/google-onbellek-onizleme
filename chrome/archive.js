'use strict';

const style = document.createElement('style');
style.textContent = XCache.CSS + '.detail .xc-card{box-shadow:none}';
document.head.appendChild(style);

const $ = (id) => document.getElementById(id);
let items = [];

const send = (msg) => browser.runtime.sendMessage(msg);

function formatSize(n) {
  return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
}

function downloadJson(filename, obj) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function btn(label, onClick, cls) {
  const b = el('button', 'btn' + (cls ? ' ' + cls : ''), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

async function toggleDetail(item, box, button) {
  if (box.childElementCount) {
    box.textContent = '';
    button.textContent = 'Göster';
    return;
  }
  button.textContent = 'Yükleniyor…';
  const res = await send({ type: 'archiveGet', id: item.id });
  if (!res || !res.ok) { button.textContent = 'Göster'; box.textContent = (res && res.error) || 'Kayıt açılamadı.'; return; }
  const result = res.result;
  XCache.render(box, { status: 'found', url: result.queried, result }, {
    onClose: () => { box.textContent = ''; button.textContent = 'Göster'; },
    onCopy: (text, b) => navigator.clipboard.writeText(text).then(() => {
      b.textContent = 'Kopyalandı ✓';
      setTimeout(() => { b.textContent = 'Metni kopyala'; }, 1500);
    }),
    onDownload: () => downloadJson(XCache.exportFilename(result).replace('_google_onizleme', '_arsiv'), XCache.buildExport(result))
  });
  button.textContent = 'Gizle';
}

const thumbBoxes = new Map();
let thumbCache = {};

/** Listedeki kayıtların küçük resimlerini tek seferde yükler. */
async function fillThumbnails() {
  const missing = [...thumbBoxes.keys()].filter((id) => !(id in thumbCache));
  if (missing.length) {
    const res = await send({ type: 'archiveThumbs', ids: missing });
    Object.assign(thumbCache, (res && res.ok && res.thumbs) || {});
  }
  for (const [id, box] of thumbBoxes) {
    const src = thumbCache[id];
    if (!src || box.firstChild) continue;
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => box.remove();
    box.appendChild(img);
  }
}

function renderList() {
  const q = $('q').value.trim().toLocaleLowerCase('tr');
  const list = $('list');
  list.textContent = '';
  thumbBoxes.clear();
  const shown = items.filter((it) => !q ||
    [it.title, it.description, it.queried].some((s) => (s || '').toLocaleLowerCase('tr').includes(q)));

  const total = items.reduce((n, it) => n + (it.size || 0), 0);
  $('summary').textContent = items.length
    ? `${items.length} kayıt · yaklaşık ${formatSize(total)}` + (q ? ` · ${shown.length} sonuç` : '')
    : 'Arşiv boş.';

  if (!shown.length) {
    list.appendChild(el('div', 'empty', items.length
      ? 'Aramayla eşleşen kayıt yok.'
      : 'Henüz kayıt yok. Bir önizleme kartında "Arşive kaydet" düğmesine bastığınızda kayıt burada görünür.'));
    return;
  }

  for (const it of shown) {
    const card = el('div', 'item');
    const head = el('div', 'item-head');
    const main = el('div', 'item-main');
    const p = XCache.parseStatusUrl(it.queried);
    const author = p && XCache.authorFromTitle(it.title);
    const titleEl = el('div', 'item-title', author ? `${author} @${p.user || ''}` : (it.title || it.queried));
    if (it.imported) titleEl.appendChild(el('span', 'tag', 'içe aktarıldı'));
    main.appendChild(titleEl);
    if (it.description) main.appendChild(el('div', 'item-desc', it.description));
    const meta = el('div', 'item-meta');
    const a = el('a', null, it.queried);
    a.href = it.queried; a.target = '_blank'; a.rel = 'noopener noreferrer';
    meta.append(a, ' · kaydedildi: ' + XCache.formatTR(new Date(it.savedAt)));
    main.appendChild(meta);

    const thumb = el('div', 'item-thumb');
    thumbBoxes.set(it.id, thumb);
    const actions = el('div', 'item-actions');
    const detail = el('div', 'detail');
    const showBtn = btn('Göster', () => toggleDetail(it, detail, showBtn));
    let armTimer = null;
    const delBtn = btn('Sil', async () => {
      if (!delBtn.classList.contains('armed')) {
        delBtn.classList.add('armed');
        delBtn.textContent = 'Emin misiniz?';
        armTimer = setTimeout(() => { delBtn.classList.remove('armed'); delBtn.textContent = 'Sil'; }, 3000);
        return;
      }
      clearTimeout(armTimer);
      await send({ type: 'archiveDelete', id: it.id });
      await load();
    }, 'danger');
    actions.append(showBtn, delBtn);
    head.append(thumb, main, actions);
    card.append(head, detail);
    list.appendChild(card);
  }
  fillThumbnails();
}

async function load() {
  thumbCache = {};
  const res = await send({ type: 'archiveList' });
  items = (res && res.ok && res.items) || [];
  renderList();
}

$('q').addEventListener('input', renderList);
$('export').addEventListener('click', async () => {
  const res = await send({ type: 'archiveExport' });
  if (!res || !res.ok) return;
  const stamp = new Date().toISOString().slice(0, 10);
  downloadJson(`google_onbellek_arsivi_${stamp}.json`, {
    aciklama: 'Google Önbellek Önizleme yerel arşivinin dışa aktarımı.',
    disa_aktarma_utc: new Date().toISOString(),
    kayit_sayisi: res.records.length,
    kayitlar: res.records.map(XCache.buildArchiveExport)
  });
});

// İçe aktarma: eklentinin dışa aktardığı JSON'lar, elle hazırlanmış önizleme JSON'u ya da ham linkdetails yanıtı
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  const box = $('import-status');
  box.hidden = false;
  box.textContent = 'İçe aktarılıyor…';
  const lines = [];
  let added = 0, dup = 0, failed = 0;
  for (const f of files) {
    if (f.size > 20 * 1048576) { failed++; lines.push(`${f.name}: dosya çok büyük.`); continue; }
    const parsed = XCache.parseImportFile(await f.text(), f.lastModified);
    if (!parsed.items.length) { failed++; lines.push(`${f.name}: ${parsed.error || 'okunamadı'}`); continue; }
    const res = await send({ type: 'archiveImport', items: parsed.items, fileName: f.name });
    if (!res || !res.ok) { failed++; lines.push(`${f.name}: ${(res && res.error) || 'kaydedilemedi'}`); continue; }
    for (const r of res.results) {
      if (!r.ok) { failed++; lines.push(`${f.name}: ${r.error}`); } else if (r.duplicate) dup++; else added++;
    }
  }
  const head = [`${added} kayıt eklendi`, dup ? `${dup} kayıt zaten arşivdeydi` : '', failed ? `${failed} sorun` : '']
    .filter(Boolean).join(' · ');
  box.textContent = head + (lines.length ? '\n' + lines.join('\n') : '');
  await load();
});

load();
