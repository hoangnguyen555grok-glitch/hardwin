'use strict';

(() => {
  const categories = Object.freeze({
    all: 'Tất cả vật liệu',
    backgrounds: 'Bối cảnh',
    characters: 'Nhân vật',
    props: 'Đạo cụ',
    audio: 'Âm thanh',
    effects: 'Hiệu ứng',
    fonts: 'Font chữ'
  });
  const categoryLabels = Object.freeze({
    backgrounds:'Bối cảnh',characters:'Nhân vật',props:'Đạo cụ',
    audio:'Âm thanh',effects:'Hiệu ứng',fonts:'Font chữ'
  });
  const mediaLabels = Object.freeze({image:'Hình ảnh',audio:'Âm thanh',video:'Video',font:'Font chữ'});
  const searchInput = document.getElementById('librarySearch');
  const filterButtons = [...document.querySelectorAll('[data-category]')];
  const resultsTitle = document.getElementById('resultsTitle');
  const resultsCount = document.getElementById('resultsCount');
  const assetTotal = document.getElementById('assetTotal');
  const assetGrid = document.getElementById('assetGrid');
  const emptyState = document.getElementById('emptyState');
  const emptyTitle = document.getElementById('emptyTitle');
  const emptyDescription = document.getElementById('emptyDescription');
  const emptyFootnote = document.getElementById('emptyFootnote');
  const submitDialog = document.getElementById('assetSubmitDialog');
  const submitForm = document.getElementById('assetSubmitForm');

  if (!searchInput || !resultsTitle || !resultsCount || !assetTotal || !assetGrid) return;

  let communityAssets = [];
  let activeCategory = 'all';

  function safePublicUrl(raw) {
    let url;
    try { url = new URL(String(raw || '')); } catch { return null; }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.hostname === '' || url.username || url.password) return null;
    if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' ||
        /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)) return null;
    return url.href;
  }

  function normalizeAsset(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(String(raw.id || ''))) return null;
    if (typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 120) return null;
    if (!Object.hasOwn(categoryLabels, raw.category)) return null;
    if (!Object.hasOwn(mediaLabels, raw.mediaType)) return null;
    if (raw.status !== 'published') return null;
    const url = raw.url ? safePublicUrl(raw.url) : null;
    const thumbnailUrl = raw.thumbnailUrl ? safePublicUrl(raw.thumbnailUrl) : null;
    const metadataOnly = raw.metadataOnly === true;
    if (!url && !thumbnailUrl && !metadataOnly) return null;
    return {
      id: raw.id,
      title: raw.title.trim(),
      category: raw.category,
      mediaType: raw.mediaType,
      url,
      thumbnailUrl,
      metadataOnly,
      useSourceAsPreview: raw.useSourceAsPreview !== false,
      description: String(raw.description || '').slice(0, 600),
      tags: Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === 'string').slice(0, 12) : [],
      author: String(raw.author || 'Chưa ghi tác giả').slice(0, 100),
      license: String(raw.license || 'Chưa ghi giấy phép').slice(0, 100),
      attribution: String(raw.attribution || raw.author || '').slice(0, 180),
      supportsEditor: (raw.supportsEditor === true || (raw.mediaType === 'image' && Boolean(url) && !/download-gate/i.test(String(url||'')))) && ['image','audio'].includes(raw.mediaType) && !metadataOnly,
      supportsPreviewEditor: raw.mediaType === 'image' && Boolean(thumbnailUrl || url) && !metadataOnly
    };
  }

  function addText(parent, tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = String(value || '');
    parent.appendChild(node);
    return node;
  }

  function createMedia(asset) {
    const wrap = document.createElement('div');
    wrap.className = 'asset-media';
    if (asset.mediaType === 'image') {
      const imageUrl = asset.thumbnailUrl || (asset.useSourceAsPreview ? asset.url : null);
      if (!imageUrl) {
        addText(wrap,'div','asset-media-placeholder',asset.metadataOnly ? '🔒' : '▧');
      } else {
        const img = document.createElement('img');
        img.src = imageUrl;
        img.alt = asset.title;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => { img.remove(); addText(wrap,'div','asset-media-placeholder','▧'); };
        wrap.appendChild(img);
      }
    } else if (asset.mediaType === 'audio') {
      const audio = document.createElement('audio');
      audio.controls = true; audio.preload = 'none'; audio.src = asset.url; audio.crossOrigin = 'anonymous';
      wrap.appendChild(audio);
      addText(wrap,'div','asset-media-placeholder','♫');
    } else if (asset.mediaType === 'video') {
      const video = document.createElement('video');
      video.controls = true; video.preload = 'metadata'; video.muted = true; video.playsInline = true;
      video.src = asset.url; video.crossOrigin = 'anonymous';
      wrap.appendChild(video);
    } else {
      addText(wrap,'div','asset-media-placeholder','Aa');
    }
    return wrap;
  }

  function isDirectMediaUrl(url) {
    if (!url) return false;
    return /\.(png|jpe?g|gif|webp|svg|mp3|wav|ogg|m4a)(\?|$)/i.test(String(url));
  }

  function transferToEditor(asset, usePreview = false) {
    if (!asset.supportsEditor && !asset.supportsPreviewEditor) return;
    const forcePreview = Boolean(asset.thumbnailUrl) && !isDirectMediaUrl(asset.url);
    const preview = Boolean(usePreview || forcePreview || (!asset.supportsEditor && asset.supportsPreviewEditor));
    if (!preview && !asset.supportsEditor) return;
    if (preview && !(asset.thumbnailUrl || asset.url)) return;
    try {
      sessionStorage.setItem('geedCommunityAssetHandoff', asset.id);
      if (preview) sessionStorage.setItem('geedCommunityAssetHandoffMode', 'preview');
      else sessionStorage.removeItem('geedCommunityAssetHandoffMode');
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'geed-community-asset-handoff',
          assetId: asset.id,
          usePreview: preview
        }, window.location.origin);
        return;
      }
      window.location.assign('/');
    } catch {
      window.alert('Trình duyệt không cho phép chuyển vật liệu sang editor. Hãy bật session storage rồi thử lại.');
    }
  }

  function createCard(asset) {
    const card = document.createElement('article');
    card.className = 'asset-card';
    card.appendChild(createMedia(asset));
    const content = document.createElement('div');
    content.className = 'asset-content';
    const tags = document.createElement('div');
    tags.className = 'asset-tags';
    addText(tags,'span','asset-tag',categoryLabels[asset.category]);
    addText(tags,'span','asset-tag',mediaLabels[asset.mediaType]);
    content.appendChild(tags);
    addText(content,'h4','',asset.title);
    addText(content,'p','',asset.description || 'Tài nguyên do cộng đồng đóng góp.');
    const credit = document.createElement('div');
    credit.className = 'asset-credit';
    addText(credit,'span','',asset.attribution || asset.author);
    addText(credit,'span','',asset.license);
    content.appendChild(credit);
    const actions = document.createElement('div');
    actions.className = 'asset-actions';
    const use = document.createElement('button');
    use.type = 'button';
    const canPreview = asset.supportsPreviewEditor;
    const canFull = asset.supportsEditor && isDirectMediaUrl(asset.url);
    use.textContent = asset.metadataOnly
      ? 'Chưa xác minh quyền'
      : (canFull ? '＋ Đưa lên sân khấu · Edit' : (canPreview ? '＋ Đưa ảnh xem trước lên sân khấu' : 'Chỉ xem trước'));
    use.disabled = asset.metadataOnly || (!canFull && !canPreview);
    use.addEventListener('click', () => transferToEditor(asset, !canFull && canPreview));
    actions.appendChild(use);
    if (asset.url) {
      const open = document.createElement('a');
      open.href = asset.url; open.target = '_blank'; open.rel = 'noopener noreferrer';
      open.textContent = 'Mở nguồn';
      actions.appendChild(open);
    }
    content.appendChild(actions);
    card.appendChild(content);
    return card;
  }

  function render() {
    const query = searchInput.value.trim().toLocaleLowerCase('vi');
    const matched = communityAssets.filter(asset => {
      const categoryMatches = activeCategory === 'all' || asset.category === activeCategory;
      const searchable = [asset.title,asset.description,asset.author,asset.license,...asset.tags]
        .filter(Boolean).join(' ').toLocaleLowerCase('vi');
      return categoryMatches && (!query || searchable.includes(query));
    });
    resultsTitle.textContent = categories[activeCategory] || categories.all;
    resultsCount.textContent = query ? matched.length+' kết quả phù hợp' : matched.length+' tài nguyên';
    assetTotal.textContent = String(communityAssets.length);
    assetGrid.replaceChildren();
    matched.forEach(asset => assetGrid.appendChild(createCard(asset)));
    emptyState.hidden = matched.length > 0;
  }

  filterButtons.forEach(button => button.addEventListener('click', () => {
    const category = button.dataset.category;
    if (!Object.hasOwn(categories, category)) return;
    activeCategory = category;
    filterButtons.forEach(item => item.setAttribute('aria-pressed',String(item===button)));
    render();
  }));
  searchInput.addEventListener('input',render);

  document.getElementById('openAssetSuggestion')?.addEventListener('click', () => {
    if (submitDialog?.showModal) submitDialog.showModal();
  });
  document.getElementById('closeAssetSuggestion')?.addEventListener('click', () => submitDialog?.close());
  document.getElementById('cancelAssetSuggestion')?.addEventListener('click', () => submitDialog?.close());

  async function loadCatalog() {
    const readJson = async (url, options) => {
      const response = await fetch(url, options);
      if (!response.ok) throw new Error('HTTP '+response.status);
      return response.json();
    };
    const [staticResult, notionResult] = await Promise.allSettled([
      readJson('/assets/community-library.json',{cache:'no-cache',credentials:'same-origin'}),
      readJson('/api/community-assets',{cache:'no-store',credentials:'same-origin'})
    ]);
    const staticAssets = staticResult.status === 'fulfilled' && Array.isArray(staticResult.value?.assets) ? staticResult.value.assets : [];
    const notionAssets = notionResult.status === 'fulfilled' && Array.isArray(notionResult.value?.assets) ? notionResult.value.assets : [];
    const seen = new Set();
    communityAssets = [...notionAssets,...staticAssets].map(normalizeAsset).filter(asset => {
      if (!asset || seen.has(asset.id)) return false;
      seen.add(asset.id);
      return true;
    }).slice(0,500);
    render();
  }

  render();
  loadCatalog();
})();
