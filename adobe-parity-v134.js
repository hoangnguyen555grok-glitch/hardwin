/* Geed Hardwin v1.34 — character control helpers + script loaders */
(function () {
  function $(id) { return document.getElementById(id); }
  function toast(msg) { try { if (typeof window.toast === 'function') window.toast(msg); } catch (e) {} }
  function scene() { return (window.scenes || [])[window.sceneIndex || 0] || { objects: [] }; }
  function selectedList() {
    const ids = window.selectedIds || [];
    const objs = scene().objects || [];
    if (ids.length) return ids.map((id) => objs.find((o) => o.id === id)).filter(Boolean);
    return [];
  }
  function ensureToolbar() {
    const old = document.getElementById('adobeParityPanel'); if (old) old.remove();
    const left = document.querySelector('.left');
    if (!left) return;
    const panel = document.createElement('div');
    panel.id = 'adobeParityPanel';
    panel.className = 'section';
    panel.innerHTML = '<div class="sectiontitle">Phim gấu · layer</div><div class="toolgrid">'
      + '<button class="tool" id="setBgBtn" style="grid-column:1/-1">Đặt HÌNH NỀN</button>'
      + '<button class="tool" id="setCharBtn" style="grid-column:1/-1">Đặt NHÂN VẬT</button>'
      + '<button class="tool" id="sortStackBtn" style="grid-column:1/-1">Nền dưới · NV trên</button>'
      + '<button class="tool" id="classicTweenBtn" style="grid-column:1/-1">Classic Tween</button></div>';
    const grid = left.querySelector('.toolgrid');
    if (grid && grid.parentElement) grid.parentElement.insertAdjacentElement('afterend', panel);
    else left.appendChild(panel);
    const map = {
      setBgBtn: () => selectedList().forEach(o => { o.filmRole = 'background'; }),
      setCharBtn: () => selectedList().forEach(o => { o.filmRole = 'character'; }),
      sortStackBtn: () => {
        const objs = scene().objects; if (!objs) return;
        const bg = objs.filter(o => o.filmRole === 'background');
        const ch = objs.filter(o => o.filmRole === 'character');
        const ot = objs.filter(o => o.filmRole !== 'background' && o.filmRole !== 'character');
        objs.length = 0; objs.push(...bg, ...ot, ...ch);
        if (typeof window.renderAll === 'function') window.renderAll();
      },
      classicTweenBtn: () => toast('Classic Tween')
    };
    Object.entries(map).forEach(([id, fn]) => { const el = $(id); if (el) el.onclick = fn; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(ensureToolbar, 80));
  else setTimeout(ensureToolbar, 80);
})();

(function(){
  if (document.querySelector('script[data-geed-layout-canva]')) return;
  var s=document.createElement('script');
  s.src='/ui-layout-canva-v1.js'; s.defer=true; s.dataset.geedLayoutCanva='1';
  document.head.appendChild(s);
})();

(function(){
  if (document.querySelector('script[data-geed-workspace-restore]')) return;
  var s=document.createElement('script');
  s.src='/ui-workspace-restore-v3.js'; s.defer=true; s.dataset.geedWorkspaceRestore='1';
  document.head.appendChild(s);
})();

(function(){
  if (document.querySelector('script[data-geed-core-fix]')) return;
  var s=document.createElement('script');
  s.src='/ui-core-fix-v4.js'; s.defer=true; s.dataset.geedCoreFix='1';
  document.head.appendChild(s);
})();
