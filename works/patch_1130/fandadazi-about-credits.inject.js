/* ============================================================
 * 饭搭子罗盘 · 去掉「关于与来源」里的图片署名链接（纯前端注入脚本）
 * ------------------------------------------------------------
 * 只做一件事：在「关于与来源」弹窗里，把照片署名那一列
 * （.photo-list 里那 6 条「一锅咕嘟暖锅 · Markus Winkler」之类的外链）
 * 整段删掉，其它内容——Pexels 许可说明、技术与 3D、音乐与音效、
 * 第三方服务、隐私与安全——一个字都不动。
 *
 * 为什么按结构删而不是按文字删：
 *   站点的弹窗结构是
 *     div.modal-layer[role=dialog][aria-label="关于与来源"]
 *       └ div.modal-card
 *           └ div.about-grid
 *               ├ div.about-block（技术…）
 *               ├ div.about-block  ← 真实美食图片
 *               │    ├ h3「真实美食图片」
 *               │    ├ p（许可证说明，保留）
 *               │    └ div.photo-list ← 这里就是要删的 6 条署名链接
 *               └ …
 *   所以直接摘掉 .photo-list；结构对不上时退回「按 pexels.com/photo 链接
 *   逐条摘掉所在的 li / 行」的兜底策略。
 *
 * 弹窗打开才渲染，关掉就卸载，因此挂了 MutationObserver 反复兜。
 * ============================================================ */
(function () {
  'use strict';

  if (window.__fdAboutCredits) { window.__fdAboutCredits.run(); return; }

  var VERSION = '1.1.0';
  var removedTotal = 0;

  function isAboutDialog(el) {
    var label = el.getAttribute('aria-label') || '';
    if (label.indexOf('关于与来源') !== -1) return true;
    var txt = el.textContent || '';
    return txt.indexOf('关于饭搭子罗盘') !== -1 || txt.indexOf('ABOUT & CREDITS') !== -1;
  }

  function dropEmpty(el) {
    if (!el || !el.parentNode) return;
    if (!el.textContent.trim() && !el.querySelector('img, svg, a, button, input')) {
      el.parentNode.removeChild(el);
    }
  }

  /* 保护判断：不要把「真实美食图片」这种带标题、带说明段落的整块删掉。
     只有纯链接容器（子元素全是链接）才允许整块移除。 */
  function isPureLinkBox(el) {
    if (!el || !el.children || !el.children.length) return false;
    if (el.querySelector('h1, h2, h3, h4, h5, h6, p')) return false;
    for (var i = 0; i < el.children.length; i++) {
      var c = el.children[i];
      if (c.tagName !== 'A' && !(c.tagName === 'LI' && c.querySelector('a'))) return false;
    }
    return true;
  }

  function purgeDialog(dlg) {
    var removed = 0;

    // 首选：整列署名清单
    var lists = dlg.querySelectorAll('.photo-list');
    for (var i = 0; i < lists.length; i++) {
      var list = lists[i];
      if (list.getAttribute('data-fd-dropped') === '1') continue;
      removed += Math.max(1, list.querySelectorAll('a').length);
      list.setAttribute('data-fd-dropped', '1');
      var parent = list.parentNode;
      parent && parent.removeChild(list);
      dropEmpty(parent);
    }

    // 兜底：还残留的 pexels 照片外链，逐条摘掉所在行
    var links = dlg.querySelectorAll('a[href*="pexels.com/photo"]');
    for (var k = 0; k < links.length; k++) {
      var a = links[k];
      var p = a.parentNode;
      if (!p) continue;
      var row = a.closest('li') || p;
      if (!row || !row.parentNode) continue;
      /* 若这一行/这一块还包着标题或说明段落，就只摘链接本身，
         绝不整块删（避免把「真实美食图片」的许可证说明一起干掉） */
      if (row.querySelector && (row.querySelector('h1, h2, h3, h4, h5, h6, p') || !isPureLinkBox(row))) {
        p.removeChild(a);
        dropEmpty(p);
        removed++;
        continue;
      }
      var holder = row.parentNode;
      row.parentNode.removeChild(row);
      removed++;
      dropEmpty(holder);
    }

    if (removed > 0) {
      removedTotal += removed;
      if (window.console) {
        console.info('[饭搭子] 已从「关于与来源」移除图片署名链接 ' + removed + ' 条');
      }
    }
  }

  function run() {
    var dlgList = document.querySelectorAll('[role="dialog"]');
    for (var i = 0; i < dlgList.length; i++) {
      if (isAboutDialog(dlgList[i])) purgeDialog(dlgList[i]);
    }
  }

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; run(); }, 100);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
    }
  });

  if (document.documentElement) {
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  window.addEventListener('load', run);
  window.addEventListener('hashchange', schedule);
  // 直接点「关于与来源」按钮时也能立刻生效
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.textContent && String(t.textContent).indexOf('关于与来源') !== -1) schedule();
  }, true);

  run();

  window.__fdAboutCredits = {
    version: VERSION,
    run: run,
    removed: function () { return removedTotal; }
  };

  if (window.console) console.info('[饭搭子] 关于页署名链接清理 v' + VERSION + ' 已载入');
})();
