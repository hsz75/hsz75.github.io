/* ============================================================
 * 饭搭子罗盘 · 移除 3D 展示入口 v1.0.0
 * ------------------------------------------------------------
 * 页面首屏菜品卡里有一组「3D 模型 / 真实图片」切换按钮。
 * 3D 造型是按菜品形态程序化生成的，和 AI 换上的菜对不上，
 * 所以这里把整组切换入口收起来，只保留实拍图。
 *
 * 做法：
 *   1. 注入一条样式，隐藏 .dish-view-switch；
 *   2. 如果当前正停在 3D 视图（卡里有 canvas），点一下「真实图片」切过去；
 *   3. 页面重渲染把模型渲染回来时，再切一次。
 *
 * 不碰图片、文字和价格，那部分由另外两个脚本负责。
 * 调试：window.__fdNo3D → { version, run() }
 * ============================================================ */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  if (window.__fdNo3D) return;

  var STYLE_ID = 'fd-no3d-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = '.dish-view-switch{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  }

  /* 停在 3D 时切回实拍图 */
  function toPhoto() {
    var card = document.querySelector('.product-card');
    if (!card || !card.querySelector('canvas')) return;
    var btns = card.querySelectorAll('.dish-view-switch button');
    for (var i = 0; i < btns.length; i++) {
      if (!/真实图片/.test(btns[i].textContent || '')) continue;
      var on = btns[i].classList.contains('active') || btns[i].getAttribute('aria-pressed') === 'true';
      if (!on) { try { btns[i].click(); } catch (e) {} }
      return;
    }
  }

  /* 工具栏里只有这组开关时，整条一起收掉，免得留一条空白 */
  function tidyBar() {
    var bars = document.querySelectorAll('.product-view-toolbar');
    for (var i = 0; i < bars.length; i++) {
      var kids = bars[i].children;
      var others = 0;
      for (var j = 0; j < kids.length; j++) {
        if (!/dish-view-switch/.test(String(kids[j].className))) others++;
      }
      if (!others) bars[i].style.display = 'none';
    }
  }

  function tick() {
    ensureStyle();
    toPhoto();
    tidyBar();
  }

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; tick(); }, 200);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
    }
  });

  function run() {
    tick();
    mo.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('load', schedule);
    window.addEventListener('hashchange', schedule);
    /* 模型渲染出来会比卡片刻晚一点，补两次 */
    setTimeout(toPhoto, 500);
    setTimeout(toPhoto, 1400);
  }

  window.__fdNo3D = { version: VERSION, run: tick };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(run, 400); });
  } else {
    setTimeout(run, 400);
  }

  if (window.console) console.info('[饭搭子·3D] v' + VERSION + ' 已收起模型切换入口');
})();
