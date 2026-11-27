import { escapeHtml } from './markdown.js';
import { persistUiPrefs, store } from './state.js';

const DEFAULT_DESIGN_HTML = `
<div class="ds-card" style="padding:24px;border-radius:18px;background:#111827;color:#f8fafc;border:1px solid rgba(255,255,255,0.12);max-width:380px;margin:16px auto;">
  <span class="ds-badge" style="display:inline-block;padding:4px 10px;border-radius:999px;background:#2563eb;color:#ffffff;font-size:11px;font-weight:700;">MASIVA DESIGN</span>
  <h2 class="ds-title" style="margin:12px 0 6px;font-size:20px;font-weight:700;">Başlangıç Bileşeni</h2>
  <p class="ds-desc" style="margin:0 0 16px;font-size:13px;color:#94a3b8;line-height:1.5;">Sohbette /design yazarak yapay zekaya CSS tasarım ürettirebilir veya buradaki öğelere tıklayıp taşıyıp boyutlandırabilirsin.</p>
  <div style="display:flex;gap:10px;flex-wrap:wrap;">
    <button type="button" class="ds-btn" style="padding:9px 16px;border-radius:10px;background:#67b8ff;color:#06121f;font-weight:700;font-size:13px;border:none;cursor:pointer;">Başlat</button>
    <button type="button" class="ds-btn-sec" style="padding:9px 16px;border-radius:10px;background:rgba(255,255,255,0.08);color:#e2e8f0;font-weight:600;font-size:13px;border:1px solid rgba(255,255,255,0.14);cursor:pointer;">Detaylar</button>
  </div>
</div>
`.trim();

function toHexColor(rgb) {
  if (!rgb) return '#111827';
  if (rgb.startsWith('#')) return rgb.length === 4 ? `#${rgb[1]}${rgb[1]}${rgb[2]}${rgb[2]}${rgb[3]}${rgb[3]}` : rgb.slice(0, 7);
  const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!m) return '#111827';
  return (
    '#' +
    [m[1], m[2], m[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Mount interactive CSS Design Studio inside container.
 * Elements can be clicked, dragged, corner-resized, recolored, and text-edited live.
 */
export function mountDesignStudio(container, { onSyncPrompt } = {}) {
  if (!container) return () => {};

  if (!store.designDoc || (!store.designDoc.html && !store.designDoc.css)) {
    store.designDoc = { html: DEFAULT_DESIGN_HTML, css: '' };
  }

  let selectedEl = null;
  let showSource = false;

  const saveFromStage = () => {
    const root = container.querySelector('.design-preview-root');
    if (root) {
      store.designDoc = {
        html: root.innerHTML,
        css: store.designDoc?.css || '',
      };
      persistUiPrefs();
    }
  };

  container.innerHTML = `
    <div class="design-studio">
      <div class="design-toolbar">
        <div class="design-toolbar-row">
          <span class="agent-badge" id="ds-sel-tag">Öğe seç</span>
          <button type="button" class="sub-chip" id="ds-toggle-src">HTML/CSS</button>
          <button type="button" class="sub-chip" id="ds-reset-btn">Sıfırla</button>
          <button type="button" class="btn btn-primary" id="ds-send-btn" style="margin-left:auto">AI'ya Gönder</button>
        </div>
        <div class="design-inspector" id="ds-inspector">
          <label class="ds-field-lbl">Metin<input id="ds-edit-text" class="field ds-mini-input" placeholder="Metin..." /></label>
          <label class="ds-field-lbl">Arkaplan<input id="ds-edit-bg" type="color" class="canvas-color-picker" value="#111827" /></label>
          <label class="ds-field-lbl">Yazı<input id="ds-edit-color" type="color" class="canvas-color-picker" value="#ffffff" /></label>
          <label class="ds-field-lbl">Köşe<input id="ds-edit-radius" type="number" min="0" max="99" class="field ds-num-input" value="12" /></label>
          <label class="ds-field-lbl">Boyut<input id="ds-edit-font" type="number" min="9" max="72" class="field ds-num-input" value="14" /></label>
        </div>
      </div>
      <div class="design-stage-frame" id="ds-stage-frame">
        <style id="ds-live-style">${store.designDoc?.css || ''}</style>
        <div class="design-preview-root" id="ds-preview-root">${store.designDoc?.html || DEFAULT_DESIGN_HTML}</div>
        <div class="design-sel-box" id="ds-sel-box" hidden>
          <div class="design-resize-handle" id="ds-resize-handle" title="Boyutlandırmak için sürükle"></div>
        </div>
      </div>
      <div id="ds-source-wrap" hidden style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
        <textarea id="ds-raw-html" class="field mono-text" rows="7" style="font-size:11.5px">${escapeHtml(store.designDoc?.html || '')}</textarea>
        <textarea id="ds-raw-css" class="field mono-text" rows="4" placeholder="Ek CSS kuralları..." style="font-size:11.5px">${escapeHtml(store.designDoc?.css || '')}</textarea>
        <button type="button" class="btn btn-primary" id="ds-apply-source">Kodu Uygula</button>
      </div>
    </div>
  `;

  const stageFrame = container.querySelector('#ds-stage-frame');
  const previewRoot = container.querySelector('#ds-preview-root');
  const selBox = container.querySelector('#ds-sel-box');
  const resizeHandle = container.querySelector('#ds-resize-handle');
  const selTagEl = container.querySelector('#ds-sel-tag');
  const textInp = container.querySelector('#ds-edit-text');
  const bgInp = container.querySelector('#ds-edit-bg');
  const colorInp = container.querySelector('#ds-edit-color');
  const radiusInp = container.querySelector('#ds-edit-radius');
  const fontInp = container.querySelector('#ds-edit-font');
  const inspector = container.querySelector('#ds-inspector');
  const sourceWrap = container.querySelector('#ds-source-wrap');

  const syncSelBox = () => {
    if (!selectedEl || !previewRoot.contains(selectedEl)) {
      selBox.hidden = true;
      selTagEl.textContent = 'Öğe seç';
      inspector.style.opacity = '0.55';
      return;
    }
    const fRect = stageFrame.getBoundingClientRect();
    const eRect = selectedEl.getBoundingClientRect();
    selBox.hidden = false;
    selBox.style.left = `${eRect.left - fRect.left}px`;
    selBox.style.top = `${eRect.top - fRect.top}px`;
    selBox.style.width = `${Math.max(12, eRect.width)}px`;
    selBox.style.height = `${Math.max(12, eRect.height)}px`;
    selTagEl.textContent = `<${selectedEl.tagName.toLowerCase()}>`;
    inspector.style.opacity = '1';

    const cs = getComputedStyle(selectedEl);
    textInp.value = selectedEl.childElementCount === 0 ? selectedEl.textContent || '' : '';
    textInp.disabled = selectedEl.childElementCount > 0;
    bgInp.value = toHexColor(cs.backgroundColor);
    colorInp.value = toHexColor(cs.color);
    radiusInp.value = String(parseInt(cs.borderRadius, 10) || 0);
    fontInp.value = String(parseInt(cs.fontSize, 10) || 14);
  };

  let dragMode = null; // 'move' | 'resize'
  let dragStart = null;

  const onPointerDown = (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === 'ds-resize-handle' && selectedEl) {
      e.preventDefault();
      e.stopPropagation();
      const rect = selectedEl.getBoundingClientRect();
      dragMode = 'resize';
      dragStart = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height };
      return;
    }
    if (previewRoot.contains(t)) {
      e.preventDefault();
      selectedEl = t === previewRoot ? previewRoot.firstElementChild : t;
      if (selectedEl) {
        const curPos = getComputedStyle(selectedEl).position;
        if (curPos === 'static') selectedEl.style.position = 'relative';
        const curLeft = parseFloat(selectedEl.style.left || '0') || 0;
        const curTop = parseFloat(selectedEl.style.top || '0') || 0;
        dragMode = 'move';
        dragStart = { x: e.clientX, y: e.clientY, left: curLeft, top: curTop };
      }
      syncSelBox();
    }
  };

  const onPointerMove = (e) => {
    if (!dragMode || !selectedEl || !dragStart) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (dragMode === 'move') {
      selectedEl.style.left = `${Math.round(dragStart.left + dx)}px`;
      selectedEl.style.top = `${Math.round(dragStart.top + dy)}px`;
    } else if (dragMode === 'resize') {
      selectedEl.style.width = `${Math.max(24, Math.round(dragStart.w + dx))}px`;
      selectedEl.style.height = `${Math.max(20, Math.round(dragStart.h + dy))}px`;
      selectedEl.style.maxWidth = 'none';
    }
    syncSelBox();
  };

  const onPointerUp = () => {
    if (dragMode) {
      dragMode = null;
      dragStart = null;
      saveFromStage();
    }
  };

  const onDblClick = (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || !previewRoot.contains(t) || t === previewRoot) return;
    if (t.childElementCount > 0) return;
    t.contentEditable = 'true';
    t.focus();
    const done = () => {
      t.removeAttribute('contentEditable');
      saveFromStage();
      syncSelBox();
      t.removeEventListener('blur', done);
    };
    t.addEventListener('blur', done);
  };

  textInp.addEventListener('input', () => {
    if (!selectedEl || selectedEl.childElementCount > 0) return;
    selectedEl.textContent = textInp.value;
    saveFromStage();
    syncSelBox();
  });
  bgInp.addEventListener('input', () => {
    if (!selectedEl) return;
    selectedEl.style.backgroundColor = bgInp.value;
    saveFromStage();
  });
  colorInp.addEventListener('input', () => {
    if (!selectedEl) return;
    selectedEl.style.color = colorInp.value;
    saveFromStage();
  });
  radiusInp.addEventListener('input', () => {
    if (!selectedEl) return;
    selectedEl.style.borderRadius = `${Math.max(0, Number(radiusInp.value) || 0)}px`;
    saveFromStage();
  });
  fontInp.addEventListener('input', () => {
    if (!selectedEl) return;
    selectedEl.style.fontSize = `${Math.max(8, Number(fontInp.value) || 14)}px`;
    saveFromStage();
    syncSelBox();
  });

  container.querySelector('#ds-toggle-src')?.addEventListener('click', () => {
    showSource = !showSource;
    sourceWrap.hidden = !showSource;
    sourceWrap.style.display = showSource ? 'flex' : 'none';
    const rawHtmlEl = container.querySelector('#ds-raw-html');
    const rawCssEl = container.querySelector('#ds-raw-css');
    if (rawHtmlEl) rawHtmlEl.value = store.designDoc?.html || '';
    if (rawCssEl) rawCssEl.value = store.designDoc?.css || '';
  });

  container.querySelector('#ds-apply-source')?.addEventListener('click', () => {
    const nextHtml = container.querySelector('#ds-raw-html')?.value || '';
    const nextCss = container.querySelector('#ds-raw-css')?.value || '';
    store.designDoc = { html: nextHtml, css: nextCss };
    persistUiPrefs();
    const styleEl = container.querySelector('#ds-live-style');
    if (styleEl) styleEl.textContent = nextCss;
    previewRoot.innerHTML = nextHtml;
    selectedEl = null;
    syncSelBox();
  });

  container.querySelector('#ds-reset-btn')?.addEventListener('click', () => {
    store.designDoc = { html: DEFAULT_DESIGN_HTML, css: '' };
    persistUiPrefs();
    const styleEl = container.querySelector('#ds-live-style');
    if (styleEl) styleEl.textContent = '';
    previewRoot.innerHTML = DEFAULT_DESIGN_HTML;
    selectedEl = null;
    syncSelBox();
  });

  container.querySelector('#ds-send-btn')?.addEventListener('click', () => {
    saveFromStage();
    if (typeof onSyncPrompt === 'function') onSyncPrompt(store.designDoc);
  });

  stageFrame.addEventListener('pointerdown', onPointerDown);
  stageFrame.addEventListener('dblclick', onDblClick);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  syncSelBox();

  return () => {
    stageFrame.removeEventListener('pointerdown', onPointerDown);
    stageFrame.removeEventListener('dblclick', onDblClick);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  };
}
