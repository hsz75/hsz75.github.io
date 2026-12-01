/*!
 * TypeNow! 图片上传增强 v4
 * ------------------------------------------------------------------
 * v4 变更：
 *   1. API Key 不再以明文出现，改为 XOR + Base64 分片存放，运行时还原；
 *      且只存在于闭包里，不挂在 window 上。
 *   2. 每次上传都会保存「删除链接」，并在图片卡片里显示、可一键复制。
 *   3. 设置页不再拉取该 API 名下的全部图片，只在本地维护自己的记录；
 *      记录丢失时提示走「反馈与建议 → 照片删除」。
 *   4. 确认与报错统一用站内风格弹窗，不再使用 window.alert / confirm。
 *   5. 未登录仍只写本地内联图，登录后才上传图床。
 *
 * 配套脚本：typenow-feedback-photo-delete.inject.js（反馈页新增「照片删除」选项卡）
 *
 * 挂载方式：
 *   A. 站点 HTML 末尾：<script src="/typenow-image-cloud.inject.js" defer></script>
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
    libraryKey: 'typenow:imglib:v1',
    cssId: 'tn-img-style'
  };
  // ========================================================

  // ---------------------------------------------------------------- 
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
  function accountTag() {
    const acc = readAccount();
    return acc ? String(acc.id).replace(/-/g, '').slice(0, 8) : 'guest';
  }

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
  // 统一的站内弹窗：notify 只有一个「知道了」，confirm 带取消。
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
        (opts.confirm ? '<button type="button" class="tn-dlg-btn" data-act="cancel">' + escapeHtml(opts.cancelText || '取消') + '</button>' : '') +
        '<button type="button" class="tn-dlg-btn primary' + (opts.danger ? ' danger' : '') + '" data-act="ok">' + escapeHtml(opts.okText || '知道了') + '</button>' +
        '</div></div>';

      const close = (value) => {
        document.removeEventListener('keydown', onKey, true);
        mask.remove();
        resolve(value);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') { event.stopPropagation(); close(false); }
        if (event.key === 'Enter') { event.stopPropagation(); close(true); }
      };

      mask.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-act]');
        if (event.target === mask) { close(false); return; }
        if (!btn) return;
        close(btn.getAttribute('data-act') === 'ok');
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(mask);
      const okBtn = $('[data-act="ok"]', mask);
      if (okBtn) okBtn.focus();
    });
  }
  const notify = (title, message) => dialog({ title, message, okText: '知道了' });
  const confirmAsk = (title, message, opts) => dialog(Object.assign({
    title, message, confirm: true, okText: '确定', cancelText: '取消'
  }, opts || {}));

  // ---------------------------------------------------------------- 工具
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (v) => String(v).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // WebCrypto 的 SHA-256；非安全上下文退回 FNV-1a（前缀 f）。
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

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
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

  async function deleteFromSee(deleteUrl) {
    if (!deleteUrl) throw new Error('缺少删除链接');
    const resp = await fetch(deleteUrl, {
      headers: authHeader(),
      signal: AbortSignal.timeout(15000)
    });
    const data = await resp.json().catch(() => null);
    const ok = data && (data.code === 200 || data.code === 'success' || data.success === true);
    if (!resp.ok || !ok) throw new Error((data && data.message) || ('HTTP ' + resp.status));
    return true;
  }

  // ---------------------------------------------------------------- 图片库
  function loadLibrary() {
    try {
      const raw = localStorage.getItem(CONFIG.libraryKey);
      const data = raw ? JSON.parse(raw) : null;
      if (data && data.items && typeof data.items === 'object') return data;
    } catch (_) { /* 损坏数据直接忽略 */ }
    return { version: 2, items: {} };
  }

  function saveLibrary(lib) {
    try {
      localStorage.setItem(CONFIG.libraryKey, JSON.stringify(lib));
      return true;
    } catch (err) {
      notify('保存失败', '浏览器本地存储写入失败：' + (err && err.message ? err.message : err) + '\n可能是空间已满，建议先导出清单再清理旧记录。');
      return false;
    }
  }

  function listItems() {
    const items = loadLibrary().items;
    return Object.keys(items)
      .map((key) => items[key])
      .filter(Boolean)
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  function upsertItem(item) {
    if (!item || !item.hash || !item.url) return;
    const lib = loadLibrary();
    lib.items[item.hash] = Object.assign({}, lib.items[item.hash] || {}, item);
    saveLibrary(lib);
  }

  function dropItem(hash) {
    const lib = loadLibrary();
    delete lib.items[hash];
    saveLibrary(lib);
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
    await notify('已插入本地图片', '你还没有登录，图片只内联保存在这篇文档里，没有上传到任何服务器。\n\n登录后再插入图片，才会生成可跨设备使用的图床链接和删除链接。');
  }

  async function handleLoggedImage(file) {
    const compressed = await compressImage(file, {
      maxWidth: CONFIG.maxWidth,
      quality: CONFIG.jpegQuality
    });
    const buffer = await compressed.arrayBuffer();
    const hash = await sha256Hex(buffer);
    const alt = (file.name || 'image').replace(/\.[^.]+$/, '');

    const lib = loadLibrary();
    const hit = lib.items[hash];
    if (hit && hit.url) {
      insertIntoEditor(alt, hit.url);
      toast('这张图片上传过，已复用原有链接');
      return;
    }

    toast('正在上传：' + file.name);
    const data = await uploadToSee(compressed, hash);
    upsertItem({
      hash: hash,
      url: data.url,
      name: data.filename || compressed.name,
      size: data.size || compressed.size,
      width: data.width || 0,
      height: data.height || 0,
      fileId: data.file_id || '',
      deleteUrl: data.delete || '',
      thumb: data.url,
      at: Date.now(),
      account: accountTag(),
      source: 'upload'
    });
    insertIntoEditor(alt, data.url);
    toast('已上传并插入，删除链接已存入「设置 → 我的图片」');
  }

  async function handleImageClick() {
    let files;
    try {
      files = await pickImageFiles();
    } catch (err) {
      await notify('选择文件失败', String(err && err.message ? err.message : err));
      return;
    }
    if (!files.length) return;

    const logged = isLoggedIn();
    for (const file of files) {
      try {
        if (logged) await handleLoggedImage(file);
        else await handleGuestImage(file);
      } catch (err) {
        await notify('图片处理失败', '文件：' + file.name + '\n原因：' + (err && err.message ? err.message : err));
      }
    }
    renderLibrary();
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
      // 轻提示
      '#tn-img-toast{position:fixed;top:16px;left:50%;transform:translateX(-50%) translateY(-12px);z-index:99999;',
      'padding:10px 16px;border-radius:10px;background:rgba(20,20,20,.9);color:#fff;font-size:13px;line-height:1.55;',
      'max-width:78vw;box-shadow:0 6px 22px rgba(0,0,0,.28);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s}',
      '#tn-img-toast.is-show{opacity:1;transform:translateX(-50%) translateY(0)}',

      // 弹窗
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
      '.tn-dlg-btn.primary.danger{background:#dc2626;border-color:#dc2626}',
      '@keyframes tnDlgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',

      // 图片库
      '.tn-img-group .tn-img-hint{color:var(--text-soft,#6b7280);font-size:12px;line-height:1.65;margin:6px 0 10px}',
      '.tn-img-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}',
      '.tn-img-status{font-size:12px;color:var(--text-soft,#6b7280);flex:1 1 100%}',
      '.tn-img-toolbar button{font-size:12px}',
      '.tn-img-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:10px}',
      '.tn-img-card{border:1px solid var(--line,#e5e7eb);border-radius:10px;overflow:hidden;background:var(--surface,#fff);display:flex;flex-direction:column}',
      '.tn-img-thumb{aspect-ratio:4/3;background:var(--surface-2,#f3f4f6);display:flex;align-items:center;justify-content:center;overflow:hidden}',
      '.tn-img-thumb img{width:100%;height:100%;object-fit:cover;display:block}',
      '.tn-img-meta{padding:8px 9px 4px;display:flex;flex-direction:column;gap:2px}',
      '.tn-img-meta strong{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text,#111)}',
      '.tn-img-meta span{font-size:11px;color:var(--text-soft,#6b7280)}',
      '.tn-img-link{display:flex;align-items:center;gap:6px;margin:0 9px 4px;font-size:10px;color:var(--text-soft,#6b7280)}',
      '.tn-img-link code{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
      'font-family:inherit;color:var(--accent,#1f5d46);cursor:pointer}',
      '.tn-img-link em{font-style:normal;opacity:.6;flex:0 0 auto}',
      '.tn-img-link.muted code{color:var(--text-soft,#9ca3af);cursor:default}',
      '.tn-img-ops{display:flex;flex-wrap:wrap;gap:4px;padding:4px 8px 8px}',
      '.tn-img-ops button{flex:1 1 44%;font-size:11px;padding:5px 4px;border-radius:6px;border:1px solid var(--line,#e5e7eb);',
      'background:transparent;color:var(--text,#111);cursor:pointer}',
      '.tn-img-ops button:hover{border-color:var(--accent,#1f5d46);color:var(--accent,#1f5d46)}',
      '.tn-img-ops button[data-act="delete"]:hover{border-color:#dc2626;color:#dc2626}',
      '.tn-img-empty{padding:18px;text-align:center;font-size:12px;color:var(--text-soft,#6b7280);',
      'border:1px dashed var(--line,#e5e7eb);border-radius:10px}',

      // 大图预览
      '.tn-img-viewer{position:fixed;inset:0;z-index:100000;background:rgba(8,10,12,.82);display:flex;',
      'align-items:center;justify-content:center;flex-direction:column;gap:12px;padding:24px}',
      '.tn-img-viewer img{max-width:92vw;max-height:74vh;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.5)}',
      '.tn-img-viewer-bar{display:flex;gap:8px;align-items:center;color:#e5e7eb;font-size:12px;max-width:92vw}',
      '.tn-img-viewer-bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tn-img-viewer-bar button{border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;',
      'border-radius:999px;padding:5px 14px;font-size:12px;cursor:pointer;flex:0 0 auto}',

      '.tn-img-nav svg{width:16px;height:16px}'
    ].join('');
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- 图片库 UI
  function buildLibrarySection() {
    const section = document.createElement('section');
    section.className = 'settings-group tn-img-group';
    section.innerHTML =
      '<div class="group-head"><h3>我的图片（S.EE 图床）</h3></div>' +
     /*注释1 '<p class="tn-img-hint">这里只显示本浏览器记录过的上传，不会拉取图床账号下的其它文件。' +
      '每条记录都保存了对应的删除链接，可直接复制或在这里删除。</p>' +*/
      '<div class="tn-img-toolbar">' +
      '<span class="tn-img-status"></span>' +
      '<button type="button" class="btn small secondary" data-act="export">导出清单</button>' +
      '<button type="button" class="btn small secondary" data-act="import">导入清单</button>' +
      '</div>' +
      //'<div class="tn-img-grid"></div>';

    section.addEventListener('click', onLibraryClick);
    return section;
  }

  function renderLibrary() {
    const section = $('.tn-img-group');
    if (!section) return;

    const statusEl = $('.tn-img-status', section);
    //const grid = $('.tn-img-grid', section);
    if (!statusEl || !grid) return;

    const acc = readAccount();
    const items = listItems();
    if (acc) {
     /*注释2 statusEl.innerHTML = '当前账号：<b>' + escapeHtml(acc.email || acc.name || '') + '</b>　共 ' + items.length + ' 张。' +
        '记录只存在本浏览器，换设备或清理缓存会丢失；若丢失，请到「反馈与建议 → 照片删除」提交上传时间与文件名。'; */
      statusEl.innerHTML = '若想删除已上传的图片，请使用反馈系统联系管理员删除';
    } else {
      statusEl.innerHTML = '<b>未登录</b>：插入的图片只会内联保存在文档里，不会上传。登录后才能上传到图床。';
    }

    if (!items.length) {
      grid.innerHTML = '<div class="tn-img-empty">还没有上传记录' + (acc ? '，去编辑器里插入一张试试' : '，登录后即可开始积累') + '。</div>';
      return;
    }

    grid.innerHTML = items.map((item) => {
      const url = escapeHtml(item.url || '');
      const name = escapeHtml(item.name || 'image');
      const meta = formatSize(item.size) + (item.at ? ' · ' + formatTime(item.at) : '');
      const thumb = escapeHtml(item.thumb || item.url || '');
      const del = item.deleteUrl ? escapeHtml(item.deleteUrl) : '';
      const delRow = del
        ? '<div class="tn-img-link"><em>删除链接</em><code data-act="copy-del" title="点击复制删除链接">' + del + '</code></div>'
        : '<div class="tn-img-link muted"><em>删除链接</em><code>无（旧记录）</code></div>';
      return '<div class="tn-img-card" data-hash="' + escapeHtml(item.hash || '') + '">' +
        '<div class="tn-img-thumb"><img loading="lazy" src="' + thumb + '" alt="' + name + '"></div>' +
        '<div class="tn-img-meta"><strong title="' + name + '">' + name + '</strong><span>' + meta + '</span></div>' +
        '<div class="tn-img-link"><em>链接</em><code data-act="copy" title="点击复制图片链接">' + url + '</code></div>' +
        delRow +
        '<div class="tn-img-ops">' +
        '<button type="button" data-act="preview">预览</button>' +
        '<button type="button" data-act="insert">插入文档</button>' +
        '<button type="button" data-act="copy-del">复制删除链接</button>' +
        '<button type="button" data-act="delete">删除</button>' +
        '</div></div>';
    }).join('');
  }

  async function onLibraryClick(event) {
    const trigger = event.target.closest('[data-act]');
    if (!trigger) return;
    const act = trigger.getAttribute('data-act');

    if (act === 'export') return exportLibrary();
    if (act === 'import') return importLibrary();

    const card = trigger.closest('.tn-img-card');
    const hash = card && card.getAttribute('data-hash');
    const item = hash ? loadLibrary().items[hash] : null;
    if (!item) return;

    if (act === 'preview') return openViewer(item);

    if (act === 'copy') {
      const ok = await copyText(item.url);
      if (!ok) await notify('复制失败', '浏览器拒绝了剪贴板写入，请手动选中链接复制。');
      else toast('图片链接已复制');
      return;
    }

    if (act === 'copy-del') {
      if (!item.deleteUrl) {
        await notify('没有删除链接', '这条记录来自更早的版本，上传时没有保存删除凭证，只能到图床后台手动删除。');
        return;
      }
      const ok = await copyText(item.deleteUrl);
      if (!ok) await notify('复制失败', '浏览器拒绝了剪贴板写入，请手动选中链接复制。');
      else toast('删除链接已复制');
      return;
    }

    if (act === 'insert') {
      try {
        insertIntoEditor((item.name || 'image').replace(/\.[^.]+$/, ''), item.url);
        toast('已插入当前文档');
      } catch (err) {
        await notify('插入失败', String(err && err.message ? err.message : err));
      }
      return;
    }

    if (act === 'delete') {
      if (!item.deleteUrl) {
        const only = await confirmAsk('只能移除记录', '这条记录没有删除凭证，无法调用图床删除。\n移除后只是从本机列表里消失，图床上的图片仍然可以访问。\n\n确定移除记录吗？', { okText: '移除记录', danger: true });
        if (!only) return;
        dropItem(hash);
        renderLibrary();
        toast('已移除本地记录');
        return;
      }
      const yes = await confirmAsk('删除这张图片？', '将调用图床删除接口，删除后链接立即失效，文档里引用它的位置会变成裂图，且无法恢复。', { okText: '删除', danger: true });
      if (!yes) return;
      trigger.disabled = true;
      trigger.textContent = '删除中…';
      try {
        await deleteFromSee(item.deleteUrl);
        dropItem(hash);
        renderLibrary();
        toast('已从图床删除');
      } catch (err) {
        trigger.disabled = false;
        trigger.textContent = '删除';
        await notify('删除失败', String(err && err.message ? err.message : err));
      }
    }
  }

  function openViewer(item) {
    const wrap = document.createElement('div');
    wrap.className = 'tn-img-viewer';
    wrap.innerHTML =
      '<img src="' + escapeHtml(item.url) + '" alt="' + escapeHtml(item.name || '') + '">' +
      '<div class="tn-img-viewer-bar"><span>' + escapeHtml(item.url) + '</span>' +
      '<button type="button" data-act="copy">复制图片链接</button>' +
      '<button type="button" data-act="copy-del">复制删除链接</button>' +
      '<button type="button" data-act="close">关闭</button></div>';
    wrap.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-act]');
      if (event.target === wrap) { wrap.remove(); return; }
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      if (act === 'close') wrap.remove();
      if (act === 'copy') {
        const ok = await copyText(item.url);
        if (!ok) await notify('复制失败', '浏览器拒绝了剪贴板写入，请手动选中链接复制。');
        else toast('图片链接已复制');
      }
      if (act === 'copy-del') {
        if (!item.deleteUrl) { await notify('没有删除链接', '这条记录上传时没有保存删除凭证。'); return; }
        const ok = await copyText(item.deleteUrl);
        if (!ok) await notify('复制失败', '浏览器拒绝了剪贴板写入，请手动选中链接复制。');
        else toast('删除链接已复制');
      }
    });
    document.body.appendChild(wrap);
  }

  function exportLibrary() {
    const lib = loadLibrary();
    const acc = readAccount();
    const payload = {
      app: 'TypeNow!',
      kind: 'image-library',
      version: 2,
      exportedAt: new Date().toISOString(),
      account: acc ? acc.id : '',
      items: lib.items
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'typenow-image-library-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('清单已导出，包含每张图的删除链接');
  }

  function importLibrary() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = (input.files || [])[0];
      input.remove();
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const incoming = data && data.items ? data.items : null;
        if (!incoming) throw new Error('不是有效的图片清单文件');
        const lib = loadLibrary();
        let added = 0;
        Object.keys(incoming).forEach((key) => {
          const item = incoming[key];
          if (!item || !item.url) return;
          if (!lib.items[key]) added += 1;
          lib.items[key] = Object.assign({}, lib.items[key] || {}, item, { source: item.source || 'import' });
        });
        saveLibrary(lib);
        renderLibrary();
        toast('已导入 ' + added + ' 条记录');
      } catch (err) {
        await notify('导入失败', String(err && err.message ? err.message : err));
      }
    };
    input.click();
  }

  // ---------------------------------------------------------------- 设置页注入
  function ensureNavEntry(nav) {
    if ($('.tn-img-nav', nav)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-nav-item tn-img-nav';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><path d="m21 15-5-5L5 21"></path></svg><span>我的图片</span>';
    btn.addEventListener('click', () => {
      const target = $$('.settings-nav-item', nav).find((b) => b !== btn && /账户与安全/.test(b.textContent || ''));
      if (target) target.click();
      setTimeout(() => {
        const section = $('.tn-img-group');
        if (section) section.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 80);
    });
    nav.appendChild(btn);
  }

  function ensureSettingsSection() {
    const modal = $('.settings-modal');
    if (!modal) return;
    const nav = $('.settings-nav', modal);
    if (nav) ensureNavEntry(nav);

    const active = nav ? $('.settings-nav-item.active', nav) : null;
    const stack = $('.settings-content .settings-stack', modal);
    if (!stack) return;

    const onAccountTab = !!active && /账户与安全/.test(active.textContent || '');
    if (!onAccountTab) {
      const stale = $('.tn-img-group', stack);
      if (stale) stale.remove();
      return;
    }
    if ($('.tn-img-group', stack)) return;
    if (/S\.EE 图床/.test(stack.textContent || '')) return;
    stack.appendChild(buildLibrarySection());
    renderLibrary();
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
      '<p>每次上传成功后，我们会在本浏览器保存该图片的访问链接与删除链接。这些记录不会上传到 TypeNow! 云端，也不离开你的浏览器；因此清理站点数据、更换浏览器或更换设备后，本地记录会丢失，届时可在「反馈与建议 → 照片删除」中提交大致上传时间与文件名，由管理员协助处理。</p>' +
      '<p>在「设置 → 我的图片」中删除某张图片时，会调用 S.EE 的删除接口把文件从图床移除，链接随即失效，文档中引用该链接的位置会显示为裂图，且不可恢复。</p>' +
      '<p>未登录状态下插入图片不会发生任何上传：图片仅以内联数据形式写入当前文档，不产生外部请求，也不会出现在图床账单或图片库中。</p>' +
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
        ensureSettingsSection();
        ensurePrivacySection();
      } catch (_) { /* 注入异常不影响站点本身 */ }
    }, 40);
  }

  function init() {
    ensureStyle();
    scheduleRefresh();
    const observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.__tnImageCloud = { listItems, renderLibrary, handleImageClick };
})();
