/*!
 * TypeNow! 网易云音乐按钮可拖拽脚本
 * ------------------------------------------------------------------
 * 作用：
 *   1. 左下角网易云音乐按钮（.music-fab）可用鼠标拖动，也支持手指触摸拖动；
 *   2. 拖动后的位置自动保存在本地，刷新页面后保持；
 *   3. 点开音乐面板后，操作区会出现「重置位置」按钮，点击即可把按钮
 *      恢复到左下角原始位置。
 *
 * 说明：
 *   - 面板（.music-panel）和播放器 iframe（.music-frame）会跟随按钮的水平位置，
 *     垂直方向排在按钮上方；上方空间不足时自动放到按钮下方。
 *   - 位置只保存在当前浏览器 localStorage，不改动站点原有代码。
 *
 * 挂载方式（三选一）：
 *   A. 站点 HTML 末尾：<script src="/music-fab-draggable.inject.js" defer></script>
 *   B. 浏览器控制台粘贴整段执行（刷新后需重新执行）。
 *   C. 油猴：@match https://typenow-mh5jvlk97dl.qoder.zone/*
 */
(function () {
  'use strict';
  
window.addEventListener("load", (event) => {
//console.log("网易云脚本已加载");
});

  const STORE_KEY = 'typenow:music-fab-pos';
  const FAB_SEL = '.music-fab';
  const PANEL_SEL = '.music-panel';
  const FRAME_SEL = '.music-frame';

  const DRAG_THRESHOLD = 5; // 移动超过该像素才算拖拽，否则视为普通点击

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const pos = raw ? JSON.parse(raw) : null;
      return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? pos : null;
    } catch (_) {
      return null;
    }
  }

  function saveSaved(pos) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(pos)); } catch (_) {}
  }

  function clearSaved() {
    try { localStorage.removeItem(STORE_KEY); } catch (_) {}
  }

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  // 清除某元素由脚本写入的定位内联样式，交回站点 CSS 默认。
  function clearInlinePosition(el) {
    if (!el) return;
    ['left', 'top', 'bottom', 'right', 'position'].forEach((k) => el.style.removeProperty(k));
  }

  // 面板 / 播放器跟随按钮位置。
  function follow(fabX, fabY, fabW, fabH) {
    const panel = document.querySelector(PANEL_SEL);
    const frame = document.querySelector(FRAME_SEL);
    [panel, frame].forEach((el) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      let top = fabY - r.height - 8;
      if (top < 0) top = fabY + fabH + 8; // 上方放不下，放下方
      el.style.left = clamp(fabX, 0, window.innerWidth - r.width) + 'px';
      el.style.top = top + 'px';
      el.style.bottom = 'auto';
    });
  }

  // 把按钮放到已保存的位置（并做视口边界约束）。
  function applySavedPosition(fab) {
    const saved = loadSaved();
    if (!saved) return;
    const r = fab.getBoundingClientRect();
    const x = clamp(saved.x, 0, window.innerWidth - r.width);
    const y = clamp(saved.y, 0, window.innerHeight - r.height);
    fab.style.position = 'fixed';
    fab.style.left = x + 'px';
    fab.style.top = y + 'px';
    fab.style.bottom = 'auto';
    follow(x, y, r.width, r.height);
  }

  // 恢复左下角原始位置：清除本地保存与全部内联定位。
  function resetPosition() {
    clearSaved();
    const fab = document.querySelector(FAB_SEL);
    clearInlinePosition(fab);
    const panel = document.querySelector(PANEL_SEL);
    const frame = document.querySelector(FRAME_SEL);
    clearInlinePosition(panel);
    clearInlinePosition(frame);
  }

  // 给按钮绑定指针拖拽（鼠标 + 触摸统一走 Pointer Events）。
  function attachDrag(fab) {
    if (fab.dataset.musicDragBound) return;
    fab.dataset.musicDragBound = '1';

    // 触摸场景禁止浏览器默认手势滚动/选中文本，保证拖得动。
    fab.style.touchAction = 'none';
    fab.style.cursor = 'grab';

    let active = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    fab.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      active = true;
      moved = false;
      const rect = fab.getBoundingClientRect();
      startX = event.clientX;
      startY = event.clientY;
      origX = rect.left;
      origY = rect.top;
      fab.style.position = 'fixed';
      fab.style.bottom = 'auto';
      fab.style.cursor = 'grabbing';
      if (fab.setPointerCapture) fab.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    fab.addEventListener('pointermove', (event) => {
      if (!active) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) > DRAG_THRESHOLD) moved = true;
      if (!moved) return;
      const rect = fab.getBoundingClientRect();
      const x = clamp(origX + dx, 0, window.innerWidth - rect.width);
      const y = clamp(origY + dy, 0, window.innerHeight - rect.height);
      fab.style.left = x + 'px';
      fab.style.top = y + 'px';
      follow(x, y, rect.width, rect.height);
    });

    const endDrag = (event) => {
      if (!active) return;
      active = false;
      fab.style.cursor = 'grab';
      if (fab.releasePointerCapture && event.pointerId != null) {
        try { fab.releasePointerCapture(event.pointerId); } catch (_) {}
      }
      if (moved) {
        const rect = fab.getBoundingClientRect();
        saveSaved({ x: Math.round(rect.left), y: Math.round(rect.top) });
      }
    };
    fab.addEventListener('pointerup', endDrag);
    fab.addEventListener('pointercancel', endDrag);

    // 拖拽结束后拦截本次 click，避免拖动被误判成“点开面板”。
    fab.addEventListener('click', (event) => {
      if (moved) {
        event.preventDefault();
        event.stopPropagation();
        moved = false;
      }
    }, true);
  }

  // 在音乐面板操作区注入「重置位置」按钮。
  function injectResetButton() {
    const panel = document.querySelector(PANEL_SEL);
    if (!panel) return;
    const actions = panel.querySelector('.music-actions');
    if (!actions || actions.querySelector('.music-reset-pos')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small ghost music-reset-pos';
    btn.textContent = '重置位置';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      resetPosition();
    });
    actions.appendChild(btn);
  }

  function init() {
    const fab = document.querySelector(FAB_SEL);
    if (fab) {
      attachDrag(fab);
      applySavedPosition(fab);
    }
    injectResetButton();
  }

  // 编辑器/面板按需渲染，用 MutationObserver 持续补绑。
  const observer = new MutationObserver(init);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  init();

  // 窗口尺寸变化时，把越界的已保存位置拉回视口内。
  window.addEventListener('resize', () => {
    const fab = document.querySelector(FAB_SEL);
    if (fab && loadSaved()) applySavedPosition(fab);
  });
})();
