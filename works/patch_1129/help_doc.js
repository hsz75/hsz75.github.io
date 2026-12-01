/*!
 * TypeNow! 帮助文档补充 · 图片相关说明
 * ------------------------------------------------------------------
 * 独立脚本，配合 img_upload.js / fb_img_del.js 使用。
 * 作用：在「帮助」菜单里的两个文档末尾补上图片相关的说明，让用户知道
 *   1. 图片在四种视图都能插入，上传前会在本地压缩；
 *   2. 登录才会上传到图床，未登录只写进当前文档；
 *   3. 同一张图按内容摘要去重，不会重复上传；
 *   4. 本站不提供图片列表，删除要走「反馈与建议 → 照片删除」。
 *
 * 覆盖范围：
 *   - 用户条款：追加「十一、图片上传与删除」
 *   - 关于：追加「图片与图床」
 *   - 两份文档的「更新于」日期同步为下面的 UPDATED 常量
 * 不改动站点原有条款正文，也不碰隐私政策（由 img_upload.js 追加第十二章）。
 *
 * 挂载方式：与其他补丁脚本一致，放在站点 HTML 末尾或控制台粘贴。
 */
(function () {
  'use strict';

  if (window.__tnHelpDoc) return; // 防止重复注入

  const CSS_ID = 'tn-help-style';
  const UPDATED = '2026-12-01';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------------------------------------------------------------- 内容
  const TERMS_SECTION = {
    key: 'tn-help-img',
    h: '十一、图片上传与删除',
    paras: [
      '编辑器支持在编辑、MD 源码、预览与双屏四种视图中插入图片。图片会先在浏览器本地压缩（等比缩放并重新编码为 JPEG），未登录时只以内联形式写入当前文档，不会产生任何上传请求。',
      '登录后上传的图片会保存到第三方图床 S.EE（s.ee），直链位于 files.seeusercontent.com 域名下，任何拿到链接的人都可以访问。上传文件名会带上按图片内容计算的 SHA-256 摘要前缀，同一张图重复插入会复用已有链接，不会重复上传。',
      '本站不提供图片列表，也不集中展示你上传过的图片。需要删除某张已上传的图片时，请通过「帮助 → 反馈与建议 → 照片删除」提交大致上传时间与文件名（可补充照片大小与所在便签），由管理员核实后在后台删除。删除后链接立即失效，文档中引用该链接的位置会显示为裂图，且不可恢复。',
      '请勿上传证件、成绩单、住址、联系方式等敏感图片；如确需上传，请先打码或裁剪后再插入。'
    ]
  };

  const ABOUT_SECTION = {
    key: 'tn-help-img',
    h: '图片与图床',
    paras: [
      '插入图片在编辑、源码、预览与双屏四种视图中都能直接写入，上传前会在本地压缩并重新编码为 JPEG，未登录时只保存在当前文档里。',
      '登录后图片保存到第三方图床 S.EE，返回公开直链；同一张图按内容摘要去重，不会重复上传。为减少信息暴露，本站不提供图片列表，删除请通过「反馈与建议 → 照片删除」提交上传时间与文件名，由管理员处理。'
    ]
  };

  // ---------------------------------------------------------------- 样式
  function ensureStyle() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = [
      '.doc-modal section.tn-help-img p:last-of-type{margin-bottom:0}'
    ].join('');
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- 注入
  function pickSection(title) {
    if (/用户条款/.test(title)) return TERMS_SECTION;
    if (/使用指引|新手引导/.test(title)) return null; // 引导是交互式步骤，不做静态追加
    if (/隐私政策/.test(title)) return null;           // 由 img_upload.js 追加第十二章
    if (/TypeNow|关于/.test(title)) return ABOUT_SECTION;
    return null;
  }

  function buildSection(meta) {
    const section = document.createElement('section');
    section.className = meta.key;
    section.innerHTML =
      '<h3>' + escapeHtml(meta.h) + '</h3>' +
      meta.paras.map((text) => '<p>' + escapeHtml(text) + '</p>').join('');
    return section;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function ensureDocUpdated(dialogEl) {
    const footer = dialogEl.querySelector('.modal-footer');
    if (!footer) return;
    const label = Array.from(footer.querySelectorAll('span'))
      .find((el) => /更新于|Updated/i.test(el.textContent || ''));
    if (!label) return;
    if (/\d{4}-\d{2}-\d{2}/.test(label.textContent || '')) {
      if (label.textContent.indexOf(UPDATED) < 0) {
        label.textContent = label.textContent.replace(/\d{4}-\d{2}-\d{2}/, UPDATED);
      }
    }
  }

  function ensureDocSection() {
    const doc = $('.doc-modal');
    if (!doc) return;
    const dialogEl = doc.closest('.tn-dialog') || doc.closest('[role="dialog"]');
    if (!dialogEl) return;

    const titleEl = dialogEl.querySelector('.modal-head h2, .modal-head h1, h2, h1');
    const title = (titleEl && titleEl.textContent) || '';
    const meta = pickSection(title);
    if (!meta) return;

    if ($('.' + meta.key, doc)) {
      ensureDocUpdated(dialogEl);
      return;
    }
    if (new RegExp(meta.h).test(doc.textContent || '')) return;

    doc.appendChild(buildSection(meta));
    ensureDocUpdated(dialogEl);
  }

  // ---------------------------------------------------------------- 调度
  let scheduled = false;
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    // 用定时器而不是 rAF：窗口最小化 / 后台标签页里 rAF 会被暂停
    setTimeout(() => {
      scheduled = false;
      try { ensureDocSection(); } catch (_) { /* 注入异常不影响站点本身 */ }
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

  window.__tnHelpDoc = { refresh: scheduleRefresh };
})();
