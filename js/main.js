/**
 * main.js
 * Entry point for Haruto Live2D Interactive Rig Studio.
 * Loads model/rig.json, preloads all split transparent PNG textures,
 * runs the 60 FPS WebGL mesh + spring physics + motion + lip-sync loop,
 * and binds the Stage, Rig Parameters, and Layer Explorer UI.
 */

import { WebGLMeshRenderer } from './engine/WebGLMeshRenderer.js';
import { PhysicsEngine } from './engine/PhysicsEngine.js';
import { SkeletonRig } from './engine/SkeletonRig.js';
import { MotionController } from './engine/MotionController.js';
import { LipSyncEngine } from './engine/LipSyncEngine.js';
import { DebugOverlay } from './engine/DebugOverlay.js';

async function init() {
  const live2dCanvas = document.getElementById('live2dCanvas');
  const debugCanvas = document.getElementById('debugCanvas');
  const canvasFrame = document.getElementById('canvasFrame');
  const stageArea = document.getElementById('stageArea');
  const loadingOverlay = document.getElementById('loadingOverlay');
  const loadingText = document.getElementById('loadingText');
  const fpsDisplay = document.getElementById('fpsDisplay');
  const rendererDisplay = document.getElementById('rendererDisplay');

  // 1. Load declarative rig definition
  const res = await fetch('model/rig.json');
  if (!res.ok) throw new Error('無法讀取 model/rig.json');
  const rigData = await res.json();

  const renderer = new WebGLMeshRenderer(live2dCanvas, rigData.canvas.width, rigData.canvas.height);
  const debugOverlay = new DebugOverlay(debugCanvas, rigData.canvas.width, rigData.canvas.height);
  rendererDisplay.textContent = renderer.isWebGL ? 'WebGL Mesh' : 'Canvas 2D';

  // 2. Preload all unique texture paths referenced by layers & variants
  const uniqueSrcs = new Set();
  for (const layer of rigData.layers) {
    if (layer.src) uniqueSrcs.add(layer.src);
    if (layer.variants) {
      for (const v of Object.values(layer.variants)) {
        uniqueSrcs.add(v);
      }
    }
  }

  const allSrcs = Array.from(uniqueSrcs);
  let loadedCount = 0;
  await Promise.all(
    allSrcs.map(async (src) => {
      await renderer.loadTexture(src);
      loadedCount++;
      loadingText.textContent = `正在載入透明圖層 (${loadedCount}/${allSrcs.length})...`;
    })
  );

  // 3. Initialize engine subsystems
  const rig = new SkeletonRig(rigData, renderer);
  const physics = new PhysicsEngine(rigData.physics);
  const motion = new MotionController(rig);
  const lipSync = new LipSyncEngine();

  // Keep canvas crisp on resize
  function syncCanvasSize() {
    const rect = canvasFrame.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(rect.width, rect.height, dpr);
    debugOverlay.resize(rect.width, rect.height, dpr);
  }
  syncCanvasSize();
  new ResizeObserver(syncCanvasSize).observe(canvasFrame);

  // 4. Build UI Controls
  buildTabs();
  const exprButtons = buildExpressionButtons(rigData, motion);
  const paramControls = buildParamSliders(rigData, rig, motion);
  buildLayerInspector(rigData, rig, renderer);
  bindStageControls({
    stageArea,
    canvasFrame,
    rig,
    physics,
    motion,
    lipSync,
    debugOverlay,
    live2dCanvas,
    exprButtons,
    paramControls,
  });

  // Hide loading overlay smoothly
  loadingOverlay.classList.add('hidden');

  // 5. Main 60 FPS Animation Loop
  let lastTime = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  const lipSyncMeter = document.getElementById('lipSyncMeter');

  function tick(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    const timeSec = now / 1000;

    lipSync.update(dt);
    motion.update(dt, timeSec, lipSync);
    physics.update(dt, rig.params, timeSec);

    const drawables = rig.evaluateDrawables(physics, timeSec);
    renderer.renderScene(drawables);
    debugOverlay.render(rig, drawables, physics);

    // Sync slider readouts when not manually dragging
    if (!motion.manualOverride) {
      for (const ctrl of paramControls.values()) {
        const val = rig.params[ctrl.id];
        if (val !== undefined) {
          ctrl.input.value = val;
          ctrl.label.textContent = formatParamValue(val, ctrl.step);
        }
      }
    }

    if (lipSyncMeter) {
      lipSyncMeter.style.width = `${Math.round(lipSync.level * 100)}%`;
    }

    // FPS counter update every 0.5s
    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.5) {
      const fps = Math.round(fpsFrames / fpsAccum);
      fpsDisplay.textContent = `${fps} FPS`;
      fpsAccum = 0;
      fpsFrames = 0;
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

function formatParamValue(val, step) {
  return step < 0.1 ? val.toFixed(2) : val.toFixed(1);
}

function buildTabs() {
  const tabs = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.tab-content');

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      tabs.forEach((t) => {
        const active = t === btn;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      panels.forEach((p) => {
        p.classList.toggle('active', p.id === `panel-${target}`);
      });
    });
  });
}

function buildExpressionButtons(rigData, motion) {
  const grid = document.getElementById('expressionGrid');
  const buttons = new Map();
  const entries = Object.entries(rigData.expressions);

  entries.forEach(([id, expr], idx) => {
    const keyNum = idx === 9 ? '0' : String(idx + 1);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'expr-btn' + (id === 'smile' ? ' active' : '');
    btn.dataset.expr = id;
    btn.innerHTML = `
      <span class="expr-left"><span>${expr.icon}</span><span>${expr.label}</span></span>
      <span class="expr-key">${keyNum}</span>
    `;
    btn.addEventListener('click', () => {
      motion.setExpression(id);
      buttons.forEach((b, k) => b.classList.toggle('active', k === id));
    });
    grid.appendChild(btn);
    buttons.set(id, btn);
  });

  // Keyboard shortcuts 1..9, 0
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    const idx = e.key === '0' ? 9 : parseInt(e.key, 10) - 1;
    if (idx >= 0 && idx < entries.length) {
      const [id] = entries[idx];
      motion.setExpression(id);
      buttons.forEach((b, k) => b.classList.toggle('active', k === id));
    }
  });

  return buttons;
}

function buildParamSliders(rigData, rig, motion) {
  const list = document.getElementById('paramList');
  const chkManual = document.getElementById('chkManualMode');
  const controls = new Map();

  for (const spec of rigData.parameters) {
    const row = document.createElement('div');
    row.className = 'slider-row';

    const meta = document.createElement('div');
    meta.className = 'slider-meta';

    const lbl = document.createElement('label');
    lbl.htmlFor = `param-${spec.id}`;
    lbl.textContent = spec.label;

    const valSpan = document.createElement('span');
    valSpan.className = 'mono-val';
    valSpan.textContent = formatParamValue(spec.default, spec.step);

    meta.append(lbl, valSpan);

    const input = document.createElement('input');
    input.type = 'range';
    input.id = `param-${spec.id}`;
    input.min = spec.min;
    input.max = spec.max;
    input.step = spec.step;
    input.value = spec.default;

    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      // Auto-enable manual override when user directly edits a parameter slider
      if (!motion.manualOverride) {
        motion.manualOverride = true;
        chkManual.checked = true;
      }
      rig.params[spec.id] = v;
      valSpan.textContent = formatParamValue(v, spec.step);
    });

    row.append(meta, input);
    list.appendChild(row);
    controls.set(spec.id, { id: spec.id, input, label: valSpan, step: spec.step });
  }

  return controls;
}

function buildLayerInspector(rigData, rig, renderer) {
  const listEl = document.getElementById('layerList');
  const countEl = document.getElementById('layerCount');
  const filterBtns = document.querySelectorAll('.filter-chip');
  const btnShowAll = document.getElementById('btnShowAllLayers');

  // Show top-most Z layers first (Photoshop / Live2D standard order)
  const layersDesc = [...rigData.layers].sort((a, b) => b.z - a.z);
  countEl.textContent = String(layersDesc.length);

  const groupMatches = (layerGroup, filter) => {
    if (filter === 'all') return true;
    if (filter === 'head') return ['head', 'face', 'brows', 'mouth', 'fx'].includes(layerGroup);
    if (filter === 'clothing') return ['clothing', 'body', 'accessories'].includes(layerGroup);
    return layerGroup === filter;
  };

  let activeFilter = 'all';

  function renderList() {
    listEl.innerHTML = '';
    const visibleItems = layersDesc.filter((l) => groupMatches(l.group, activeFilter));

    for (const layer of visibleItems) {
      const isVis = rig.layerVisibility.get(layer.id) !== false;
      const isSel = rig.selectedLayerId === layer.id;

      const item = document.createElement('div');
      item.className = `layer-item${isSel ? ' selected' : ''}${isVis ? '' : ' dimmed'}`;

      item.innerHTML = `
        <div class="layer-thumb"><canvas width="76" height="76" aria-label="${layer.label}"></canvas></div>
        <div class="layer-info">
          <div class="layer-name">${layer.label}</div>
          <div class="layer-sub">
            <span>Z:${layer.z}</span>
            <span>·</span>
            <span>${layer.bone}</span>
            <span>·</span>
            <span>${(layer.grid || [3, 3]).join('×')}</span>
          </div>
        </div>
        <div class="layer-actions">
          <button type="button" class="icon-mini-btn btn-eye ${isVis ? '' : 'off'}" title="${isVis ? '隱藏此圖層' : '顯示此圖層'}">${isVis ? '👁' : '🚫'}</button>
          <a class="icon-mini-btn" href="${layer.src}" download="${layer.id}.png" title="下載透明 PNG">↓</a>
        </div>
      `;

      // Draw crisp thumbnail from already-preloaded image cache (zero extra HTTP requests!)
      const thumbCanvas = item.querySelector('canvas');
      const img = renderer.images.get(layer.src);
      if (thumbCanvas && img) {
        const tctx = thumbCanvas.getContext('2d');
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        const scale = Math.min(64 / Math.max(1, iw), 64 / Math.max(1, ih));
        const dw = iw * scale;
        const dh = ih * scale;
        tctx.drawImage(img, (76 - dw) / 2, (76 - dh) / 2, dw, dh);
      }

      item.addEventListener('mouseenter', () => {
        rig.selectedLayerId = layer.id;
      });
      item.addEventListener('mouseleave', () => {
        if (rig.selectedLayerId === layer.id) rig.selectedLayerId = null;
      });

      const eyeBtn = item.querySelector('.btn-eye');
      eyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = !(rig.layerVisibility.get(layer.id) !== false);
        rig.layerVisibility.set(layer.id, next);
        renderList();
      });

      listEl.appendChild(item);
    }
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.group;
      filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
      renderList();
    });
  });

  btnShowAll.addEventListener('click', () => {
    for (const layer of rigData.layers) {
      rig.layerVisibility.set(layer.id, true);
    }
    renderList();
  });

  renderList();
}

function bindStageControls({
  stageArea,
  canvasFrame,
  rig,
  physics,
  motion,
  lipSync,
  debugOverlay,
  live2dCanvas,
  exprButtons,
  paramControls,
}) {
  // Pointer tracking across entire document
  function handlePointer(clientX, clientY) {
    const rect = canvasFrame.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.36; // eye level anchor
    const nx = (clientX - cx) / Math.max(240, rect.width * 0.65);
    const ny = (clientY - cy) / Math.max(240, rect.height * 0.55);
    motion.setPointer(nx, ny);
  }

  window.addEventListener('pointermove', (e) => handlePointer(e.clientX, e.clientY));
  window.addEventListener('pointerleave', () => motion.setPointer(0, 0));

  // Click on character -> blink & gentle nod/wave surprise
  canvasFrame.addEventListener('click', () => {
    motion.triggerBlinkNow();
  });

  // Toolbar toggles synced with Rig panel checkboxes
  const btnSkeleton = document.getElementById('btnToggleSkeleton');
  const chkSkeleton = document.getElementById('chkSkeletonOverlay');
  const btnMesh = document.getElementById('btnToggleMesh');
  const chkMesh = document.getElementById('chkMeshOverlay');
  const btnExplode = document.getElementById('btnToggleExplode');
  const rngExplode = document.getElementById('rngExplode');
  const valExplode = document.getElementById('valExplode');

  function setSkeleton(val) {
    debugOverlay.showSkeleton = val;
    btnSkeleton.setAttribute('aria-pressed', String(val));
    chkSkeleton.checked = val;
  }

  function setMesh(val) {
    debugOverlay.showMesh = val;
    btnMesh.setAttribute('aria-pressed', String(val));
    chkMesh.checked = val;
  }

  function setExplode(val) {
    rig.explodeAmount = val;
    rngExplode.value = String(val);
    valExplode.textContent = `${Math.round(val * 100)}%`;
    btnExplode.setAttribute('aria-pressed', String(val > 0.05));
  }

  btnSkeleton.addEventListener('click', () => setSkeleton(!debugOverlay.showSkeleton));
  chkSkeleton.addEventListener('change', () => setSkeleton(chkSkeleton.checked));

  btnMesh.addEventListener('click', () => setMesh(!debugOverlay.showMesh));
  chkMesh.addEventListener('change', () => setMesh(chkMesh.checked));

  btnExplode.addEventListener('click', () => setExplode(rig.explodeAmount > 0.1 ? 0 : 0.72));
  rngExplode.addEventListener('input', () => setExplode(parseFloat(rngExplode.value)));

  // Backdrop switcher (Warm Studio / Dark / OBS Chroma Green)
  const bgBtns = document.querySelectorAll('.bg-dot');
  bgBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.bg;
      stageArea.dataset.backdrop = mode;
      bgBtns.forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  // Snapshot transparent PNG download
  document.getElementById('btnSnapshot').addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = `haruto-live2d-snapshot-${Date.now()}.png`;
    link.href = live2dCanvas.toDataURL('image/png');
    link.click();
  });

  // Motion gesture buttons
  document.querySelectorAll('[data-motion]').forEach((btn) => {
    btn.addEventListener('click', () => {
      motion.manualOverride = false;
      document.getElementById('chkManualMode').checked = false;
      motion.triggerMotion(btn.dataset.motion);
      exprButtons.forEach((b, k) => b.classList.toggle('active', k === motion.currentExprId));
    });
  });

  // FX symbol buttons
  const fxBtns = document.querySelectorAll('.fx-btn');
  fxBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const fx = btn.dataset.fx;
      motion.setManualFx(fx);
      fxBtns.forEach((b) => b.classList.toggle('active', motion.manualFxOverride === b.dataset.fx));
    });
  });

  document.getElementById('btnClearFx').addEventListener('click', () => {
    motion.manualFxOverride = '';
    rig.fxVariant = null;
    fxBtns.forEach((b) => b.classList.remove('active'));
  });

  // Tracking & Auto toggles
  document.getElementById('chkMouseTrack').addEventListener('change', (e) => {
    motion.mouseTrack = e.target.checked;
  });
  document.getElementById('chkAutoBlink').addEventListener('change', (e) => {
    motion.autoBlink = e.target.checked;
  });
  document.getElementById('chkAutoBreath').addEventListener('change', (e) => {
    motion.autoBreath = e.target.checked;
  });
  document.getElementById('chkManualMode').addEventListener('change', (e) => {
    motion.manualOverride = e.target.checked;
  });

  // Physics strength
  const rngPhys = document.getElementById('rngPhysicsStrength');
  const valPhys = document.getElementById('valPhysicsStrength');
  rngPhys.addEventListener('input', () => {
    physics.strength = parseFloat(rngPhys.value);
    valPhys.textContent = `${Math.round(physics.strength * 100)}%`;
  });

  // Reset parameters
  document.getElementById('btnResetParams').addEventListener('click', () => {
    motion.manualOverride = false;
    document.getElementById('chkManualMode').checked = false;
    motion.setExpression('smile');
    motion.manualFxOverride = null;
    rig.fxVariant = null;
    setExplode(0);
    physics.reset();
    for (const spec of rig.rig.parameters) {
      rig.params[spec.id] = spec.default;
      const ctrl = paramControls.get(spec.id);
      if (ctrl) {
        ctrl.input.value = spec.default;
        ctrl.label.textContent = formatParamValue(spec.default, spec.step);
      }
    }
    exprButtons.forEach((b, k) => b.classList.toggle('active', k === 'smile'));
    fxBtns.forEach((b) => b.classList.remove('active'));
  });

  // Lip Sync controls
  const btnDemo = document.getElementById('btnDemoLipSync');
  const btnMic = document.getElementById('btnMicLipSync');
  const lipStatus = document.getElementById('lipSyncStatus');

  function syncLipButtons() {
    btnDemo.classList.toggle('active', lipSync.mode === 'demo');
    btnDemo.textContent = lipSync.mode === 'demo' ? '■ 停止展示' : '▶ 語音對嘴展示';
    btnMic.classList.toggle('active', lipSync.mode === 'mic');
    btnMic.textContent = lipSync.mode === 'mic' ? '■ 關閉麥克風' : '🎙 麥克風對嘴';
  }

  btnDemo.addEventListener('click', () => {
    const state = lipSync.toggleDemo();
    syncLipButtons();
    lipStatus.textContent = state.active
      ? '語音對嘴展示執行中：依序切換 A / E / O / U 口型並結合自然語氣節奏。'
      : '已停止對嘴展示。';
  });

  btnMic.addEventListener('click', async () => {
    try {
      const state = await lipSync.toggleMic();
      syncLipButtons();
      lipStatus.textContent = state.active
        ? '麥克風即時對嘴已啟動！對著麥克風說話即可驅動口型同步。'
        : '已關閉麥克風對嘴。';
    } catch (err) {
      syncLipButtons();
      lipStatus.textContent = err.message || '無法取得麥克風權限，可改用「語音對嘴展示」。';
    }
  });
}

init().catch((err) => {
  console.error(err);
  const el = document.getElementById('loadingText');
  if (el) el.textContent = `載入失敗：${err.message}`;
});
