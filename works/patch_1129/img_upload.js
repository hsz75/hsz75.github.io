/*!
 * TypeNow! 图片上传增强 v5
 * ------------------------------------------------------------------
 * v5 变更：
 *   1. 彻底移除「我的图片」列表：设置页不再列出、预览、插入、删除任何历史图片，
 *      也不再提供导出/导入清单。浏览器里只保留一份不含删除凭证的去重缓存。
 *   2. 设置页改为一段隐私提示：需要删除已上传的图片，请走「反馈与建议 → 照片删除」
 *      由管理员处理，并提供一键打开反馈弹窗的入口。
 *   3. 隐私政策同步改写：不再声称“在设置里管理图片”。
 *   4. 其余保持不变：密钥混淆、压缩、四视图插入、SHA-256 去重、未登录内联图、
 *      报错与确认全部走站内风格弹窗（不使用 window.alert / confirm）。
 *
 * 配套脚本：photo-delete.inject.js（反馈页新增「照片删除」选项卡）
 *
 * 挂载方式：
 *   A. 站点 HTML 末尾：<script src="/image-cloud.inject.js" defer></script>
 *   B. 控制台粘贴执行（刷新后需重跑）
 *   C. 油猴 @match https://typenow-mh5jvlk97dl.qoder.zone/*
 */
(function () {
  'use strict';

  if (window.__tnImageCloud) return; // 防止重复注入产生多套监听

  // ======================== 配置区 ========================
  const CONFIG = {
    uploadUrl: 'https://s.ee/api/v1/file/upload',
    maxWidth: 1600,
    jpegQuality: 0.85,
    guestMaxWidth: 1100,
    guestQuality: 0.78,
    guestInlineMaxLength: 1600000,
    hashTagLength: 12,
    // 去重缓存（只存 hash → 直链，不存删除凭证，不对外展示）
    cacheKey: 'typenow:imglib:v1',
    cssId: 'tn-img-style'
  };
  // ========================================================


  const _SEG = ['Pj1vbmsEAmtxOGZn', 'WUxra25ncgQAbmVw', 'aDwBWDltajttAlk/'];
  const _MASK = 91;
  let _cachedKey = '';
  function seeKey() {
    if (_cachedKey) return _cachedKey;
    const raw = atob(_SEG.join(''));
    let out = '';
    for (let i = 0; i < raw.length; i += 1) {
      out += String.fromCharCode(raw.charCodeAt(i) ^ (_MASK + (i % 7)));
    }
    _cachedKey = out;
    return _cachedKey;
  }
  const authHeader = () => ({ Authorization: 'Bearer ' + seeKey() });

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------------------------------------------------------------- 账户
  function readAccount() {
    try {
      const raw = localStorage.getItem('typenow:cloud-account');
      if (!raw) return null;
      const acc = JSON.parse(raw);
      return acc && acc.id ? acc : null;
    } catch (_) { return null; }
  }
  function readToken() {
    try { return localStorage.getItem('typenow:token') || ''; } catch (_) { return ''; }
  }
  function isLoggedIn() { return !!(readToken() && readAccount()); }

  // ---------------------------------------------------------------- 轻提示
  function toast(message, ms) {
    let box = document.getElementById('tn-img-toast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'tn-img-toast';
      document.body.appendChild(box);
    }
    box.textContent = message;
    box.classList.add('is-show');
    clearTimeout(box._timer);
    box._timer = setTimeout(() => box.classList.remove('is-show'), ms || 3200);
  }

  // ---------------------------------------------------------------- 弹窗
  function dialog(options) {
    const opts = options || {};
    return new Promise((resolve) => {
      const mask = document.createElement('div');
      mask.className = 'tn-dlg-mask';
      mask.innerHTML =
        '<div class="tn-dlg" role="dialog" aria-modal="true">' +
        '<h3 class="tn-dlg-title">' + escapeHtml(opts.title || '提示') + '</h3>' +
        '<p class="tn-dlg-body">' + escapeHtml(opts.message || '').replace(/\n/g, '<br>') + '</p>' +
        '<div class="tn-dlg-actions">' +
        '<button type="button" class="tn-dlg-btn primary" data-act="ok">' + escapeHtml(opts.okText || '知道了') + '</button>' +
        '</div></div>';

      const close = (value) => {
        document.removeEventListener('keydown', onKey, true);
        mask.remove();
        resolve(value);
      };
      const onKey = (event) => {
        if (event.key === 'Escape' || event.key === 'Enter') {
          event.stopPropagation();
          close(true);
        }
      };

      mask.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-act]');
        if (event.target === mask) { close(true); return; }
        if (!btn) return;
        close(true);
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(mask);
      const okBtn = $('[data-act="ok"]', mask);
      if (okBtn) okBtn.focus();
    });
  }
  const notify = (title, message) => dialog({ title, message, okText: '知道了' });

  // ---------------------------------------------------------------- 工具
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }


  async function sha256Hex(buffer) {
    if (window.crypto && crypto.subtle && crypto.subtle.digest) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    const bytes = new Uint8Array(buffer);
    let hash = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i += 1) {
      hash ^= bytes[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return 'f' + hash.toString(16).padStart(8, '0') + bytes.length.toString(16);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('读取失败'));
      reader.readAsDataURL(blob);
    });
  }

  // ---------------------------------------------------------------- 压缩
  async function compressImage(file, options) {
    const opts = options || {};
    const maxWidth = opts.maxWidth || CONFIG.maxWidth;
    const quality = opts.quality || CONFIG.jpegQuality;

    const bitmap = await createImageBitmap(file);
    let w = bitmap.width;
    let h = bitmap.height;
    const scale = Math.min(1, maxWidth / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    if (bitmap.close) bitmap.close();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
    return new File([blob], baseName + '.jpg', { type: 'image/jpeg' });
  }

  // ---------------------------------------------------------------- 图床
  async function uploadToSee(file, hash) {
    const base = (file.name || 'image')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      .slice(0, 40) || 'image';
    const filename = 'tn-' + String(hash).slice(0, CONFIG.hashTagLength) + '-' + base + '.jpg';

    const form = new FormData();
    form.append('file', file, filename);

    const resp = await fetch(CONFIG.uploadUrl, {
      method: 'POST',
      headers: authHeader(),
      body: form
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || data.code !== 200 || !data.data || !data.data.url) {
      throw new Error((data && data.message) || ('HTTP ' + resp.status));
    }
    return data.data;
  }

  // ---------------------------------------------------------------- 去重缓存
  // 仅用于“同一张图不重复上传”，不展示、不导出、不提供删除入口。
  function loadCache() {
    try {
      const raw = localStorage.getItem(CONFIG.cacheKey);
      const data = raw ? JSON.parse(raw) : null;
      if (data && data.items && typeof data.items === 'object') return data;
    } catch (_) { /* 损坏数据直接忽略 */ }
    return { version: 3, items: {} };
  }

  function rememberHash(hash, url) {
    if (!hash || !url) return;
    try {
      const cache = loadCache();
      cache.items[hash] = { url: url, at: Date.now() };
      localStorage.setItem(CONFIG.cacheKey, JSON.stringify(cache));
    } catch (_) { /* 缓存失败不影响上传 */ }
  }

  // 旧版本（v3/v4）的记录里带文件名、删除链接等字段，这里一次性裁剪成
  // 只含 { url, at } 的去重数据，避免本地留存多余的元信息。
  function pruneCacheFields() {
    try {
      const raw = localStorage.getItem(CONFIG.cacheKey);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || !data.items) return;
      let changed = false;
      const trimmed = {};
      Object.keys(data.items).forEach((key) => {
        const item = data.items[key];
        if (!item || !item.url) { changed = true; return; }
        if (Object.keys(item).length !== 2 || !('url' in item) || !('at' in item)) changed = true;
        trimmed[key] = { url: item.url, at: item.at || 0 };
      });
      if (changed) localStorage.setItem(CONFIG.cacheKey, JSON.stringify({ version: 3, items: trimmed }));
    } catch (_) { /* 忽略 */ }
  }

  // ---------------------------------------------------------------- 编辑器写入
  const findSourceTextarea = () => $('textarea.markdown-source');
  const findRichBody = () => $('div.editor-body');
  const findPreview = () => $('div.markdown-preview');

  // React 受控组件必须走原生 value setter，onChange 才会触发保存。
  function setNativeValue(element, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function insertMarkdownToTextarea(ta, alt, url) {
    const safeAlt = String(alt || 'image').replace(/[\[\]]/g, '');
    const md = '![' + safeAlt + '](' + url + ')';
    ta.focus();
    const start = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
    const end = ta.selectionEnd != null ? ta.selectionEnd : ta.value.length;
    const next = ta.value.slice(0, start) + md + ta.value.slice(end);
    setNativeValue(ta, next);
    ta.selectionStart = ta.selectionEnd = start + md.length;
  }

  function buildImageHTML(alt, url) {
    const safeAlt = String(alt || 'image').replace(/[<>&"]/g, '');
    const safeUrl = String(url).replace(/[<>&"]/g, '');
    return '<figure class="editor-image">' +
      '<img src="' + safeUrl + '" alt="' + safeAlt + '" />' +
      '<figcaption>' + safeAlt + '</figcaption>' +
      '</figure><p><br></p>';
  }

  function insertHTMLToEditable(el, html) {
    el.focus();
    document.execCommand('insertHTML', false, html);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function insertIntoEditor(alt, url) {
    const ta = findSourceTextarea();
    if (ta) { insertMarkdownToTextarea(ta, alt, url); return 'source'; }
    const body = findRichBody();
    if (body) { insertHTMLToEditable(body, buildImageHTML(alt, url)); return 'rich'; }
    const preview = findPreview();
    if (preview) { insertHTMLToEditable(preview, buildImageHTML(alt, url)); return 'preview'; }
    throw new Error('没有打开可编辑的文档');
  }

  // ---------------------------------------------------------------- 选文件
  function pickImageFiles() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.onchange = () => {
        const files = Array.from(input.files || []);
        input.remove();
        resolve(files);
      };
      input.click();
    });
  }

  // ---------------------------------------------------------------- 主流程
  async function handleGuestImage(file) {
    const compressed = await compressImage(file, {
      maxWidth: CONFIG.guestMaxWidth,
      quality: CONFIG.guestQuality
    });
    const dataUrl = await blobToDataUrl(compressed);
    if (dataUrl.length > CONFIG.guestInlineMaxLength) {
      await notify('图片过大', '当前未登录，图片只能直接写进文档，体积上限约 1.2MB。\n请压缩后重试，或先登录再上传到图床。');
      return;
    }
    const alt = (file.name || 'image').replace(/\.[^.]+$/, '');
    insertIntoEditor(alt, dataUrl);
    await notify('已插入本地图片', '你还没有登录，图片只内联保存在这篇文档里，没有上传到任何服务器。\n\n登录后再插入图片，才会生成可跨设备使用的图床链接。');
  }

  async function handleLoggedImage(file) {
    const compressed = await compressImage(file, {
      maxWidth: CONFIG.maxWidth,
      quality: CONFIG.jpegQuality
    });
    const buffer = await compressed.arrayBuffer();
    const hash = await sha256Hex(buffer);
    const alt = (file.name || 'image').replace(/\.[^.]+$/, '');

    const hit = loadCache().items[hash];
    if (hit && hit.url) {
      insertIntoEditor(alt, hit.url);
      toast('这张图片上传过，已复用原有链接');
      return;
    }

    toast('正在上传：' + file.name);
    const data = await uploadToSee(compressed, hash);
    rememberHash(hash, data.url);
    insertIntoEditor(alt, data.url);
    toast('已上传并插入。需要删除时，请到「反馈与建议 → 照片删除」联系管理员', 5200);
  }

  // 统一处理一批文件：按钮选中的、拖进来的都走这里
  async function handleFiles(files) {
    if (!files || !files.length) return;
    const images = Array.from(files).filter((file) => /^image\//.test(file.type || ''));
    if (!images.length) return;

    const logged = isLoggedIn();
    for (const file of images) {
      try {
        if (logged) await handleLoggedImage(file);
        else await handleGuestImage(file);
      } catch (err) {
        await notify('图片处理失败', '文件：' + file.name + '\n原因：' + (err && err.message ? err.message : err));
      }
    }
  }

  async function handleImageClick() {
    let files;
    try {
      files = await pickImageFiles();
    } catch (err) {
      await notify('选择文件失败', String(err && err.message ? err.message : err));
      return;
    }
    handleFiles(files);
  }

  // ---------------------------------------------------------------- 拖拽插入
  // 把图片直接拖进编辑器，同样走压缩 + 上传 + 写入；落点即插入位置。
  let dropHint = null;
  let dropHintTarget = null;

  function positionDropHint(target) {
    if (!dropHint || !target) return;
    const r = target.getBoundingClientRect();
    dropHint.style.left = Math.max(6, r.left + 6) + 'px';
    dropHint.style.top = Math.max(6, r.top + 6) + 'px';
    dropHint.style.width = Math.max(120, r.width - 12) + 'px';
    dropHint.style.height = Math.max(80, r.height - 12) + 'px';
  }

  function showDropHint(target) {
    if (dropHint && dropHintTarget === target) { positionDropHint(target); return; }
    hideDropHint();
    dropHintTarget = target;
    dropHint = document.createElement('div');
    dropHint.className = 'tn-drop-hint';
    dropHint.textContent = '松开即可上传并插入图片';
    document.body.appendChild(dropHint);
    positionDropHint(target);
  }

  function hideDropHint() {
    if (dropHint) { dropHint.remove(); dropHint = null; }
    dropHintTarget = null;
  }

  function editorDropTarget(el) {
    if (!el || !el.closest) return null;
    // 弹窗里的拖放（例如反馈里上传截图）不接管
    if (el.closest('.tn-dialog, .settings-modal, .doc-modal, .feedback-form, .tn-dlg-mask')) return null;
    return el.closest('.editor-body, .markdown-preview, textarea.markdown-source');
  }

  // 只接管「拖进来的是图片」的情况；拖 PDF、Word 等仍交给站点自己处理
  function hasDraggedImages(dt) {
    if (!dt) return false;
    const items = dt.items ? Array.from(dt.items) : [];
    if (items.length) {
      return items.some((item) => item.kind === 'file' && /^image\//.test(item.type || ''));
    }
    return Array.from(dt.files || []).some((file) => /^image\//.test(file.type || ''));
  }

  // 把光标定位到鼠标落点（富文本 / 预览区）
  function placeCaretAtPoint(x, y) {
    if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(x, y);
      if (!range) return false;
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    }
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (!pos || !pos.offsetNode) return false;
      const range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    }
    return false;
  }

  function bindEditorDrop() {
    if (document.documentElement.dataset.tnDropBound) return;
    document.documentElement.dataset.tnDropBound = '1';

    document.addEventListener('dragover', (event) => {
      if (!hasDraggedImages(event.dataTransfer)) return;
      const target = editorDropTarget(event.target);
      if (!target) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'copy'; } catch (_) {}
      showDropHint(target);
    }, true);

    document.addEventListener('dragleave', (event) => {
      if (!event.relatedTarget) hideDropHint();
    }, true);

    document.addEventListener('dragend', hideDropHint, true);

    document.addEventListener('drop', (event) => {
      const target = editorDropTarget(event.target);
      if (!target) { hideDropHint(); return; }
      const dt = event.dataTransfer;
      if (!dt || !dt.files || !dt.files.length) { hideDropHint(); return; }
      // 没有图片就不拦，避免抢走站点自己的文件拖入导入
      if (!hasDraggedImages(dt)) { hideDropHint(); return; }

      event.preventDefault();
      event.stopPropagation();
      hideDropHint();

      if (target.tagName === 'TEXTAREA') target.focus();
      else placeCaretAtPoint(event.clientX, event.clientY);

      handleFiles(dt.files);
    }, true);
  }

  // 拦截站点原生图片按钮（capture 阶段）。
  function bindImageButton() {
    const btn = $('button[data-tool-id="ImagePlus"]') || $('[data-tooltip="插入图片"]');
    if (!btn || btn.dataset.tnImgBound) return;
    btn.dataset.tnImgBound = '1';
    btn.addEventListener('click', (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      handleImageClick();
    }, true);
  }

  // ---------------------------------------------------------------- 样式
  function ensureStyle() {
    if (document.getElementById(CONFIG.cssId)) return;
    const style = document.createElement('style');
    style.id = CONFIG.cssId;
    style.textContent = [
      '#tn-img-toast{position:fixed;top:16px;left:50%;transform:translateX(-50%) translateY(-12px);z-index:99999;',
      'padding:10px 16px;border-radius:10px;background:rgba(20,20,20,.9);color:#fff;font-size:13px;line-height:1.55;',
      'max-width:78vw;box-shadow:0 6px 22px rgba(0,0,0,.28);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s}',
      '#tn-img-toast.is-show{opacity:1;transform:translateX(-50%) translateY(0)}',

      '.tn-dlg-mask{position:fixed;inset:0;z-index:100001;background:rgba(10,12,14,.55);display:flex;align-items:center;justify-content:center;padding:24px;',
      'backdrop-filter:blur(2px);animation:tnDlgIn .16s ease}',
      '.tn-dlg{width:min(420px,92vw);background:var(--surface,#fff);border-radius:14px;padding:20px 20px 16px;',
      'box-shadow:0 18px 50px rgba(0,0,0,.28);border:1px solid var(--line,#e5e7eb)}',
      '.tn-dlg-title{margin:0 0 8px;font-size:15px;font-weight:600;color:var(--text,#111)}',
      '.tn-dlg-body{margin:0 0 16px;font-size:13px;line-height:1.7;color:var(--text-soft,#4b5563);word-break:break-word}',
      '.tn-dlg-actions{display:flex;justify-content:flex-end;gap:8px}',
      '.tn-dlg-btn{border:1px solid var(--line,#e5e7eb);background:transparent;color:var(--text,#111);border-radius:8px;',
      'padding:7px 16px;font-size:13px;cursor:pointer}',
      '.tn-dlg-btn.primary{background:var(--accent,#1f5d46);border-color:var(--accent,#1f5d46);color:#fff}',
      '@keyframes tnDlgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',

      // 设置页的隐私提示
      '.tn-img-notice{display:block}',
      '.tn-img-notice p{margin:0 0 8px;font-size:12.5px;line-height:1.75;color:var(--text-soft,#6b7280)}',
      '.tn-img-notice p:last-of-type{margin-bottom:10px}',
      '.tn-img-notice strong{color:var(--text,#111);font-weight:600}',
      '.tn-img-notice button{font-size:12px}',

      // 「我的照片」面板：沿用 settings-stack 的排布，按钮样式与原生设置项一致
      '.tn-photo-panel{display:flex;flex-direction:column;gap:14px}',
      '.tn-photo-panel .tn-img-notice p:last-of-type{margin-bottom:12px}',
      '.settings-nav-item.tn-photo-nav{cursor:pointer}',

      // 拖拽落点提示
      '.tn-drop-hint{position:fixed;z-index:99998;pointer-events:none;border:2px dashed var(--accent,#1f5d46);',
      'border-radius:10px;background:rgba(31,93,70,.08);color:var(--accent,#1f5d46);font-size:13px;font-weight:600;',
      'display:flex;align-items:center;justify-content:center;text-align:center;padding:8px;box-sizing:border-box}'
    ].join('');
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- 打开反馈弹窗
  function openFeedbackModal() {
    const menuBtn = $('button[aria-label="打开菜单"]');
    if (!menuBtn) {
      notify('打不开菜单', '没有找到站点的菜单按钮，请手动点击右上角「打开菜单 → 反馈与建议」。');
      return;
    }
    menuBtn.click();
    setTimeout(() => {
      const item = $$('button').find((btn) => /反馈与建议/.test(btn.textContent || ''));
      if (item) item.click();
      else notify('打不开反馈', '请手动点击右上角「打开菜单 → 反馈与建议」。');
    }, 220);
  }

  // ---------------------------------------------------------------- 设置页「我的照片」
  // 只放一段隐私提示，不再列出任何图片。导航项沿用站点原生 class，
  // 选中时带 .active，跟其他设置项一样有亮起的底光效果。
  let photoActive = false;

  function buildPhotoPanel() {
    const wrap = document.createElement('div');
    wrap.className = 'settings-stack tn-photo-panel';
    wrap.innerHTML =
      '<section class="settings-group tn-img-notice">' +
      '<div class="group-head"><h3>我的照片</h3></div>' +
      '<p>为减少信息暴露，这里<strong>不提供图片列表</strong>：你上传过的图片不会集中展示，也无法一键找回。</p>' +
      '<p>需要删除某张已上传的照片时，请到「<strong>反馈与建议 → 照片删除</strong>」提交大致上传时间与文件名（可补充照片大小、所在便签），管理员会据此定位并删除。</p>' +
      '<p>未登录时插入的图片只保存在当前文档里，没有上传到任何服务器，也就没有云端记录。</p>' +
      '<button type="button" class="btn small secondary" data-act="open-feedback">打开反馈与建议</button>' +
      '</section>';
    wrap.style.display = 'none';
    wrap.addEventListener('click', (event) => {
      if (!event.target.closest('[data-act="open-feedback"]')) return;
      openFeedbackModal();
    });
    return wrap;
  }

  function applyPhotoState(on) {
    const modal = $('.settings-modal');
    if (!modal) return;
    photoActive = on;
    const nav = $('.settings-nav', modal);
    const content = $('.settings-content', modal);
    if (nav) {
      $$('.settings-nav-item', nav).forEach((item) => {
        if (item.classList.contains('tn-photo-nav')) item.classList.toggle('active', on);
        else if (on) item.classList.remove('active');
      });
    }
    if (!content) return;
    const stack = Array.from(content.querySelectorAll('.settings-stack'))
      .find((el) => !el.classList.contains('tn-photo-panel'));
    const panel = $('.tn-photo-panel', content);
    if (stack) stack.style.display = on ? 'none' : '';
    if (panel) panel.style.display = on ? '' : 'none';
  }

  function ensurePhotoNav() {
    const modal = $('.settings-modal');
    if (!modal) { photoActive = false; return; }
    const nav = $('.settings-nav', modal);
    const content = $('.settings-content', modal);
    if (!nav || !content) return;

    if (!$('.tn-photo-panel', content)) content.appendChild(buildPhotoPanel());

    if (!$('.tn-photo-nav', nav)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-nav-item tn-photo-nav';
      btn.innerHTML =
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><path d="m21 15-5-5L5 21"></path></svg>' +
        '<span>我的照片</span>';
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        applyPhotoState(true);
      });
      const anchor = $$('.settings-nav-item', nav).find((item) => /账户与安全/.test(item.textContent || ''));
      nav.insertBefore(btn, anchor || null);

      // 点其它设置项（含 React 自己的重渲染）时退出自定义面板
      nav.addEventListener('click', (event) => {
        const item = event.target.closest('.settings-nav-item');
        if (!item || item.classList.contains('tn-photo-nav')) return;
        if (photoActive) applyPhotoState(false);
      }, true);
    }

    if (photoActive) applyPhotoState(true);
  }

  // ---------------------------------------------------------------- 隐私政策注入
  function ensurePrivacySection() {
    const doc = $('.doc-modal');
    if (!doc) return;
    const dialogEl = doc.closest('.tn-dialog') || doc.closest('[role="dialog"]');
    if (!dialogEl) return;
    const titleEl = dialogEl.querySelector('.modal-head h2, .modal-head h1, h2, h1');
    const title = (titleEl && titleEl.textContent) || '';
    if (!/隐私政策/.test(title)) return;
    if ($('.tn-privacy-see', doc)) return;
    if (/图片托管/.test(doc.textContent || '')) return;

    const section = document.createElement('section');
    section.className = 'tn-privacy-see';
    section.innerHTML =
      '<h3>十二、图片托管（S.EE）</h3>' +
      '<p>当你在编辑器中主动插入图片时，图片会先在浏览器本地压缩（等比缩放并重新编码为 JPEG），这一步不会把原图发送给 TypeNow! 服务器。若你已登录并选择上传到图床，压缩后的图片会由浏览器直接上传到第三方图床服务 S.EE（s.ee），图片直链位于 files.seeusercontent.com 域名下。</p>' +
      '<p>S.EE 返回的是公开可访问的直链，任何拿到该链接的人都可以查看图片。请勿上传身份证件、成绩单、住址、联系方式等敏感图片；如需保护隐私，建议先打码或裁剪。</p>' +
      '<p>为便于识别重复图片，上传时文件名会带上按图片内容计算的 SHA-256 摘要前缀（形如 tn-摘要前 12 位-原文件名.jpg）。摘要由图片内容单向计算，无法反推出图片，仅用于判断是否重复上传。</p>' +
      '<p>TypeNow! 不提供图片列表，也不会集中展示你上传过的图片。浏览器本地只保存一份仅含摘要与直链的去重缓存，用于同一张图不重复上传；该缓存不会上传到 TypeNow! 云端，也不会对你展示，清除站点数据后即消失。</p>' +
      '<p>如需删除已上传的图片，请通过「反馈与建议 → 照片删除」提交大致上传时间与文件名（可补充照片大小、所在便签），由管理员在后台定位并删除。删除后链接随即失效，文档中引用该链接的位置会显示为裂图，且不可恢复。</p>' +
      '<p>未登录状态下插入图片不会发生任何上传：图片仅以内联数据形式写入当前文档，不产生外部请求，也不会出现在图床账单中。</p>' +
      '<p>S.EE 的数据处理规则由其独立提供和更新，与 TypeNow! 无关。使用前请阅读其隐私政策，以官方页面最新内容为准。</p>' +
      '<ul class="doc-links">' +
      '<li><a href="https://s.ee/privacy" target="_blank" rel="noopener noreferrer">S.EE 隐私政策</a></li>' +
      '<li><a href="https://s.ee/docs/zh-CN/developers/" target="_blank" rel="noopener noreferrer">S.EE 开发者文档</a></li>' +
      '<li><a href="https://s.ee/" target="_blank" rel="noopener noreferrer">访问 S.EE 官网</a></li>' +
      '</ul>';
    doc.appendChild(section);
  }

  // ---------------------------------------------------------------- 调度
  let scheduled = false;
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    // 用定时器而不是 rAF：窗口最小化 / 后台标签页里 rAF 会被暂停
    setTimeout(() => {
      scheduled = false;
      try {
        bindImageButton();
        bindEditorDrop();
        ensurePhotoNav();
        ensurePrivacySection();
      } catch (_) { /* 注入异常不影响站点本身 */ }
    }, 40);
  }

  function init() {
    ensureStyle();
    pruneCacheFields();
    scheduleRefresh();
    const observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }


  window.__tnImageCloud = { openFeedbackModal, handleImageClick };
})();
