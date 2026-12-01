/*!
 * TypeNow! 反馈弹窗 ·「照片删除」选项卡
 * ------------------------------------------------------------------
 * 在「反馈与建议」弹窗里新增第三个选项卡「照片删除」。选中后：
 *   - 隐藏原「分类」选择与富文本编辑区（分类/邮箱逻辑不动）
 *   - 换成输入项：大致上传时间（必填，datetime-local）、文件名（必填）、
 *     照片大小（可选）、照片链接（可选）、调用这张图片的文档（可选）、其他信息（可选）
 *   - 联系邮箱、人机验证、邮箱验证码、提交、保存草稿全部沿用站点原有实现
 *
 * 原理：填写的内容会同步写进站点隐藏的富文本编辑区，
 *       提交时由站点自己的 submit() 读取并组装成反馈正文，不改动任何后端逻辑。
 *
 * 挂载方式：与其他补丁脚本一致（HTML 引入 / 控制台粘贴 / 油猴）。
 */
(function () {
  'use strict';

  if (window.__tnPhotoDelete) return; // 防止重复注入

  const DRAFT_KEY = 'typenow:photo-del-draft';
  const MARK = '【照片删除申请】';
  const CSS_ID = 'tn-fb-photo-style';

  // 字段清单：新增字段只改这里 + buildFields 里的输入框，其余逻辑自动跟随
  const FIELD_KEYS = ['time', 'name', 'size', 'link', 'doc', 'moreinfo'];

  let photoMode = false;
  let savedEditorHTML = '';
  let restoreTimer = 0;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---------------------------------------------------------------- 弹窗
  function dialog(options) {
    const opts = options || {};
    return new Promise((resolve) => {
      const mask = document.createElement('div');
      mask.className = 'tn-fbd-mask';
      mask.innerHTML =
        '<div class="tn-fbd" role="dialog" aria-modal="true">' +
        '<h3 class="tn-fbd-title">' + escapeHtml(opts.title || '提示') + '</h3>' +
        '<p class="tn-fbd-body">' + escapeHtml(opts.message || '').replace(/\n/g, '<br>') + '</p>' +
        '<div class="tn-fbd-actions">' +
        (opts.confirm ? '<button type="button" class="tn-fbd-btn" data-act="cancel">取消</button>' : '') +
        '<button type="button" class="tn-fbd-btn primary" data-act="ok">' + escapeHtml(opts.okText || '知道了') + '</button>' +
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

  // ---------------------------------------------------------------- 样式
  function ensureStyle() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = [
      // 选项卡：沿用站点 .feedback-tabs 的按钮样式，只补一个高亮态
      '.feedback-tabs .tn-fb-tab{position:relative}',
      '.feedback-tabs .tn-fb-tab.active{color:var(--accent,#1f5d46);font-weight:600}',

      // 照片删除模式下：隐藏「分类」与富文本编辑区
      '.tn-fb-photo .field-grid{grid-template-columns:1fr}',
      '.tn-fb-photo .field-grid > *:first-child{display:none}',
      '.tn-fb-photo .feedback-editor{display:none}',

      '.tn-fb-fields{display:flex;flex-direction:column;gap:10px;margin-bottom:4px}',
      '.tn-fb-fields .tn-fb-field{display:flex;flex-direction:column;gap:6px}',
      '.tn-fb-fields .field-label{font-size:12px;color:var(--text-soft,#6b7280)}',
      '.tn-fb-fields .text-input{width:100%;box-sizing:border-box}',
      '.tn-fb-tip{font-size:12px;line-height:1.6;color:var(--text-soft,#6b7280);',
      'background:var(--surface-2,#f6f7f8);border-radius:8px;padding:8px 10px;margin:0}',

      // 弹窗
      '.tn-fbd-mask{position:fixed;inset:0;z-index:100002;background:rgba(10,12,14,.55);display:flex;',
      'align-items:center;justify-content:center;padding:24px;animation:tnFbdIn .16s ease}',
      '.tn-fbd{width:min(400px,92vw);background:var(--surface,#fff);border-radius:14px;padding:20px 20px 16px;',
      'box-shadow:0 18px 50px rgba(0,0,0,.28);border:1px solid var(--line,#e5e7eb)}',
      '.tn-fbd-title{margin:0 0 8px;font-size:15px;font-weight:600;color:var(--text,#111)}',
      '.tn-fbd-body{margin:0 0 16px;font-size:13px;line-height:1.7;color:var(--text-soft,#4b5563);word-break:break-word}',
      '.tn-fbd-actions{display:flex;justify-content:flex-end;gap:8px}',
      '.tn-fbd-btn{border:1px solid var(--line,#e5e7eb);background:transparent;color:var(--text,#111);',
      'border-radius:8px;padding:7px 16px;font-size:13px;cursor:pointer}',
      '.tn-fbd-btn.primary{background:var(--accent,#1f5d46);border-color:var(--accent,#1f5d46);color:#fff}',
      '@keyframes tnFbdIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
    ].join('');
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- 草稿
  function loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }
  function saveDraft(fields) {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(fields)); } catch (_) {}
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
  }

  // ---------------------------------------------------------------- 表单
  function buildFields() {
    const box = document.createElement('div');
    box.className = 'tn-fb-fields';
    box.innerHTML =
      '<p class="tn-fb-tip">本站不提供图片列表，上传记录不会在设置里展示。填好下面的信息提交，管理员可据此定位并删除对应图片。' +
      '<br>信息填得越多越好，管理员删除照片后会联系你。<br>也可以一次填多张。</p>' +
      '<label class="tn-fb-field"><span class="field-label">大致上传时间（必填）</span>' +
      '<input class="text-input tn-fb-input" type="datetime-local" data-f="time"></label>' +
      '<label class="tn-fb-field"><span class="field-label">文件名（必填）</span>' +
      '<input class="text-input tn-fb-input" type="text" data-f="name" placeholder="例如 屏幕截图 2026-11-30 132050.jpg"></label>' +
      '<label class="tn-fb-field"><span class="field-label">照片大小（可选）</span>' +
      '<input class="text-input tn-fb-input" type="text" data-f="size" placeholder="例如 2.4 MB"></label>' +
      '<label class="tn-fb-field"><span class="field-label">照片链接（可选）</span>' +
      '<input class="text-input tn-fb-input" type="text" data-f="link" placeholder="在此填写图床链接"></label>' +
      '<label class="tn-fb-field"><span class="field-label">调用这张图片的文档（可选，分享便签后填写此处）</span>' +
      '<input class="text-input tn-fb-input" type="text" data-f="doc" placeholder="粘贴分享后的便签链接"></label>' +
      '<label class="tn-fb-field"><span class="field-label">其他信息（可选）</span>' +
      '<input class="text-input tn-fb-input" type="text" data-f="moreinfo" placeholder="在此填写其他有关图片的信息，越准确就越容易通过申请"></label>';
    return box;
  }

  function emptyFields() {
    const fields = {};
    FIELD_KEYS.forEach((key) => { fields[key] = ''; });
    return fields;
  }

  function readFields() {
    const fields = emptyFields();
    $$('.tn-fb-input').forEach((input) => {
      const key = input.getAttribute('data-f');
      if (key && Object.prototype.hasOwnProperty.call(fields, key)) {
        fields[key] = String(input.value || '').trim();
      }
    });
    return fields;
  }

  function fillFields(fields) {
    if (!fields) return;
    $$('.tn-fb-input').forEach((input) => {
      const key = input.getAttribute('data-f');
      if (!key) return;
      if (fields[key] != null && fields[key] !== '') input.value = fields[key];
    });
  }

  function formatValue(value) {
    if (!value) return '未填写';
    const parts = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!parts) return value;
    return parts[0].replace('T', ' ');
  }

  // 生成写进编辑区的正文；空字段统一写“未填写”，方便管理员扫读
  function composeText(fields) {
    return [
      MARK,
      '大致上传时间：' + formatValue(fields.time),
      '文件名：' + (fields.name || '未填写'),
      '照片大小：' + (fields.size || '未填写'),
      '照片链接：' + (fields.link || '未填写'),
      '调用的文档：' + (fields.doc || '未填写'),
      '其他信息：' + (fields.moreinfo || '未填写'),
      '',
      '说明：上述图片为本人通过编辑器上传到图床（S.EE）的文件，现申请删除，'
    ];
  }

  // 把内容写进站点隐藏的富文本编辑区，让原有 submit() 直接读取。
  function syncToEditor() {
    const editor = $('.feedback-editor-body');
    if (!editor) return;
    const fields = readFields();
    saveDraft(fields);
    const lines = composeText(fields);
    editor.innerHTML = lines
      .map((line) => (line ? '<p>' + escapeHtml(line) + '</p>' : '<p><br></p>'))
      .join('');
  }

  // ---------------------------------------------------------------- 模式切换
  function activeDialog() {
    const tabs = $('.feedback-tabs');
    return tabs ? tabs.closest('.tn-dialog') : null;
  }

  function enterPhotoMode() {
    const dialogEl = activeDialog();
    if (!dialogEl) return;
    const form = $('.feedback-form', dialogEl);
    if (!form) return;

    if (!photoMode) {
      const editor = $('.feedback-editor-body', dialogEl);
      savedEditorHTML = editor ? editor.innerHTML : '';
      photoMode = true;
    }
    form.classList.add('tn-fb-photo');

    const tabs = $('.feedback-tabs', dialogEl);
    if (tabs) {
      $$('button', tabs).forEach((btn) => {
        if (btn.classList.contains('tn-fb-tab')) btn.classList.add('active');
        else btn.classList.remove('active');
      });
    }

    const fields = $('.tn-fb-fields', form);
    if (fields) fields.style.display = '';

    const draft = loadDraft();
    if (draft) fillFields(draft);
    syncToEditor();
  }

  function exitPhotoMode() {
    if (!photoMode) return;
    photoMode = false;
    const dialogEl = activeDialog();
    if (!dialogEl) return;
    const form = $('.feedback-form', dialogEl);
    if (form) form.classList.remove('tn-fb-photo');
    const fields = $('.tn-fb-fields', form);
    if (fields) fields.style.display = 'none';
    const editor = $('.feedback-editor-body', dialogEl);
    if (editor) editor.innerHTML = savedEditorHTML;
    const tab = $('.tn-fb-tab', dialogEl);
    if (tab) tab.classList.remove('active');
  }

  // ---------------------------------------------------------------- 注入
  function ensureTab() {
    const tabs = $('.feedback-tabs');
    if (!tabs || $('.tn-fb-tab', tabs)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tn-fb-tab';
    btn.textContent = '照片删除';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      enterPhotoMode();
    });
    tabs.appendChild(btn);

    // 点原有的「反馈 / 建议」时退出照片删除模式
    tabs.addEventListener('click', (event) => {
      const target = event.target.closest('button');
      if (!target || target.classList.contains('tn-fb-tab')) return;
      if (photoMode) exitPhotoMode();
    }, true);
  }

  function ensureFields() {
    const dialogEl = activeDialog();
    if (!dialogEl) return;
    const form = $('.feedback-form', dialogEl);
    if (!form) return;
    if ($('.tn-fb-fields', form)) return;
    const editor = $('.feedback-editor', form);
    const box = buildFields();
    box.style.display = 'none';
    if (editor && editor.nextSibling) form.insertBefore(box, editor.nextSibling);
    else if (editor) form.appendChild(box);
    else form.insertBefore(box, form.firstChild);
    box.addEventListener('input', () => { if (photoMode) syncToEditor(); });
  }

  // 提交前校验；只拦截「提交」按钮，保存草稿等原功能不碰。
  function ensureSubmitGuard() {
    const dialogEl = activeDialog();
    if (!dialogEl) return;
    const footer = $('.modal-footer', dialogEl);
    if (!footer || footer.dataset.tnFbGuard) return;
    footer.dataset.tnFbGuard = '1';

    footer.addEventListener('click', (event) => {
      if (!photoMode) return;
      const submitBtn = event.target.closest('mdui-button');
      if (!submitBtn) return;

      const fields = readFields();
      const problems = [];
      if (!fields.time) problems.push('请选择大致上传时间');
      if (!fields.name) problems.push('请填写文件名');
      if (problems.length) {
        event.preventDefault();
        event.stopImmediatePropagation();
        notify('还差一点信息', problems.join('\n'));
        return;
      }
      syncToEditor();

      // 提交成功后弹窗会关闭，届时清掉本地草稿
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => {
        if (!document.querySelector('.feedback-tabs')) clearDraft();
      }, 3000);
    }, true);
  }

  // 打开弹窗时：若上次保存的草稿正是照片删除申请，自动回到该选项卡
  let autoTried = false;
  function maybeRestoreMode() {
    const dialogEl = activeDialog();
    if (!dialogEl) { autoTried = false; return; }
    if (autoTried || photoMode) return;
    autoTried = true;
    setTimeout(() => {
      const editor = $('.feedback-editor-body', dialogEl);
      const draft = loadDraft();
      if (!draft) return;
      const hasMark = editor && (editor.textContent || '').indexOf(MARK) >= 0;
      if (hasMark) enterPhotoMode();
    }, 260);
  }

  function refresh() {
    ensureStyle();
    ensureTab();
    ensureFields();
    ensureSubmitGuard();
    maybeRestoreMode();
  }

  let scheduled = false;
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    // 用定时器而不是 rAF：窗口最小化 / 后台标签页里 rAF 会被暂停
    setTimeout(() => {
      scheduled = false;
      try { refresh(); } catch (_) { /* 注入异常不影响站点本身 */ }
    }, 40);
  }

  function init() {
    refresh();
    const observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.__tnPhotoDelete = { enterPhotoMode, exitPhotoMode, readFields };
})();
