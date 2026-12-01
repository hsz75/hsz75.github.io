(function () {
  'use strict';
  
window.addEventListener("load", (event) => {
  console.log("页面已完全加载");
});

  // ======================== 配置区 ========================
  const CONFIG = {
    seeApiKey: 'ea204dc0-e889-0739-da59-6ca9b17e2b8d',
    seeUploadUrl: 'https://s.ee/api/v1/file/upload',
    maxWidth: 1600,       // 最长边像素，超出等比缩小
    jpegQuality: 0.85     // JPEG 质量 0~1
  };
  // ========================================================

  // ---------- 本地压缩（原生 Canvas，零外部依赖） ----------
  async function compressImage(file) {
    const bitmap = await createImageBitmap(file);
    let w = bitmap.width;
    let h = bitmap.height;
    const scale = Math.min(1, CONFIG.maxWidth / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', CONFIG.jpegQuality));
    const baseName = file.name.replace(/\.[^.]+$/, '');
    return new File([blob], baseName + '.jpg', { type: 'image/jpeg' });
  }

  // ---------- 直传 S.EE（不带 domain 字段） ----------
  async function uploadToSee(file) {
    const form = new FormData();
    form.append('file', file, file.name);

    const resp = await fetch(CONFIG.seeUploadUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + CONFIG.seeApiKey },
      body: form
    });

    let data = null;
    try { data = await resp.json(); } catch (_) { /* 非 JSON */ }

    if (!resp.ok || !data || data.code !== 200 || !data.data || !data.data.url) {
      throw new Error((data && data.message) || ('HTTP ' + resp.status));
    }
    return data.data.url;
  }

  // ---------- 编辑器定位 ----------
  const findSourceTextarea = () => document.querySelector('textarea.markdown-source');
  const findRichBody = () => document.querySelector('div.editor-body');
  const findPreview = () => document.querySelector('div.markdown-preview');
  const findImageButton = () =>
    document.querySelector('button[data-tool-id="ImagePlus"]') ||
    document.querySelector('[data-tooltip="插入图片"]');

  // 用原生 value setter 写值，让 React 受控状态检测到变化。
  function setNativeValue(element, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // 在源码框光标处插入 Markdown 图片语法。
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

  // 生成富文本/预览区使用的图片 HTML 片段（对齐站点原生插图结构）。
  function buildImageHTML(alt, url) {
    const safeAlt = String(alt || 'image').replace(/[<>&"]/g, '');
    const safeUrl = String(url).replace(/[<>&"]/g, '');
    return '<figure class="editor-image">' +
      '<img src="' + safeUrl + '" alt="' + safeAlt + '" />' +
      '<figcaption>' + safeAlt + '</figcaption>' +
      '</figure><p><br></p>';
  }

  // 在富文本/预览等 contenteditable 区域光标处插入 HTML。
  function insertHTMLToEditable(el, html) {
    el.focus();
    document.execCommand('insertHTML', false, html);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // 按当前视图模式选择写入载体。
  function insertIntoEditor(alt, url) {
    // 1) MD 源码 / 双屏：左侧源码框可见，优先写 Markdown。
    const ta = findSourceTextarea();
    if (ta) {
      insertMarkdownToTextarea(ta, alt, url);
      return;
    }
    // 2) 编辑模式：富文本区。
    const body = findRichBody();
    if (body) {
      insertHTMLToEditable(body, buildImageHTML(alt, url));
      return;
    }
    // 3) 预览模式：预览区本身可编辑。
    const preview = findPreview();
    if (preview) {
      insertHTMLToEditable(preview, buildImageHTML(alt, url));
      return;
    }
    throw new Error('未找到可编辑区域，请先打开一篇文档');
  }

  // ---------- 文件选择 ----------
  function pickImageFiles() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = () => {
        const files = Array.from(input.files || []);
        input.remove();
        resolve(files);
      };
      input.click();
    });
  }

  // ---------- 轻量提示浮层 ----------
  function toast(message) {
    let box = document.getElementById('see-upload-toast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'see-upload-toast';
      box.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;' +
        'padding:10px 16px;border-radius:8px;background:rgba(20,20,20,.88);color:#fff;' +
        'font-size:14px;line-height:1.5;max-width:80vw;box-shadow:0 4px 16px rgba(0,0,0,.3)';
      document.body.appendChild(box);
    }
    box.textContent = message;
    box.style.display = 'block';
    clearTimeout(box._timer);
    box._timer = setTimeout(() => { box.style.display = 'none'; }, 3200);
  }

  // ---------- 主流程 ----------
  async function handleImageClick() {
    let files;
    try {
      files = await pickImageFiles();
    } catch (err) {
      toast('文件选择失败：' + (err && err.message ? err.message : err));
      return;
    }
    if (!files.length) return;

    for (const file of files) {
      try {
        toast('正在压缩并上传：' + file.name);
        const compressed = await compressImage(file);
        const url = await uploadToSee(compressed);
        const alt = file.name.replace(/\.[^.]+$/, '');
        insertIntoEditor(alt, url);
        toast('图片已插入：' + file.name);
      } catch (err) {
        toast('图片上传失败：' + (err && err.message ? err.message : err));
      }
    }
  }

  // 绑定按钮：capture 阶段拦截，阻止站点原生上传逻辑。
  function bindButton() {
    const btn = findImageButton();
    if (!btn || btn.dataset.seeUploadBound) return;
    btn.dataset.seeUploadBound = '1';
    btn.addEventListener('click', (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      handleImageClick();
    }, true);
  }

  // 编辑器与工具栏按需渲染，用 MutationObserver 持续查找并绑定。
  function init() {
    bindButton();
    const observer = new MutationObserver(() => bindButton());
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
