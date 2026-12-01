/*!
 * TypeNow! 图片上传增强 v3
 * ------------------------------------------------------------------
 * 在原有「本地压缩 + 直传 S.EE + 四模式插入」基础上，新增：
 *   1. 图片库：设置 → 账户与安全 → 我的图片，可预览、查看/复制链接、
 *      插入到当前文档、删除（同时调用 S.EE 删除接口让链接失效）。
 *   2. 隐私政策：打开「隐私政策」时自动追加「图片托管（S.EE）」章节。
 *   3. 未登录兜底：未登录时不上传，图片以 data URL 内联进当前文档，
 *      并提示登录后才能上传到图床。
 *   4. 去重：对压缩后的图片算 SHA-256，命中本地库直接复用已有链接。
 *   5. 跨账号/设备：文件名写入 SHA-256 指纹（tn-<摘要>-原名.jpg），
 *      并提供「从图床同步 / 导出清单 / 导入清单」三条恢复路径；
 *      换设备后用其中任一方式即可重建图片库。
 *
 * 挂载方式（三选一）：
 *   A. 站点 HTML 末尾：<script src="/typenow-image-cloud.inject.js" defer></script>
 *   B. 浏览器控制台粘贴整段执行（刷新后需重新执行）
 *   C. 油猴：@match https://typenow-mh5jvlk97dl.qoder.zone/*
 *
 * 注意：S.EE API Key 在前端可见，仅适用于自建/自用站点。
 *       将来若有后端代理，把 uploadUrl / filesUrl 换成自己的接口即可。
 */
(function () {
  'use strict';

  // ======================== 配置区 ========================
  const CONFIG = {
    seeApiKey: 'ea204dc0-e889-0739-da59-6ca9b17e2b8d',
    uploadUrl: 'https://s.ee/api/v1/file/upload',
    filesUrl: 'https://s.ee/api/v1/files',
    maxWidth: 1600,              // 登录用户上传前的最长边
    jpegQuality: 0.85,           // 登录用户 JPEG 质量
    guestMaxWidth: 1100,         // 未登录内联时的最长边（压更狠，控制文档体积）
    guestQuality: 0.78,
    guestInlineMaxLength: 1600000, // data URL 超过该字符数则拒绝内联
    hashTagLength: 12,           // 文件名里的摘要前缀长度
    libraryKey: 'typenow:imglib:v1',
    cssId: 'tn-img-style',
    syncPages: 5                 // 从图床同步时最多翻几页（每页 30 张）
  };
  // ========================================================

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

  // ---------------------------------------------------------------- 工具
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
    box._timer = setTimeout(() => box.classList.remove('is-show'), ms || 3600);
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

  // 优先用 WebCrypto 的 SHA-256；非安全上下文（http / 老浏览器）退回 FNV-1a，
  // 此时指纹前缀为 f 开头，去重仍然可用，只是不再与正式摘要一致。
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
  // 原生 Canvas 压缩：等比缩放 + JPEG 重编码，透明底铺白避免变黑。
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
  // 上传时把 SHA-256 摘要写进文件名，直链里就能看到指纹。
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
      headers: { Authorization: 'Bearer ' + CONFIG.seeApiKey },
      body: form
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || data.code !== 200 || !data.data || !data.data.url) {
      throw new Error((data && data.message) || ('HTTP ' + resp.status));
    }
    return data.data;
  }

  async function deleteFromSee(deleteUrl) {
    if (!deleteUrl) throw new Error('缺少删除地址（旧记录无删除凭证）');
    const resp = await fetch(deleteUrl, {
      headers: { Authorization: 'Bearer ' + CONFIG.seeApiKey },
      signal: AbortSignal.timeout(15000)
    });
    const data = await resp.json().catch(() => null);
    const ok = data && (data.code === 200 || data.code === 'success' || data.success === true);
    if (!resp.ok || !ok) throw new Error((data && data.message) || ('HTTP ' + resp.status));
    return true;
  }

  // 从图床历史重建清单：文件名带 tn-<摘要>- 前缀的直接还原指纹。
  async function fetchSeeHistory() {
    const collected = [];
    for (let page = 1; page <= CONFIG.syncPages; page += 1) {
      const resp = await fetch(CONFIG.filesUrl + '?page=' + page, {
        headers: { Authorization: 'Bearer ' + CONFIG.seeApiKey },
        signal: AbortSignal.timeout(15000)
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || data.code !== 200 || !Array.isArray(data.data) || !data.data.length) break;
      collected.push.apply(collected, data.data);
      if (data.data.length < 30) break;
    }
    return collected;
  }

  function hashFromFilename(name) {
    const match = String(name || '').match(/^tn-([0-9a-f]{8,64})[-_]/i);
    return match ? match[1].toLowerCase() : '';
  }

  // ---------------------------------------------------------------- 图片库
  function loadLibrary() {
    try {
      const raw = localStorage.getItem(CONFIG.libraryKey);
      const data = raw ? JSON.parse(raw) : null;
      if (data && data.items && typeof data.items === 'object') return data;
    } catch (_) { /* 忽略损坏数据 */ }
    return { version: 1, items: {} };
  }

  function saveLibrary(lib) {
    try {
      localStorage.setItem(CONFIG.libraryKey, JSON.stringify(lib));
      return true;
    } catch (err) {
      toast('图片库写入失败：' + (err && err.message ? err.message : err));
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
    const prev = lib.items[item.hash] || {};
    lib.items[item.hash] = Object.assign({}, prev, item);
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

  // React 受控组件：必须走原生 value setter，onChange 才会触发保存。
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
    throw new Error('未找到可编辑区域，请先打开一篇文档');
  }

  // ---------------------------------------------------------------- 文件选择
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
      toast('图片过大，未登录状态下无法内联保存；登录后可上传到图床（不受此限制）。', 6000);
      return;
    }
    const alt = (file.name || 'image').replace(/\.[^.]+$/, '');
    insertIntoEditor(alt, dataUrl);
    toast('未登录：图片已直接写入文档（本地内联，不会上传）。登录后可上传到图床，链接才能跨设备使用。', 6000);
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
      toast('同一张图片已上传过，直接复用图床链接：' + hash.slice(0, CONFIG.hashTagLength));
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
    toast('已上传并插入，同时记入「设置 → 账户与安全 → 我的图片」');
  }

  async function handleImageClick() {
    let files;
    try {
      files = await pickImageFiles();
    } catch (err) {
      toast('文件选择失败：' + (err && err.message ? err.message : err));
      return;
    }
    if (!files.length) return;

    const logged = isLoggedIn();
    for (const file of files) {
      try {
        if (logged) await handleLoggedImage(file);
        else await handleGuestImage(file);
      } catch (err) {
        toast('处理失败：' + (err && err.message ? err.message : err), 6000);
      }
    }
    renderLibrary();
  }

  // 绑定图片按钮：capture 阶段拦截，阻止站点原生上传逻辑。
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

      '.tn-img-group .tn-img-hint{color:var(--text-soft,#6b7280);font-size:12px;line-height:1.6;margin:6px 0 10px}',
      '.tn-img-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}',
      '.tn-img-status{font-size:12px;color:var(--text-soft,#6b7280);flex:1 1 100%}',
      '.tn-img-status b{color:var(--text,#111)}',
      '.tn-img-toolbar button{font-size:12px}',

      '.tn-img-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px}',
      '.tn-img-card{border:1px solid var(--line,#e5e7eb);border-radius:10px;overflow:hidden;background:var(--surface,#fff);display:flex;flex-direction:column}',
      '.tn-img-thumb{aspect-ratio:4/3;background:var(--surface-2,#f3f4f6);display:flex;align-items:center;justify-content:center;overflow:hidden}',
      '.tn-img-thumb img{width:100%;height:100%;object-fit:cover;display:block}',
      '.tn-img-meta{padding:8px 9px 4px;display:flex;flex-direction:column;gap:2px}',
      '.tn-img-meta strong{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text,#111)}',
      '.tn-img-meta span{font-size:11px;color:var(--text-soft,#6b7280)}',
      '.tn-img-url{margin:0 9px 6px;font-size:10px;color:var(--accent,#1f5d46);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}',
      '.tn-img-ops{display:flex;flex-wrap:wrap;gap:4px;padding:0 8px 8px}',
      '.tn-img-ops button{flex:1 1 44%;font-size:11px;padding:5px 4px;border-radius:6px;border:1px solid var(--line,#e5e7eb);background:transparent;color:var(--text,#111);cursor:pointer}',
      '.tn-img-ops button:hover{border-color:var(--accent,#1f5d46);color:var(--accent,#1f5d46)}',
      '.tn-img-ops button[data-act="delete"]:hover{border-color:#dc2626;color:#dc2626}',
      '.tn-img-empty{padding:18px;text-align:center;font-size:12px;color:var(--text-soft,#6b7280);border:1px dashed var(--line,#e5e7eb);border-radius:10px}',

      '.tn-img-viewer{position:fixed;inset:0;z-index:100000;background:rgba(8,10,12,.82);display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;padding:24px}',
      '.tn-img-viewer img{max-width:92vw;max-height:78vh;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.5)}',
      '.tn-img-viewer-bar{display:flex;gap:10px;align-items:center;color:#e5e7eb;font-size:12px;max-width:92vw}',
      '.tn-img-viewer-bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tn-img-viewer-bar button{border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:999px;padding:5px 14px;font-size:12px;cursor:pointer}',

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
      '<p class="tn-img-hint">你在 TypeNow! 上传的图片都会被上传至S.EE图床，如想删除请联系管理员</p>' +
      '<div class="tn-img-toolbar">' +
      '<span class="tn-img-status"></span>' +
     /* 此处因为安全性原因被注释
     '<button type="button" class="btn small secondary" data-act="sync">从图床同步</button>' +
      '<button type="button" class="btn small secondary" data-act="export">导出清单</button>' +
      '<button type="button" class="btn small secondary" data-act="import">导入清单</button>' + */
      '</div>' +
      '<div class="tn-img-grid"></div>';

    section.addEventListener('click', onLibraryClick);
    return section;
  }

  function renderLibrary() {
    const section = $('.tn-img-group');
    if (!section) return;

    const statusEl = $('.tn-img-status', section);
    const grid = $('.tn-img-grid', section);
    if (!statusEl || !grid) return;

    const acc = readAccount();
    const items = listItems();
    if (acc) {
      statusEl.innerHTML = '当前账号：<b>' + escapeHtml(acc.email || acc.name || '') + '</b>　共 ' + items.length + ' 张（记录保存在本浏览器，换设备可用「从图床同步」恢复）';
    } else {
      statusEl.innerHTML = '<b>未登录</b>：现在插入的图片只会内联保存在当前文档里，不会上传；登录后才能上传到图床并获得跨设备可用的链接。';
    }

    if (!items.length) {
      grid.innerHTML = '<div class="tn-img-empty">还没有上传记录' + (acc ? '，去编辑器里插入一张试试' : '，登录后即可开始积累') + '。</div>';
      return;
    }
/* 因为安全原因以下代码不会被使用
    grid.innerHTML = items.map((item) => {
      const url = escapeHtml(item.url || '');
      const name = escapeHtml(item.name || 'image');
      const meta = formatSize(item.size) + (item.at ? ' · ' + formatTime(item.at) : '');
      const thumb = escapeHtml(item.thumb || item.url || '');
      return '<div class="tn-img-card" data-hash="' + escapeHtml(item.hash || '') + '">' +
        '<div class="tn-img-thumb"><img loading="lazy" src="' + thumb + '" alt="' + name + '"></div>' +
        '<div class="tn-img-meta"><strong title="' + name + '">' + name + '</strong><span>' + meta + '</span></div>' +
        '<div class="tn-img-url" data-act="copy" title="点击复制链接">' + url + '</div>' +
        '<div class="tn-img-ops">' +
        '<button type="button" data-act="preview">预览</button>' +
        '<button type="button" data-act="insert">插入文档</button>' +
        '<button type="button" data-act="copy">复制链接</button>' +
        '<button type="button" data-act="delete">删除</button>' +
        '</div></div>';
    }).join('');
  }
*/
    
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  async function onLibraryClick(event) {
    const trigger = event.target.closest('[data-act]');
    if (!trigger) return;
    const act = trigger.getAttribute('data-act');

    if (act === 'sync') return syncLibrary();
    if (act === 'export') return exportLibrary();
    if (act === 'import') return importLibrary();

    const card = trigger.closest('.tn-img-card');
    const hash = card && card.getAttribute('data-hash');
    const item = hash ? loadLibrary().items[hash] : null;
    if (!item) return;

    if (act === 'preview') return openViewer(item);
    if (act === 'copy') {
      const ok = await copyText(item.url);
      toast(ok ? '链接已复制到剪贴板' : '复制失败，请手动选择链接复制');
      return;
    }
    if (act === 'insert') {
      try {
        insertIntoEditor((item.name || 'image').replace(/\.[^.]+$/, ''), item.url);
        toast('已插入当前文档');
      } catch (err) {
        toast('插入失败：' + (err && err.message ? err.message : err));
      }
      return;
    }
    if (act === 'delete') {
      // 旧版脚本上传的记录没有删除凭证，只能从本地清单移除。
      if (!item.deleteUrl) {
        const only = window.confirm('这条记录来自旧版脚本，没有图床删除凭证。\n只能从本地列表中移除，图床上的文件仍然存在且链接可访问。\n\n确定移除记录吗？');
        if (!only) return;
        dropItem(hash);
        renderLibrary();
        toast('已从本地列表移除（图床文件未删除）');
        return;
      }
      const yes = window.confirm('确定删除这张图片吗？\n删除后图床链接立即失效，文档里引用它的位置会变成裂图。');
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
        toast('删除失败：' + (err && err.message ? err.message : err), 6000);
      }
    }
  }

  function openViewer(item) {
    const wrap = document.createElement('div');
    wrap.className = 'tn-img-viewer';
    wrap.innerHTML =
      '<img src="' + escapeHtml(item.url) + '" alt="' + escapeHtml(item.name || '') + '">' +
      '<div class="tn-img-viewer-bar"><span>' + escapeHtml(item.url) + '</span>' +
      '<button type="button" data-act="copy">复制链接</button>' +
      '<button type="button" data-act="close">关闭</button></div>';
    wrap.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-act]');
      if (event.target === wrap) { wrap.remove(); return; }
      if (!btn) return;
      if (btn.getAttribute('data-act') === 'close') wrap.remove();
      if (btn.getAttribute('data-act') === 'copy') {
        const ok = await copyText(item.url);
        toast(ok ? '链接已复制' : '复制失败');
      }
    });
    document.body.appendChild(wrap);
  }

  // 从图床拉取历史重建清单（换设备/换账号的主要恢复手段）。
  async function syncLibrary() {
    if (!isLoggedIn()) {
      toast('请先登录后再同步图床记录');
      return;
    }
    toast('正在从图床读取上传记录…');
    try {
      const files = await fetchSeeHistory();
      const lib = loadLibrary();
      let added = 0;
      files.forEach((file) => {
        const hash = hashFromFilename(file.filename) || ('u' + String(file.file_id || file.hash || '').trim());
        if (!hash) return;
        if (!lib.items[hash]) added += 1;
        lib.items[hash] = Object.assign({}, lib.items[hash] || {}, {
          hash: hash,
          url: file.url,
          name: file.filename,
          size: file.size,
          width: file.width,
          height: file.height,
          fileId: file.file_id,
          deleteUrl: file.delete,
          thumb: file.thumb_url || file.url,
          at: (file.created_at || 0) * 1000 || Date.now(),
          account: accountTag(),
          source: 'sync'
        });
      });
      saveLibrary(lib);
      renderLibrary();
      toast('同步完成：读取 ' + files.length + ' 条，新增 ' + added + ' 条');
    } catch (err) {
      toast('同步失败：' + (err && err.message ? err.message : err), 6000);
    }
  }

  function exportLibrary() {
    const lib = loadLibrary();
    const payload = {
      app: 'TypeNow!',
      kind: 'image-library',
      version: 1,
      exportedAt: new Date().toISOString(),
      account: readAccount() ? readAccount().id : '',
      items: lib.items
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'typenow-image-library-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('已导出图片清单（可带到新设备导入）');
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
        if (!incoming) throw new Error('清单格式不正确');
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
        toast('导入完成：新增 ' + added + ' 条记录');
      } catch (err) {
        toast('导入失败：' + (err && err.message ? err.message : err), 6000);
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
    // 如果站点源码里已经有图床设置区，就不再重复注入。
    if (/S\.EE 图床/.test(stack.textContent || '')) return;
    stack.appendChild(buildLibrarySection());
    renderLibrary();
  }

  // ---------------------------------------------------------------- 隐私政策注入
  function ensurePrivacySection() {
    const doc = $('.doc-modal');
    if (!doc) return;
    const dialog = doc.closest('.tn-dialog') || doc.closest('[role="dialog"]');
    if (!dialog) return;
    const titleEl = dialog.querySelector('.modal-head h2, .modal-head h1, h2, h1');
    const title = (titleEl && titleEl.textContent) || '';
    if (!/隐私政策/.test(title)) return;
    if ($('.tn-privacy-see', doc)) return;
    // 如果站点源码里已经写了 S.EE 章节，就不再重复注入。
    if (/图片托管/.test(doc.textContent || '')) return;
    // 如果站点源码里已经写了 S.EE 章节，就不再重复注入。
    if (/图片托管/.test(doc.textContent || '')) return;

    const section = document.createElement('section');
    section.className = 'tn-privacy-see';
    section.innerHTML =
      '<h3>十二、图片托管（S.EE）</h3>' +
      '<p>当你在编辑器中主动插入图片时，图片会先在浏览器本地压缩（等比缩放并重新编码为 JPEG），这一步不会把原图发送给 TypeNow! 服务器。若你已登录并选择上传到图床，压缩后的图片会由浏览器直接上传到第三方图床服务 S.EE（s.ee），图片直链位于 files.seeusercontent.com 域名下。</p>' +
      '<p>S.EE 返回的是公开可访问的直链，任何拿到该链接的人都可以查看图片。请勿上传身份证件、成绩单、住址、联系方式等敏感图片；如需保护隐私，建议先打码或裁剪。</p>' +
      '<p>为便于识别重复图片与跨设备管理，上传时文件名会带上按图片内容计算的 SHA-256 摘要前缀（形如 tn-摘要前 12 位-原文件名.jpg）。摘要由图片内容单向计算，无法反推出图片，仅用于判断是否重复上传。</p>' +
      '<p>图片记录（链接、摘要、大小、上传时间、删除凭证）默认保存在当前浏览器的本地存储中，不会同步到 TypeNow! 云端。因此更换浏览器、清空站点数据或更换设备后，本地记录可能丢失：此时可在「设置 → 账户与安全 → 我的图片」中使用「从图床同步」重新拉取整理，或用「导出清单 / 导入清单」在设备之间迁移。</p>' +
      '<p>在「我的图片」中删除某张图片时，会调用 S.EE 的删除接口把文件从图床移除，链接随即失效，文档中引用该链接的位置会显示为裂图，且不可恢复。删除该记录不会影响你已导出到本地的文件。</p>' +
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
    requestAnimationFrame(() => {
      scheduled = false;
      try {
        bindImageButton();
        ensureSettingsSection();
        ensurePrivacySection();
      } catch (_) { /* 注入失败不影响站点本身 */ }
    });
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

  // 供调试使用（控制台可调用）
  window.__tnImageCloud = { CONFIG, listItems, renderLibrary, syncLibrary, handleImageClick };
})();
