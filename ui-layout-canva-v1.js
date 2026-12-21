/* Geed Hardwin — layout polish v1
 * - Move "GEED · Chia sẻ màn hình" (AI Bridge) next to Export
 * - Compact AI bridge panel
 * - Clearer stage format labels (YouTube / Short)
 * - Stronger pasteboard / stage workspace framing
 */
(function () {
  if (window.__geedLayoutCanvaV1) return;
  window.__geedLayoutCanvaV1 = true;

  function $(id) { return document.getElementById(id); }

  function moveShareNearExport() {
    const exportBox = $('exportOptions');
    const bridgeBtn = $('aiBridgeOpen');
    if (!exportBox || !bridgeBtn || !exportBox.parentElement) return;

    bridgeBtn.textContent = 'GEED · Chia sẻ màn hình';
    bridgeBtn.title = 'Kết nối AI / chia sẻ phiên làm việc tự động (đặt gần Export)';
    bridgeBtn.setAttribute('aria-label', 'GEED · Chia sẻ màn hình');
    bridgeBtn.classList.add('geed-share-topbar-btn');

    if (bridgeBtn.nextElementSibling !== exportBox) {
      exportBox.parentElement.insertBefore(bridgeBtn, exportBox);
    }
  }

  function relabelStagePresets() {
    const sel = $('stagePreset');
    if (!sel) return;
    const map = {
      landscape: 'YouTube · ngang 16:9',
      portrait: 'Short / TikTok · dọc 9:16',
      square: 'Vuông 1:1',
      social: 'Portrait 4:5'
    };
    Array.from(sel.options).forEach((opt) => {
      if (map[opt.value]) opt.textContent = map[opt.value];
    });
    const chip = document.querySelector('.stagebar .scenechip');
    if (chip) chip.textContent = 'SÂN KHẤU';
    const formatLabel = document.querySelector('.stage-format-control');
    if (formatLabel && formatLabel.childNodes[0] && formatLabel.childNodes[0].nodeType === 3) {
      formatLabel.childNodes[0].textContent = 'Định dạng ';
    }
  }

  function wireStudioModeToStage() {
    const buttons = document.querySelectorAll('[data-studio-mode]');
    const sel = $('stagePreset');
    if (!buttons.length || !sel) return;
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-studio-mode');
        if (mode === 'short' && sel.value !== 'portrait') {
          sel.value = 'portrait';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (mode === 'film' && sel.value !== 'landscape') {
          sel.value = 'landscape';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });
  }

  function enhancePasteboardHint() {
    const wrap = document.querySelector('.stagewrap');
    if (!wrap || wrap.dataset.geedPasteHint) return;
    wrap.dataset.geedPasteHint = '1';
    wrap.classList.add('geed-pasteboard-workspace');
    if (!sessionStorage.getItem('geedPasteHintShown')) {
      sessionStorage.setItem('geedPasteHintShown', '1');
      const tip = document.createElement('div');
      tip.className = 'geed-pasteboard-tip';
      tip.textContent = 'Vùng tối quanh khung = pasteboard · kéo / phóng để chỉnh ngoài khung xuất';
      wrap.appendChild(tip);
      setTimeout(() => tip.remove(), 6000);
    }
  }

  function boot() {
    moveShareNearExport();
    relabelStagePresets();
    wireStudioModeToStage();
    enhancePasteboardHint();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  setTimeout(boot, 800);
  setTimeout(boot, 2000);
})();
