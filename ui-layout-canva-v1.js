/* Geed Hardwin — layout polish v2
 * Real GEED screen share (MCP) near Export
 * Stage preset must change visible aspect ratio
 * Compact MovieClip banner + stronger splitters + black chrome
 */
(function () {
  if (window.__geedLayoutCanvaV2) return;
  window.__geedLayoutCanvaV2 = true;

  function $(id) { return document.getElementById(id); }

  function ensureTopShareButton() {
    const exportBox = $('exportOptions');
    if (!exportBox || !exportBox.parentElement) return null;

    let btn = $('geedTopScreenShareBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'geedTopScreenShareBtn';
      btn.type = 'button';
      btn.className = 'ghost geed-share-topbar-btn';
      btn.textContent = 'GEED · Chia sẻ màn hình';
      btn.title = 'Bật chia sẻ tab GEED cho ChatGPT / MCP (getDisplayMedia)';
      btn.setAttribute('aria-label', 'GEED · Chia sẻ màn hình');
      exportBox.parentElement.insertBefore(btn, exportBox);
      btn.addEventListener('click', onTopShareClick);
    }

    // Restore AI Bridge label if we previously hijacked it
    const bridge = $('aiBridgeOpen');
    if (bridge && /Chia sẻ màn hình/i.test(bridge.textContent || '')) {
      bridge.textContent = '✦ AI Bridge';
      bridge.title = 'Open AI control bridge';
    }
    return btn;
  }

  function onTopShareClick(ev) {
    ev.preventDefault();
    // Prefer real MCP panel controls
    const panel = ensureSharePanelVisible();
    const start = panel && panel.querySelector('button');
    // Find "Bật chia sẻ" button specifically
    const buttons = panel ? Array.from(panel.querySelectorAll('button')) : [];
    const startBtn = buttons.find(b => /Bật chia sẻ|Đang chia sẻ/i.test(b.textContent || '')) || null;
    const stopBtn = buttons.find(b => /^Dừng$/i.test((b.textContent || '').trim())) || null;
    if (startBtn && !startBtn.disabled && !/Đang chia sẻ/i.test(startBtn.textContent || '')) {
      startBtn.click();
      return;
    }
    // Fallback: try getDisplayMedia directly so the button is never "dead"
    if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
      navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 1, max: 2 }, displaySurface: 'browser' },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include'
      }).then(stream => {
        window.__geedManualShareStream = stream;
        stream.getVideoTracks().forEach(tr => {
          tr.addEventListener('ended', () => { window.__geedManualShareStream = null; });
        });
        if (typeof window.toast === 'function') window.toast('Đã bật chia sẻ tab · chọn đúng thẻ GEED');
        else alert('Đã bật chia sẻ tab. Chọn đúng thẻ GEED trong hộp thoại Chrome.');
      }).catch(err => {
        if (typeof window.toast === 'function') window.toast(err.message || 'Không chia sẻ được màn hình');
      });
      return;
    }
    if (typeof window.toast === 'function') window.toast('Trình duyệt không hỗ trợ chia sẻ màn hình');
  }

  function ensureSharePanelVisible() {
    let panel = $('geed-live-screen-share');
    if (!panel) {
      // Trigger MCP bridge to create it if loaded
      document.dispatchEvent(new CustomEvent('geed-auth-ready'));
      panel = $('geed-live-screen-share');
    }
    if (!panel) return null;
    // Dock compact under topbar, near Export (not bottom corner)
    panel.style.cssText = [
      'position:fixed', 'top:52px', 'right:12px', 'bottom:auto', 'left:auto',
      'z-index:19999', 'width:min(280px,calc(100vw - 24px))', 'padding:8px 10px',
      'background:#121214', 'color:#edf2f8', 'border:1px solid #3a3a42',
      'border-radius:10px', 'box-shadow:0 12px 32px #000a',
      'font:11px/1.35 Inter,ui-sans-serif,system-ui,sans-serif'
    ].join(';');
    panel.hidden = false;
    return panel;
  }

  function forceStageAspect() {
    const frame = $('canvasFrame') || document.querySelector('.canvasframe');
    const wrap = $('stageWrap') || document.querySelector('.stagewrap');
    const sel = $('stagePreset');
    if (!frame) return;

    const presets = {
      landscape: { w: 1280, h: 720 },
      portrait: { w: 720, h: 1280 },
      square: { w: 1080, h: 1080 },
      social: { w: 1080, h: 1350 }
    };
    const key = sel && sel.value || 'landscape';
    const p = presets[key] || presets.landscape;

    // Prefer live W/H from app if available
    const W = Number(window.W) || p.w;
    const H = Number(window.H) || p.h;

    frame.style.aspectRatio = W + ' / ' + H;
    frame.style.maxWidth = 'none';
    frame.style.flex = '0 0 auto';

    if (wrap) {
      const availW = Math.max(120, wrap.clientWidth - 48);
      const availH = Math.max(120, wrap.clientHeight - 48);
      const ratio = W / H;
      let width = Math.min(availW, availH * ratio);
      let height = width / ratio;
      if (height > availH) { height = availH; width = height * ratio; }
      frame.style.width = Math.round(width) + 'px';
      frame.style.height = Math.round(height) + 'px';
    }

    // Call app viewport updater if present
    try {
      if (typeof window.updateStageViewport === 'function') window.updateStageViewport();
    } catch (e) {}

    const label = $('stageSizeLabel');
    if (label) label.textContent = W + ' × ' + H + ' · ' + (W > H ? '16:9 ngang' : W < H ? '9:16 dọc' : '1:1');
  }

  function wireStagePreset() {
    const sel = $('stagePreset');
    if (!sel || sel.dataset.geedAspectWired) return;
    sel.dataset.geedAspectWired = '1';

    // Clearer labels
    const map = {
      landscape: 'YouTube · ngang 16:9',
      portrait: 'Short / TikTok · dọc 9:16',
      square: 'Vuông 1:1',
      social: 'Portrait 4:5'
    };
    Array.from(sel.options).forEach(opt => { if (map[opt.value]) opt.textContent = map[opt.value]; });

    const chip = document.querySelector('.stagebar .scenechip');
    if (chip) chip.textContent = 'SÂN KHẤU';

    const onChange = () => {
      // Let app handler run first, then force visible geometry
      setTimeout(forceStageAspect, 30);
      setTimeout(forceStageAspect, 120);
      setTimeout(forceStageAspect, 400);
    };
    sel.addEventListener('change', onChange);

    // Studio mode switches
    document.querySelectorAll('[data-studio-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-studio-mode');
        if (mode === 'short') { sel.value = 'portrait'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        if (mode === 'film') { sel.value = 'landscape'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        onChange();
      });
    });

    onChange();
    window.addEventListener('resize', () => setTimeout(forceStageAspect, 50));
  }

  function compactMovieClipBanner() {
    const bar = $('symbolEditBanner');
    if (!bar) return;
    bar.style.cssText = [
      'display:flex', 'align-items:center', 'justify-content:space-between', 'gap:8px',
      'padding:4px 10px', 'min-height:28px', 'max-height:32px',
      'background:#121214', 'border-bottom:1px solid #2a2a30', 'color:#c8c8ce',
      'font-size:11px', 'line-height:1.2'
    ].join(';');
    const title = $('symbolEditTitle');
    if (title) {
      title.style.fontSize = '11px';
      title.style.fontWeight = '600';
    }
    // Shrink sibling descriptive span if present
    bar.querySelectorAll('span, label').forEach(el => {
      el.style.fontSize = '10px';
      el.style.color = '#9a9aa3';
    });
    const done = bar.querySelector('button');
    if (done) {
      done.style.padding = '3px 8px';
      done.style.fontSize = '11px';
    }
  }

  function enhanceSplitters() {
    document.querySelectorAll('.workspace-splitter').forEach(el => {
      el.style.zIndex = '90';
      if (el.classList.contains('vertical')) {
        el.style.minWidth = '10px';
        el.style.width = '10px';
        el.style.cursor = 'col-resize';
        el.style.background = '#1c1c20';
      }
      if (el.classList.contains('horizontal')) {
        el.style.minHeight = '10px';
        el.style.height = '10px';
        el.style.cursor = 'row-resize';
        el.style.background = '#1c1c20';
      }
    });
    // Timeline drag handle hint
    const timeline = document.querySelector('.timeline');
    if (timeline && !timeline.dataset.geedResizeHint) {
      timeline.dataset.geedResizeHint = '1';
      timeline.style.borderTop = '2px solid #2a2a32';
    }
  }

  function blackChrome() {
    document.documentElement.style.colorScheme = 'dark';
    document.body.style.background = '#0b0b0d';
    const topbar = document.querySelector('.topbar');
    if (topbar) topbar.style.background = '#121214';
  }

  function boot() {
    ensureTopShareButton();
    ensureSharePanelVisible();
    wireStagePreset();
    compactMovieClipBanner();
    enhanceSplitters();
    blackChrome();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 600);
  setTimeout(boot, 1800);
  setTimeout(boot, 4000);

  // Observe MovieClip banner appearing later
  const obs = new MutationObserver(() => {
    compactMovieClipBanner();
    ensureSharePanelVisible();
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
})();
