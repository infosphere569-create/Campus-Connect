// Decorative only: feeds the cursor position to the CSS spotlight. No app logic here.
(function () {
  if (!window.matchMedia('(hover:hover) and (pointer:fine)').matches) return;
  var queued = false, last = null;
  document.addEventListener('pointermove', function (e) {
    last = e;
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      var el = last.target.closest && last.target.closest('.hk-feat,.hk-kpi');
      if (!el) return;
      var r = el.getBoundingClientRect();
      el.style.setProperty('--mx', (last.clientX - r.left) + 'px');
      el.style.setProperty('--my', (last.clientY - r.top) + 'px');
    });
  }, { passive: true });
})();
