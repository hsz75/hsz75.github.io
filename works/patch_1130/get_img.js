/* ============================================================
 * 饭搭子罗盘 · 菜品配图（按菜名实时联网取图）v2.0.0
 * ------------------------------------------------------------
 * 和上一版的区别：
 *   - 不再有「关键词规则表」，也不再内置任何离线照片；
 *   - 每张风味卡按它自己的菜名（优先英文名）去 Pexels 现搜一张图；
 *   - 图片和「摄影：xxx」在拿到结果之前，卡片图片区盖一层半透明加载遮挡；
 *   - 搜不到 / 超时 / 没网，就把遮挡撤掉、保持原图原署名，不制造裂图。
 *
 * 需要一次性配置 Pexels API Key（官方免费申请，无需信用卡）：
 *   方式一：控制台执行  localStorage.setItem('fd_pexels_key','你的KEY')  然后刷新
 *   方式二：访问站点时带上参数  ?fd_pexels=你的KEY  （脚本会自动存下来）
 *
 * 调试：window.__fdLive   → { version, run(), stats, setKey(k), clearCache() }
 * ============================================================ */
(function () {
  'use strict';

  var VERSION = '2.0.0';
  var API = 'https://api.pexels.com/v1/search';
  var LS_KEY = 'fd_pexels_key';
  var SS_CACHE = 'fd_live_cache_v1';

  if (window.__fdLive) {
    try { window.__fdLive.run(); } catch (e) {}
    return;
  }

  /* ---------- Key ---------- */
  function getKey() {
    try {
      var q = location.search || '';
      var m = q.match(/[?&](?:fd_pexels|pexels_key)=([^&#]+)/);
      if (m) {
        var v = decodeURIComponent(m[1]).trim();
        if (v) localStorage.setItem(LS_KEY, v);
      }
    } catch (e) {}
    try {
      return (window.FD_PEXELS_KEY || localStorage.getItem(LS_KEY) || '').trim();
    } catch (e) {
      return (window.FD_PEXELS_KEY || '').trim();
    }
  }

  /* ---------- 缓存（同一道菜不重复请求，也用来扛 React 重渲染） ---------- */
  var CACHE = {};
  try { CACHE = JSON.parse(sessionStorage.getItem(SS_CACHE) || '{}') || {}; } catch (e) { CACHE = {}; }

  function saveCache() {
    try { sessionStorage.setItem(SS_CACHE, JSON.stringify(CACHE)); } catch (e) {}
  }

  var stats = { cards: 0, applied: 0, failed: 0, requests: 0 };

  /* 取图失败的菜，记一笔，10 分钟内不再反复请求（否则会一直转圈重试） */
  var FAIL = {};
  try { FAIL = JSON.parse(sessionStorage.getItem('fd_live_fail_v1') || '{}') || {}; } catch (e) { FAIL = {}; }
  var FAIL_TTL = 10 * 60 * 1000;

  function markFail(sig) {
    FAIL[sig] = Date.now();
    try { sessionStorage.setItem('fd_live_fail_v1', JSON.stringify(FAIL)); } catch (e) {}
  }

  function isFailed(sig) {
    var t = FAIL[sig];
    return !!t && (Date.now() - t) < FAIL_TTL;
  }

  var usedIds = {};
  for (var k0 in CACHE) {
    if (CACHE[k0] && CACHE[k0].id) usedIds[CACHE[k0].id] = k0;
  }

  /* ---------- 样式：半透明遮挡 + 转圈 ---------- */
  var STYLE_ID = 'fd-live-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '.fd-shade{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;',
      'background:rgba(10,13,10,.46);-webkit-backdrop-filter:blur(1.5px);backdrop-filter:blur(1.5px);',
      'pointer-events:none;z-index:4;animation:fd-fade .18s ease-out}',
      '.fd-spin{width:26px;height:26px;border:2px solid rgba(255,255,255,.26);border-top-color:#cfeada;border-radius:50%;',
      'animation:fd-turn .8s linear infinite}',
      '.fd-tip{font-size:12px;letter-spacing:.02em;color:#e8efe9;text-shadow:0 1px 3px rgba(0,0,0,.65)}',
      '@keyframes fd-turn{to{transform:rotate(360deg)}}',
      '@keyframes fd-fade{from{opacity:0}to{opacity:1}}',
      '@media (prefers-reduced-motion: reduce){.fd-spin{animation-duration:2.4s}}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  function showShade(card, img) {
    var host = (img && img.parentElement) || card;
    if (!host) return null;
    var old = host.querySelector('.fd-shade');
    if (old) return old;
    try {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    } catch (e) {}
    var d = document.createElement('div');
    d.className = 'fd-shade';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<div class="fd-spin"></div><div class="fd-tip">正在按菜名找图…</div>';
    host.appendChild(d);
    return d;
  }

  function hideShade(img) {
    var host = img && img.parentElement;
    var old = host && host.querySelector('.fd-shade');
    if (old) old.parentNode.removeChild(old);
  }

  /* ---------- 卡片与菜名 ---------- */
  function collectCards() {
    var out = [];
    var links = document.querySelectorAll('a[href*="pexels.com/photo"], a[href*="pexels.com/photos"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var el = a.parentElement, step = 0, card = null;
      while (el && el !== document.body && step < 8) {
        if (el.querySelector && el.querySelector('img')) { card = el; break; }
        el = el.parentElement; step++;
      }
      if (!card) continue;
      var dup = false;
      for (var j = 0; j < out.length; j++) { if (out[j].card === card) { dup = true; break; } }
      if (dup) continue;
      out.push({ card: card, link: a, img: card.querySelector('img') });
    }
    return out;
  }

  function dishOf(card, img) {
    var h = card.querySelector('h1,h2,h3,h4,h5,h6');
    var name = (h ? h.textContent : (img && img.getAttribute('alt')) || '').trim();
    var en = '';
    var enEl = card.querySelector('[class*="english"]');
    if (enEl) en = (enEl.textContent || '').trim();
    if (!en) {
      var nodes = card.querySelectorAll('span, div, p');
      for (var i = 0; i < nodes.length; i++) {
        var t = (nodes[i].textContent || '').trim();
        if (t.length >= 4 && t.length <= 46 && /^[A-Z0-9][A-Z0-9\s,'&\/\-]*$/.test(t) && /[A-Z]{3}/.test(t)) { en = t; break; }
      }
    }
    return { name: name, en: en, sig: (name + '|' + en).toLowerCase() };
  }

  /* ---------- 署名 ---------- */
  function remember(link) {
    if (!link) return;
    if (link.getAttribute('data-fd-orig') === '1') return;
    link.setAttribute('data-fd-orig', '1');
    link.setAttribute('data-fd-href', link.getAttribute('href') || '');
    link.setAttribute('data-fd-text', (link.textContent || '').trim());
  }

  function paintLoading(link) {
    if (!link) return;
    remember(link);
    link.removeAttribute('href');
    link.style.opacity = '.65';
    link.textContent = '加载中…';
  }

  function restoreCredit(link) {
    if (!link) return;
    var t = link.getAttribute('data-fd-text');
    var h = link.getAttribute('data-fd-href');
    if (t) link.textContent = t;
    if (h) link.setAttribute('href', h);
    link.style.opacity = '';
  }

  function paintCredit(link, photo) {
    if (!link) return;
    remember(link);
    link.style.opacity = '';
    if (photo.page) link.setAttribute('href', photo.page);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noreferrer');
    if (photo.by) link.textContent = photo.by;
    link.setAttribute('title', '照片来源：Pexels · ' + (photo.by || ''));
  }

  /* ---------- 联网检索 ---------- */
  function fetchJson(url) {
    var key = getKey();
    var opt = { headers: { Authorization: key } };
    var ctrl = window.AbortController ? new AbortController() : null;
    if (ctrl) opt.signal = ctrl.signal;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, 12000);
    stats.requests++;
    return fetch(url, opt).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  function pickPhoto(list, sig) {
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p || !p.src) continue;
      var url = p.src.large2x || p.src.large || p.src.original;
      if (!url) continue;
      var owner = usedIds[p.id];
      if (owner && owner !== sig) continue;
      return { id: p.id, url: url, by: p.photographer || 'Pexels', page: p.url || ('https://www.pexels.com/photo/' + p.id + '/') };
    }
    return null;
  }

  function queryOne(q) {
    var url = API + '?query=' + encodeURIComponent(q) + '&per_page=12&orientation=landscape';
    return fetchJson(url).then(function (j) { return (j && j.photos) || []; });
  }

  /* 先用英文名搜（命中率高），没有再退回中文名 */
  function search(dish) {
    var qs = [];
    if (dish.en) qs.push(dish.en);
    if (dish.name && dish.name !== dish.en) qs.push(dish.name);
    if (!qs.length) return Promise.resolve(null);

    function step(i) {
      if (i >= qs.length) return Promise.resolve(null);
      return queryOne(qs[i]).then(function (list) {
        var hit = pickPhoto(list, dish.sig);
        return hit || step(i + 1);
      }, function () { return step(i + 1); });
    }
    return step(0);
  }

  /* ---------- 主流程 ---------- */
  function pass() {
    ensureStyle();
    var list = collectCards();
    stats.cards = list.length;

    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var img = it.img;
      if (!img) continue;
      var dish = dishOf(it.card, img);
      var cached = CACHE[dish.sig];

      // 已经有结果：直接对齐（React 重渲染把 src / 署名写回去时靠这里救）
      if (cached && cached.url) {
        hideShade(img);
        if (img.getAttribute('src') !== cached.url) {
          img.removeAttribute('srcset');
          img.setAttribute('src', cached.url);
          img.style.objectFit = 'cover';
        }
        paintCredit(it.link, cached);
        continue;
      }

      if (!getKey()) { noKeyOnce(); continue; }

      // 这道菜刚刚搜过、没搜到：别转圈，保持原图原署名
      if (isFailed(dish.sig)) {
        hideShade(img);
        if (img.getAttribute('data-fd-state') === 'loading') {
          img.removeAttribute('data-fd-state');
          restoreCredit(it.link);
        }
        continue;
      }

      // 正在请求同一道菜：别重复发
      if (img.getAttribute('data-fd-state') === 'loading' && img.getAttribute('data-fd-sig') === dish.sig) continue;

      img.setAttribute('data-fd-state', 'loading');
      img.setAttribute('data-fd-sig', dish.sig);
      showShade(it.card, img);
      paintLoading(it.link);

      (function (item, d, image) {
        search(d).then(function (res) {
          if (!res) {
            image.removeAttribute('data-fd-state');
            hideShade(image);
            restoreCredit(item.link);
            markFail(d.sig);
            stats.failed++;
            return;
          }
          var pre = new Image();
          pre.onload = function () {
            usedIds[res.id] = d.sig;
            CACHE[d.sig] = res;
            saveCache();
            image.removeAttribute('srcset');
            image.setAttribute('src', res.url);
            image.style.objectFit = 'cover';
            image.setAttribute('data-fd-state', 'done');
            paintCredit(item.link, res);
            hideShade(image);
            stats.applied++;
          };
          pre.onerror = function () {
            image.removeAttribute('data-fd-state');
            hideShade(image);
            restoreCredit(item.link);
            markFail(d.sig);
            stats.failed++;
          };
          pre.src = res.url;
        }, function () {
          image.removeAttribute('data-fd-state');
          hideShade(image);
          restoreCredit(item.link);
          markFail(d.sig);
          stats.failed++;
        });
      })(it, dish, img);
    }
  }

  var warned = false;
  function noKeyOnce() {
    if (warned) return;
    warned = true;
    if (window.console) {
      console.warn('[饭搭子·配图] 还没有配置 Pexels API Key，图片暂不替换。\n' +
        '配置方法：控制台执行 localStorage.setItem("fd_pexels_key","你的KEY") 后刷新；\n' +
        '或访问 站点/?fd_pexels=你的KEY 一次即可。');
    }
  }

  /* ---------- 跟随 React 重渲染 ---------- */
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; pass(); }, 150);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
      if (muts[i].type === 'attributes') { schedule(); return; }
    }
  });

  if (document.documentElement) {
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src']
    });
  }
  window.addEventListener('load', schedule);
  window.addEventListener('hashchange', schedule);

  window.__fdLive = {
    version: VERSION,
    run: pass,
    stats: stats,
    setKey: function (k) {
      try { localStorage.setItem(LS_KEY, String(k || '').trim()); } catch (e) {}
      pass();
    },
    clearCache: function () {
      CACHE = {};
      usedIds = {};
      try { sessionStorage.removeItem(SS_CACHE); } catch (e) {}
    }
  };

  pass();

  if (window.console) {
    console.info('[饭搭子·配图] v' + VERSION + ' 已载入（按菜名实时联网取图' + (getKey() ? '，Key 已配置' : '，等待配置 Key') + '）');
  }
})();
