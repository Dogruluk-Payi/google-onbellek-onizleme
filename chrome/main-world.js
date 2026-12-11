/* Sayfanın kendi dünyasında (MAIN world) çalışır: X'in /explore ve /home yönlendirmesini engeller.
 * Engellediğinde 'xc-blocked' olayını yayınlar; eklentinin içerik betiği bunu dinler. */
(function () {
  'use strict';
  const STATUS_PATH = /^\/(?:i\/web|i|[A-Za-z0-9_]{1,15})\/status(?:es)?\/\d+/;
  const BLOCK_TARGET = /^\/(?:explore|home)(?:\/|$)/;
  let lastUserAction = 0;
  const mark = () => { lastUserAction = Date.now(); };
  window.addEventListener('pointerdown', mark, true);
  window.addEventListener('keydown', mark, true);

  function shouldBlock(url) {
    if (url == null || !STATUS_PATH.test(location.pathname)) return false;
    let target;
    try { target = new URL(String(url), location.href); } catch (_) { return false; }
    if (target.origin !== location.origin || !BLOCK_TARGET.test(target.pathname)) return false;
    return Date.now() - lastUserAction > 1500; // kullanıcı kendisi tıkladıysa engelleme
  }

  function wrap(orig) {
    return function (state, title, url) {
      if (shouldBlock(url)) {
        window.dispatchEvent(new CustomEvent('xc-blocked', { detail: location.href }));
        return undefined;
      }
      return orig.apply(this, arguments);
    };
  }

  history.pushState = wrap(history.pushState);
  history.replaceState = wrap(history.replaceState);
})();
