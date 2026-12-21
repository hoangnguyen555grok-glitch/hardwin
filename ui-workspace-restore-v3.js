/* Geed Hardwin — workspace restore v3
 * - Receive material handoff from Kho iframe → close overlay → put on stage
 * - Bigger stage viewport
 * - Stronger left/right/timeline splitters
 */
(function () {
  if (window.__geedWorkspaceRestoreV3) return;
  window.__geedWorkspaceRestoreV3 = true;

  function toast(msg) {
    try {
      if (typeof window.toast === 'function') window.toast(msg);
    } catch (e) {}
  }

  // Parent receives "Đưa lên sân khấu" from library iframe
  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== 'geed-community-asset-handoff') return;
    const assetId = String(data.assetId || '');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(assetId)) return;
    try {
      sessionStorage.setItem('geedCommunityAssetHandoff', assetId);
      if (data.usePreview) sessionStorage.setItem('geedCommunityAssetHandoffMode', 'preview');
      else sessionStorage.removeItem('geedCommunityAssetHandoffMode');
    } catch (e) {}

    try {
      if (window.GeedResourceHost && typeof window.GeedResourceHost.close === 'function') {
        window.GeedResourceHost.close();
      }
    } catch (e) {}

    // Top-level reload so consumeCommunityAssetHandoff runs on the real editor
    const url = new URL(window.location.href);
    url.pathname = '/';
    url.searchParams.set('asset', assetId);
    window.location.assign(url.pathname + url.search);
  });

  function biggerStage() {
    try {
      if (typeof window.stageViewZoom === 'number') {
        if (window.stageViewZoom < 1.2) window.stageViewZoom = 1.25;
      } else {
        window.stageViewZoom = 1.25;
      }
      if (typeof window.updateStageViewport === 'function') window.updateStageViewport();
      if (typeof window.renderAll === 'function') window.renderAll();
    } catch (e) {}

    const wrap = document.getElementById('stageWrap') || document.querySelector('.stagewrap');
    if (wrap) {
      wrap.style.padding = '12px';
      wrap.style.minHeight = '0';
    }
    const frame = document.getElementById('canvasFrame') || document.querySelector('.canvasframe');
    if (frame && frame.style) {
      // Prefer filling available workspace
      const availW = wrap ? Math.max(200, wrap.clientWidth - 24) : 900;
      const availH = wrap ? Math.max(200, wrap.clientHeight - 24) : 500;
      const W = Number(window.W) || 1280;
      const H = Number(window.H) || 720;
      const ratio = W / H;
      let width = Math.min(availW, availH * ratio);
      let height = width / ratio;
      if (height > availH) {
        height = availH;
        width = height * ratio;
      }
      frame.style.width = Math.round(width) + 'px';
      frame.style.height = Math.round(height) + 'px';
      frame.style.aspectRatio = W + ' / ' + H;
      frame.style.maxWidth = 'none';
    }
  }

  function ensureSplittersVisible() {
    const app = document.querySelector('.app');
    if (!app) return;

    // Default sizes a bit more practical for animation work
    try {
      if (!localStorage.getItem('geed-workspace-timeline-v2')) {
        localStorage.setItem('geed-workspace-timeline-v2', '220');
      }
      if (!localStorage.getItem('geed-workspace-left')) {
        localStorage.setItem('geed-workspace-left', '220');
      }
      if (!localStorage.getItem('geed-workspace-right')) {
        localStorage.setItem('geed-workspace-right', '240');
      }
    } catch (e) {}

    // Re-run app resizer if available
    try {
      if (app.dataset.resizableWorkspace === 'ready') {
        // already inited — still force CSS vars for visibility
      } else if (typeof window.initWorkspaceResizing === 'function') {
        window.initWorkspaceResizing();
      }
    } catch (e) {}

    let left = 220, right = 240, timeline = 220;
    try {
      left = Number(localStorage.getItem('geed-workspace-left')) || 220;
      right = Number(localStorage.getItem('geed-workspace-right')) || 240;
      timeline = Number(localStorage.getItem('geed-workspace-timeline-v2')) || 220;
    } catch (e) {}
    left = Math.max(160, Math.min(360, left));
    right = Math.max(180, Math.min(380, right));
    timeline = Math.max(140, Math.min(520, timeline));

    if (!app.classList.contains('left-collapsed')) {
      app.style.setProperty('--left-panel-width', left + 'px');
    }
    if (!app.classList.contains('right-collapsed')) {
      app.style.setProperty('--right-panel-width', right + 'px');
    }
    app.style.setProperty('--timeline-height', timeline + 'px');

    // Ensure 3 splitters exist
    const need = [
      { axis: 'vertical', side: 'left-splitter', before: '.left' },
      { axis: 'vertical', side: 'right-splitter', after: '.right' },
      { axis: 'horizontal', side: '', between: true }
    ];

    function make(axis, side) {
      const el = document.createElement('div');
      el.className = 'workspace-splitter ' + axis + (side ? ' ' + side : '');
      el.tabIndex = 0;
      el.setAttribute('role', 'separator');
      el.title = axis === 'horizontal' ? 'Kéo lên/xuống · chiều cao timeline' : 'Kéo ngang · độ rộng bảng';
      let start = 0, initial = 0, active = false;
      el.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        active = true;
        start = axis === 'horizontal' ? e.clientY : e.clientX;
        initial = axis === 'horizontal' ? timeline : (side === 'left-splitter' ? left : right);
        el.classList.add('dragging');
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      });
      el.addEventListener('pointermove', function (e) {
        if (!active) return;
        const delta = axis === 'horizontal' ? start - e.clientY : (side === 'left-splitter' ? e.clientX - start : start - e.clientX);
        if (axis === 'horizontal') timeline = Math.max(140, Math.min(520, initial + delta));
        else if (side === 'left-splitter') left = Math.max(160, Math.min(360, initial + delta));
        else right = Math.max(180, Math.min(380, initial + delta));
        if (!app.classList.contains('left-collapsed')) app.style.setProperty('--left-panel-width', left + 'px');
        if (!app.classList.contains('right-collapsed')) app.style.setProperty('--right-panel-width', right + 'px');
        app.style.setProperty('--timeline-height', timeline + 'px');
        biggerStage();
      });
      const end = function () {
        if (!active) return;
        active = false;
        el.classList.remove('dragging');
        try {
          localStorage.setItem('geed-workspace-left', String(Math.round(left)));
          localStorage.setItem('geed-workspace-right', String(Math.round(right)));
          localStorage.setItem('geed-workspace-timeline-v2', String(Math.round(timeline)));
        } catch (err) {}
        biggerStage();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      return el;
    }

    // Only add fallback splitters if none present
    if (!document.querySelector('.workspace-splitter.left-splitter')) {
      const leftPanel = document.querySelector('.app > .left');
      if (leftPanel && leftPanel.parentElement) {
        leftPanel.insertAdjacentElement('afterend', make('vertical', 'left-splitter'));
      }
    }
    if (!document.querySelector('.workspace-splitter.right-splitter')) {
      const rightPanel = document.querySelector('.app > .right');
      if (rightPanel && rightPanel.parentElement) {
        rightPanel.insertAdjacentElement('beforebegin', make('vertical', 'right-splitter'));
      }
    }
    if (!document.querySelector('.workspace-splitter.horizontal')) {
      const timelineEl = document.querySelector('.app .timeline');
      if (timelineEl) {
        timelineEl.insertAdjacentElement('beforebegin', make('horizontal', ''));
      }
    }

    document.querySelectorAll('.workspace-splitter').forEach(function (el) {
      el.style.zIndex = '120';
      el.style.pointerEvents = 'auto';
      el.style.opacity = '1';
      el.style.visibility = 'visible';
    });
  }

  function boot() {
    ensureSplittersVisible();
    biggerStage();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 500);
  setTimeout(boot, 1500);
  window.addEventListener('resize', function () { setTimeout(biggerStage, 40); });
})();
