const PALETTE = [
  { color: '#ffffff', label: 'Beyaz' },
  { color: '#151922', label: 'Kömür' },
  { color: '#67b8ff', label: 'Safir' },
  { color: '#34d399', label: 'Zümrüt' },
  { color: '#fbbf24', label: 'Kehribar' },
  { color: '#f87171', label: 'Mercan' },
];

const DARK_BG = '#0b0f17';
const LIGHT_BG = '#f8fafc';

export function mountCanvas(container, onSendImage) {
  if (!container) return () => {};

  const isLightTheme = document.documentElement.getAttribute('data-theme') === 'light';
  let bgDark = !isLightTheme;
  let brushColor = bgDark ? '#ffffff' : '#151922';
  let brushSize = 4;
  let tool = 'pen'; // 'pen' | 'eraser' | 'blur' | 'text'
  let dashed = false;
  let drawing = false;
  let activeSource = null;
  let lastPt = null;
  const undoStack = [];

  container.innerHTML = `
    <div class="canvas-studio">
      <div class="canvas-toolbar">
        <div class="canvas-group canvas-colors" role="group" aria-label="Fırça renkleri">
          ${PALETTE.map(
            (p) =>
              `<button type="button" class="canvas-swatch${p.color === brushColor ? ' active' : ''}" data-color="${p.color}" title="${p.label}" style="background:${p.color}"></button>`,
          ).join('')}
          <input type="color" class="canvas-color-picker" value="${brushColor}" title="Özel Renk Seç" />
        </div>

        <div class="canvas-group canvas-size-wrap" title="Fırça kalınlığı">
          <span>Kalınlık</span>
          <div class="custom-slider-box">
            <div class="custom-slider-track"><div class="custom-slider-fill" style="width:${((brushSize - 2) / 22) * 100}%"></div></div>
            <div class="custom-slider-thumb" style="left:${((brushSize - 2) / 22) * 100}%"></div>
            <input type="range" class="canvas-size" min="2" max="24" value="${brushSize}" />
          </div>
          <span class="canvas-size-val">${brushSize}px</span>
        </div>

        <div class="canvas-group canvas-actions">
          <button type="button" class="btn canvas-tool active" data-canvas-tool="pen">Kalem</button>
          <button type="button" class="btn canvas-dashed" aria-pressed="false" title="Kesik Çizgi">Kesik</button>
          <button type="button" class="btn canvas-tool" data-canvas-tool="blur" title="Alanı Bulanıklaştır / Sansürle">Blur</button>
          <button type="button" class="btn canvas-tool" data-canvas-tool="text" title="Metin Ekle">Metin</button>
          <button type="button" class="btn canvas-tool" data-canvas-tool="eraser">Silgi</button>
          <button type="button" class="btn canvas-undo" title="Geri Al (Ctrl+Z)">Geri Al</button>
          <button type="button" class="btn canvas-bg-toggle">${bgDark ? 'Zemin: Koyu' : 'Zemin: Açık'}</button>
          <button type="button" class="btn canvas-clear">Temizle</button>
          <button type="button" class="btn btn-primary canvas-send">Sohbete Gönder</button>
        </div>
      </div>

      <div class="canvas-stage">
        <canvas class="canvas-surface" width="960" height="540"></canvas>
      </div>
    </div>
  `;

  const canvas = container.querySelector('.canvas-surface');
  const stage = container.querySelector('.canvas-stage');
  const ctx = canvas.getContext('2d');
  const sizeInput = container.querySelector('.canvas-size');
  const sizeVal = container.querySelector('.canvas-size-val');
  const dashedBtn = container.querySelector('.canvas-dashed');
  const undoBtn = container.querySelector('.canvas-undo');
  const bgBtn = container.querySelector('.canvas-bg-toggle');
  const clearBtn = container.querySelector('.canvas-clear');
  const sendBtn = container.querySelector('.canvas-send');
  const colorPicker = container.querySelector('.canvas-color-picker');
  const swatches = container.querySelectorAll('.canvas-swatch');
  const toolBtns = container.querySelectorAll('.canvas-tool');

  const bgColor = () => (bgDark ? DARK_BG : LIGHT_BG);

  const pushSnapshot = () => {
    try {
      undoStack.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (undoStack.length > 25) undoStack.shift();
    } catch {
      /* ignore security/memory limits */
    }
  };

  const restoreUndo = () => {
    const snap = undoStack.pop();
    if (snap) ctx.putImageData(snap, 0, 0);
  };

  const fillBackground = () => {
    pushSnapshot();
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = bgColor();
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  };

  ctx.fillStyle = bgColor();
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const pointFromEvent = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return {
      x: (ev.clientX - rect.left) * scaleX,
      y: (ev.clientY - rect.top) * scaleY,
      clientX: ev.clientX - rect.left,
      clientY: ev.clientY - rect.top,
    };
  };

  const setActiveTool = (nextTool) => {
    tool = nextTool;
    toolBtns.forEach((b) => b.classList.toggle('active', b.dataset.canvasTool === nextTool));
  };

  const applyBlurAt = (pt) => {
    const radius = Math.max(14, brushSize * 3);
    const block = 8;
    const sx = Math.max(0, Math.floor(pt.x - radius));
    const sy = Math.max(0, Math.floor(pt.y - radius));
    const sw = Math.min(canvas.width - sx, radius * 2);
    const sh = Math.min(canvas.height - sy, radius * 2);
    if (sw <= 0 || sh <= 0) return;
    const img = ctx.getImageData(sx, sy, sw, sh);
    const d = img.data;
    for (let y = 0; y < sh; y += block) {
      for (let x = 0; x < sw; x += block) {
        const idx = (Math.min(sh - 1, y + 2) * sw + Math.min(sw - 1, x + 2)) * 4;
        const r = d[idx];
        const g = d[idx + 1];
        const b = d[idx + 2];
        for (let dy = 0; dy < block && y + dy < sh; dy++) {
          for (let dx = 0; dx < block && x + dx < sw; dx++) {
            const p = ((y + dy) * sw + (x + dx)) * 4;
            d[p] = r;
            d[p + 1] = g;
            d[p + 2] = b;
          }
        }
      }
    }
    ctx.putImageData(img, sx, sy);
  };

  const spawnTextBox = (pt) => {
    stage.querySelector('.canvas-text-float')?.remove();
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'canvas-text-float';
    inp.placeholder = 'Metin yaz & Enter...';
    inp.style.left = `${Math.max(8, Math.min(stage.clientWidth - 160, pt.clientX))}px`;
    inp.style.top = `${Math.max(8, Math.min(stage.clientHeight - 36, pt.clientY - 12))}px`;
    inp.style.color = brushColor;
    stage.appendChild(inp);
    inp.focus();

    let committed = false;
    const commitText = () => {
      if (committed) return;
      committed = true;
      const val = inp.value.trim();
      inp.remove();
      if (!val) return;
      pushSnapshot();
      ctx.save();
      ctx.fillStyle = brushColor;
      ctx.font = `600 ${Math.max(16, brushSize * 3)}px Inter, system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText(val, pt.x, pt.y);
      ctx.restore();
    };

    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitText();
      } else if (e.key === 'Escape') {
        committed = true;
        inp.remove();
      }
    });
    inp.addEventListener('blur', commitText);
  };

  const activeStrokeColor = () => (tool === 'eraser' ? bgColor() : brushColor);
  const activeStrokeWidth = () => (tool === 'eraser' ? Math.max(brushSize * 2, 10) : brushSize);

  const startStroke = (pt) => {
    if (tool === 'text') {
      spawnTextBox(pt);
      return;
    }
    pushSnapshot();
    drawing = true;
    lastPt = pt;
    if (tool === 'blur') {
      applyBlurAt(pt);
      return;
    }
    ctx.fillStyle = activeStrokeColor();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, activeStrokeWidth() / 2, 0, Math.PI * 2);
    ctx.fill();
  };

  const moveStroke = (pt) => {
    if (!drawing || !lastPt) return;
    if (tool === 'blur') {
      applyBlurAt(pt);
      lastPt = pt;
      return;
    }
    ctx.save();
    ctx.strokeStyle = activeStrokeColor();
    ctx.lineWidth = activeStrokeWidth();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dashed && tool === 'pen') {
      ctx.setLineDash([Math.max(8, brushSize * 2.5), Math.max(6, brushSize * 1.8)]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.moveTo(lastPt.x, lastPt.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    lastPt = pt;
  };

  const endStroke = () => {
    drawing = false;
    lastPt = null;
    activeSource = null;
  };

  const onPointerDown = (ev) => {
    if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
    activeSource = 'pointer';
    canvas.setPointerCapture?.(ev.pointerId);
    startStroke(pointFromEvent(ev));
  };

  const onPointerMove = (ev) => {
    if (activeSource !== 'pointer' || !drawing) return;
    moveStroke(pointFromEvent(ev));
  };

  const onPointerUp = (ev) => {
    if (activeSource !== 'pointer') return;
    canvas.releasePointerCapture?.(ev.pointerId);
    endStroke();
  };

  const onMouseDown = (ev) => {
    if (activeSource === 'pointer' || ev.button !== 0) return;
    activeSource = 'mouse';
    startStroke(pointFromEvent(ev));
  };

  const onMouseMove = (ev) => {
    if (activeSource !== 'mouse' || !drawing) return;
    moveStroke(pointFromEvent(ev));
  };

  const onMouseUp = () => {
    if (activeSource !== 'mouse') return;
    endStroke();
  };

  const onKeyDown = (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
      ev.preventDefault();
      restoreUndo();
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('keydown', onKeyDown);

  swatches.forEach((btn) => {
    btn.addEventListener('click', () => {
      brushColor = btn.dataset.color || '#ffffff';
      if (colorPicker) colorPicker.value = brushColor;
      if (tool === 'eraser' || tool === 'blur') setActiveTool('pen');
      swatches.forEach((s) => s.classList.toggle('active', s === btn));
    });
  });

  colorPicker?.addEventListener('input', () => {
    brushColor = colorPicker.value || '#ffffff';
    if (tool === 'eraser' || tool === 'blur') setActiveTool('pen');
    swatches.forEach((s) => s.classList.remove('active'));
  });

  toolBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveTool(btn.dataset.canvasTool || 'pen');
    });
  });

  dashedBtn?.addEventListener('click', () => {
    dashed = !dashed;
    dashedBtn.classList.toggle('active', dashed);
    dashedBtn.setAttribute('aria-pressed', dashed ? 'true' : 'false');
    if (tool === 'eraser' || tool === 'blur') setActiveTool('pen');
  });

  undoBtn?.addEventListener('click', restoreUndo);

  const sizeFill = container.querySelector('.custom-slider-fill');
  const sizeThumb = container.querySelector('.custom-slider-thumb');

  sizeInput?.addEventListener('input', () => {
    brushSize = Math.min(24, Math.max(2, Number(sizeInput.value) || 4));
    const pct = `${((brushSize - 2) / 22) * 100}%`;
    if (sizeFill) sizeFill.style.width = pct;
    if (sizeThumb) sizeThumb.style.left = pct;
    if (sizeVal) sizeVal.textContent = `${brushSize}px`;
  });

  bgBtn?.addEventListener('click', () => {
    bgDark = !bgDark;
    bgBtn.textContent = bgDark ? 'Zemin: Koyu' : 'Zemin: Açık';
    fillBackground();
  });

  clearBtn?.addEventListener('click', fillBackground);

  sendBtn?.addEventListener('click', () => {
    onSendImage?.(canvas.toDataURL('image/png'));
  });

  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('keydown', onKeyDown);
  };
}
