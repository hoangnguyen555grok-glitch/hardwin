/* Geed Hardwin — core fixes v4
 * - Timeline play: ensure duration/work area so ▶ advances time
 * - Materials: force preview mode for Notion download-gate links onto stage
 * - Audio TTS handoff from resource iframe → editor timeline
 * - Hide Bear Character Workshop (save space)
 */
(function () {
  if (window.__geedCoreFixV4) return;
  window.__geedCoreFixV4 = true;

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    try { if (typeof window.toast === 'function') window.toast(msg); } catch (e) {}
  }

  function hideBearWorkshop() {
    document.querySelectorAll('.bear-workshop-card, #bearWorkshopStart, #bearManualRig').forEach(function (el) {
      el.style.display = 'none';
      el.setAttribute('hidden', 'true');
    });
  }

  function ensureTimelinePlayable() {
    var dur = $('durationInput');
    var fps = $('fpsSelect');
    if (dur) {
      var d = Number(dur.value);
      if (!Number.isFinite(d) || d < 1) {
        dur.value = '5';
        dur.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    if (fps && !fps.value) {
      fps.value = '24';
      fps.dispatchEvent(new Event('change', { bubbles: true }));
    }
    // Expand work area to full timeline if user left it collapsed to 0
    var clearBtn = $('workAreaClear');
    var range = $('frameRange');
    if (range && Number(range.max) < 1 && clearBtn) {
      try { clearBtn.click(); } catch (e) {}
    }
  }

  function wirePlaySafety() {
    var playBtn = $('playBtn');
    if (!playBtn || playBtn.dataset.geedPlaySafety) return;
    playBtn.dataset.geedPlaySafety = '1';
    playBtn.addEventListener('click', function () {
      ensureTimelinePlayable();
      // If still not advancing after a tick, nudge duration once
      setTimeout(function () {
        var tc = $('timecode');
        var text = (tc && tc.textContent) || '';
        if (/^0?0:00/.test(text.trim()) || text.trim() === '00:00:00') {
          var dur = $('durationInput');
          if (dur && Number(dur.value) < 3) {
            dur.value = '5';
            dur.dispatchEvent(new Event('change', { bubbles: true }));
          }
          var clearBtn = $('workAreaClear');
          if (clearBtn) try { clearBtn.click(); } catch (e) {}
        }
      }, 400);
    }, true);
  }

  // Parent: material + audio handoffs from resource host iframe
  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'geed-community-asset-handoff') {
      var assetId = String(data.assetId || '');
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(assetId)) return;
      try {
        sessionStorage.setItem('geedCommunityAssetHandoff', assetId);
        // Always prefer preview for stage display when requested or by default for library links
        if (data.usePreview !== false) sessionStorage.setItem('geedCommunityAssetHandoffMode', 'preview');
        else sessionStorage.removeItem('geedCommunityAssetHandoffMode');
        // Force preview — Notion items are almost always preview thumbnails
        sessionStorage.setItem('geedCommunityAssetHandoffMode', 'preview');
      } catch (e) {}
      try {
        if (window.GeedResourceHost && typeof window.GeedResourceHost.close === 'function') {
          window.GeedResourceHost.close();
        }
      } catch (e) {}
      window.location.assign('/?asset=' + encodeURIComponent(assetId) + '&preview=1');
      return;
    }

    if (data.type === 'geed-tts-audio-handoff') {
      var transferId = String(data.transferId || '');
      if (!transferId) return;
      try { sessionStorage.setItem('geedTtsAudioHandoff', transferId); } catch (e) {}
      try {
        if (window.GeedResourceHost && typeof window.GeedResourceHost.close === 'function') {
          window.GeedResourceHost.close();
        }
      } catch (e) {}
      window.location.assign('/?audioHandoff=1');
    }
  });

  // If URL has preview=1, force preview handoff mode before app consumes it
  try {
    var params = new URLSearchParams(window.location.search);
    if (params.get('preview') === '1' || params.get('asset')) {
      sessionStorage.setItem('geedCommunityAssetHandoffMode', 'preview');
      if (params.get('asset')) {
        sessionStorage.setItem('geedCommunityAssetHandoff', params.get('asset'));
      }
    }
  } catch (e) {}

  function boot() {
    hideBearWorkshop();
    ensureTimelinePlayable();
    wirePlaySafety();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 400);
  setTimeout(boot, 1500);
  setTimeout(hideBearWorkshop, 3000);
})();
