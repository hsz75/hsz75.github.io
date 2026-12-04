/* ============================================================
 * 饭搭子罗盘 · 菜品配图（三级回落取图）v3.1.0
 * ------------------------------------------------------------
 * 每张风味卡按菜名依次尝试三条路，拿到结果就替换图片和署名：
 *
 *   ① 官方 API（配了 Pexels Key 才走）
 *      GET https://api.pexels.com/v1/search
 *
 *   ② 模拟浏览器请求（不需要 Key）
 *      - 直连 Pexels 站内检索接口（v3 JSON）；
 *      - 直连被 CORS / 反爬拦住时，经公共 CORS 代理再试同一接口；
 *      - 还不行就抓 Pexels 搜索页 HTML，正则兜底解析图片与作者。
 *
 *   ③ 页面 DOM 兜底（前两级都失败时）
 *      直接从当前卡片读取已有图片地址和「摄影：xxx」署名写回，
 *      保持原图原署名，保证不会出现裂图或空署名。
 *
 * 加载未完成时，图片区盖半透明遮挡 + 转圈；结果预载成功才换图。
 *
 * 可选 Key 配置（不配也能跑，只是走不到第①级）：
 *   控制台  localStorage.setItem('fd_pexels_key','你的KEY') 后刷新
 *   或访问  站点/?fd_pexels=你的KEY
 *
 * 调试：window.__fdLive → { version, run(), stats, setKey(k), clearCache() }
 * ============================================================ */
(function () {
  'use strict';

  var VERSION = '3.1.0';
  var API = 'https://api.pexels.com/v1/search';
  var WEB_API = 'https://www.pexels.com/en-us/api/v3/search/photos';
  var WEB_PAGE = 'https://www.pexels.com/search/';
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

  var stats = { cards: 0, applied: 0, viaApi: 0, viaWeb: 0, viaDom: 0, failed: 0, requests: 0 };

  /* 取图失败的菜，记一笔，10 分钟内不再反复请求 */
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

  /* 联网取图整体不可用（被跨域策略挡死）时，短时间内不再逐卡撞墙 */
  var WEB_DOWN = 0;
  var WEB_DOWN_TTL = 5 * 60 * 1000;
  function webDown() { return !!WEB_DOWN && (Date.now() - WEB_DOWN) < WEB_DOWN_TTL; }
  function markWebDown() { WEB_DOWN = Date.now(); }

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
      '@media (prefers-reduced-motion: reduce){.fd-spin{animation-duration:2.4s}}',

      /* 取不到外部图时的角标 */
      '.fd-note{position:absolute;right:8px;bottom:8px;padding:3px 8px;border-radius:999px;font-size:11px;',
      'background:rgba(12,16,13,.74);color:#e3ece6;z-index:5;letter-spacing:.01em;cursor:pointer;',
      'transition:background .15s ease}',
      '.fd-note:hover{background:rgba(20,28,22,.92)}',

      /* 底部一次性配置条 */
      '.fd-keybar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99999;display:flex;',
      'align-items:center;gap:10px;flex-wrap:wrap;max-width:min(700px,94vw);padding:12px 14px;border-radius:14px;',
      'background:rgba(22,28,24,.97);color:#e8efe9;border:1px solid rgba(255,255,255,.14);',
      'box-shadow:0 12px 34px rgba(0,0,0,.45);font-size:12.5px;line-height:1.55;animation:fd-fade .2s ease-out}',
      '.fd-kb-txt{flex:1 1 240px;min-width:190px}',
      '.fd-kb-txt b{font-size:13px}',
      '.fd-kb-txt span{opacity:.76}',
      '.fd-kb-inp{flex:0 0 170px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,.18);',
      'background:rgba(0,0,0,.35);color:#e8efe9;font-size:12px;outline:none}',
      '.fd-kb-ok{flex:0 0 auto;padding:7px 11px;border-radius:8px;border:0;background:#6fae8b;color:#0f1511;',
      'font-weight:600;font-size:12px;cursor:pointer}',
      '.fd-kb-x{flex:0 0 auto;width:24px;height:24px;border-radius:50%;border:0;background:rgba(255,255,255,.12);',
      'color:#cfdcd2;font-size:15px;line-height:1;cursor:pointer}',
      '@media (max-width:620px){.fd-kb-inp{flex:1 1 100%}}'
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

  /* ---------- 取不到外部图时的提示 ---------- */
  function noteOffline(img, hasKey) {
    var host = img && img.parentElement;
    if (!host) return;
    var old = host.querySelector('.fd-note');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.className = 'fd-note';
    d.textContent = hasKey ? '图源无响应 · 点此重试' : '未接入图源 · 点此配置';
    d.addEventListener('click', function () {
      if (!getKey()) { keyBarOnce(); return; }
      FAIL = {};
      WEB_DOWN = 0;
      try { sessionStorage.removeItem('fd_live_fail_v1'); } catch (e) {}
      clearNotes();
      clearStates();
      pass();
    });
    host.appendChild(d);
  }

  function clearNotes() {
    var list = document.querySelectorAll('.fd-note');
    for (var i = 0; i < list.length; i++) list[i].parentNode.removeChild(list[i]);
    var bar = document.getElementById('fd-keybar');
    if (bar) bar.parentNode.removeChild(bar);
  }

  function clearStates() {
    var imgs = document.querySelectorAll('img[data-fd-state]');
    for (var i = 0; i < imgs.length; i++) {
      imgs[i].removeAttribute('data-fd-state');
      imgs[i].removeAttribute('data-fd-sig');
    }
  }

  /* 底部配置条：只在需要时出现一次，保存 Key 后立即重跑 */
  function keyBarOnce() {
    if (document.getElementById('fd-keybar')) return;
    var bar = document.createElement('div');
    bar.id = 'fd-keybar';
    bar.className = 'fd-keybar';
    bar.innerHTML =
      '<div class="fd-kb-txt"><b>菜品配图未生效</b><br>' +
      '<span>浏览器禁止跨域直连图库，所以只能保留原图。填一个免费 Pexels API Key 即可按菜名换图。</span></div>' +
      '<input class="fd-kb-inp" type="text" placeholder="粘贴 Pexels API Key" autocomplete="off" spellcheck="false">' +
      '<button class="fd-kb-ok" type="button">保存并换图</button>' +
      '<button class="fd-kb-x" type="button" aria-label="关闭">×</button>';
    document.body.appendChild(bar);

    var inp = bar.querySelector('.fd-kb-inp');
    bar.querySelector('.fd-kb-x').addEventListener('click', function () {
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });
    bar.querySelector('.fd-kb-ok').addEventListener('click', function () {
      var v = (inp.value || '').trim();
      if (!v) { inp.focus(); return; }
      try { localStorage.setItem(LS_KEY, v); } catch (e) {}
      CACHE = {};
      usedIds = {};
      FAIL = {};
      WEB_DOWN = 0;
      try {
        sessionStorage.removeItem(SS_CACHE);
        sessionStorage.removeItem('fd_live_fail_v1');
      } catch (e) {}
      clearNotes();
      clearStates();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
      pass();
      if (window.console) console.info('[饭搭子·配图] Key 已保存，开始按菜名重新取图');
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') bar.querySelector('.fd-kb-ok').click();
    });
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

  /* ---------- 网络请求 ---------- */
  function fetchText(url, withAuth, timeoutMs) {
    var opt = { headers: { Accept: 'application/json, text/html, */*', 'Accept-Language': 'en-US,en;q=0.9' } };
    if (withAuth) {
      var key = getKey();
      if (key) opt.headers.Authorization = key;
    }
    var ctrl = window.AbortController ? new AbortController() : null;
    if (ctrl) opt.signal = ctrl.signal;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, timeoutMs || 12000);
    stats.requests++;
    return fetch(url, opt).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  function toJson(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  /* 公共 CORS 代理：直连被拦时依次尝试 */
  var PROXIES = [
    function (t) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(t); },
    function (t) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(t); }
  ];

  /* ---------- 结果归一化 ---------- */
  function pickPhoto(list, sig, via) {
    if (!list || !list.length) return null;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p) continue;
      var src = p.src || p.image || {};
      var url = src.large2x || src.large || src.original || p.url_image || p.image_url;
      if (!url) continue;
      var id = p.id || p.photo_id || String(i);
      var owner = usedIds[id];
      if (owner && owner !== sig) continue;

      var by = p.photographer;
      if (by && typeof by === 'object') { by = by.name || (by.user && by.user.name) || ''; }
      if (!by) {
        var u = p.user || p.author;
        if (u) by = u.name || '';
      }
      by = by || 'Pexels';
      var page = p.url || p.link || ('https://www.pexels.com/photo/' + id + '/');
      if (p.photographer_url) page = p.photographer_url;

      return { id: id, url: url, by: by, page: page, via: via };
    }
    return null;
  }

  function listFromJson(j) {
    if (!j) return [];
    return j.photos || j.data || j.results || j.records || [];
  }

  /* ---------- 第①级：官方 API ---------- */
  function apiQuery(q) {
    var url = API + '?query=' + encodeURIComponent(q) + '&per_page=12&orientation=landscape';
    return fetchText(url, true).then(toJson).then(function (j) {
      return listFromJson(j);
    });
  }

  function apiSearch(dish) {
    var qs = buildQueries(dish);
    function step(i) {
      if (i >= qs.length) return Promise.resolve(null);
      return apiQuery(qs[i]).then(function (list) {
        var hit = pickPhoto(list, dish.sig, 'api');
        return hit || step(i + 1);
      }, function () { return step(i + 1); });
    }
    return step(0);
  }

  /* ---------- 第②级：模拟浏览器请求（免 Key） ---------- */
  function webTarget(q, asJson) {
    if (asJson) return WEB_API + '?query=' + encodeURIComponent(q) + '&per_page=12&orientation=landscape';
    return WEB_PAGE + encodeURIComponent(q) + '/';
  }

  function webJsonQuery(q) {
    var direct = webTarget(q, true);
    var attempts = [direct];
    for (var i = 0; i < PROXIES.length; i++) attempts.push(PROXIES[i](direct));

    return raceParse(attempts, function (text) {
      var j = toJson(text);
      if (!j) return null;
      var list = listFromJson(j);
      return list.length ? list : null;
    });
  }

  /* HTML 兜底：从搜索页源码里正则抠图片 CDN 地址和作者 */
  function webHtmlQuery(q) {
    var direct = webTarget(q, false);
    var attempts = [direct];
    for (var i = 0; i < PROXIES.length; i++) attempts.push(PROXIES[i](direct));

    return raceParse(attempts, function (text) {
      if (!text) return null;
      var out = [], seen = {};
      var re = /https:\/\/images\.pexels\.com\/photos\/(\d+)\/[^"'\\\s)]+/g;
      var m;
      while ((m = re.exec(text)) && out.length < 12) {
        var id = m[1], u = m[0];
        if (seen[id]) continue;
        seen[id] = 1;
        var byMatch = new RegExp('"photographer"\\s*:\\s*\\{?"?name"?\\s*:\\s*"([^"]+)"').exec(text);
        var userMatch = new RegExp('"user"\\s*:\\s*\\{?"?name"?\\s*:\\s*"([^"]+)"').exec(text);
        out.push({
          id: id,
          src: { large: u },
          photographer: (byMatch && byMatch[1]) || (userMatch && userMatch[1]) || 'Pexels',
          link: 'https://www.pexels.com/photo/' + id + '/'
        });
      }
      return out.length ? out : null;
    });
  }

  /* 直连与各代理并行，谁先解析出有效结果就用谁 */
  function raceParse(urls, parse) {
    return new Promise(function (resolve) {
      var left = urls.length, settled = false;
      if (!left) return resolve(null);
      urls.forEach(function (u) {
        fetchText(u, false, 5000).then(function (txt) {
          if (settled) return;
          var r = null;
          try { r = parse(txt); } catch (e) { r = null; }
          if (r) { settled = true; resolve(r); }
          else if (--left === 0) { settled = true; resolve(null); }
        }, function () {
          if (--left === 0 && !settled) { settled = true; resolve(null); }
        });
      });
    });
  }

  function webSearch(dish) {
    if (webDown()) return Promise.resolve(null);
    var qs = buildQueries(dish);
    function step(i) {
      if (i >= qs.length) return Promise.resolve(null);
      var q = qs[i];
      return webJsonQuery(q).then(function (list) {
        var hit = pickPhoto(list, dish.sig, 'web');
        if (hit) return hit;
        return webHtmlQuery(q).then(function (list2) {
          return pickPhoto(list2, dish.sig, 'web') || step(i + 1);
        });
      }, function () { return step(i + 1); });
    }
    return step(0).then(function (r) {
      // 这一轮彻底拿不到：短时间内的其他卡不再重复撞墙，直接走兜底
      if (!r) markWebDown();
      return r;
    });
  }

  function buildQueries(dish) {
    var qs = [];
    if (dish.en) qs.push(dish.en);
    if (dish.name && dish.name !== dish.en) qs.push(dish.name);
    return qs;
  }

  /* ---------- 第③级：DOM 兜底（原图 + 原署名） ---------- */
  function domFallback(img, link) {
    var url = img && (img.getAttribute('src') || '');
    if (!url) return null;
    return {
      id: 'dom',
      url: url,
      by: link ? (link.getAttribute('data-fd-text') || link.textContent || '').trim() : '',
      page: link ? (link.getAttribute('data-fd-href') || link.getAttribute('href') || '') : '',
      via: 'dom'
    };
  }

  /* ---------- 三级回落 ---------- */
  function resolve(dish, img, link) {
    var p = Promise.resolve(null);
    if (getKey()) p = p.then(function (hit) { return hit || apiSearch(dish); });
    p = p.then(function (hit) { return hit || webSearch(dish); });
    p = p.then(function (hit) { return hit || domFallback(img, link); });
    return p;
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

      // 已有结果：直接对齐（React 重渲染把 src / 署名写回去时靠这里救）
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

      // 这道菜刚刚搜过、没搜到：别转圈，保持原图原署名
      if (isFailed(dish.sig)) {
        hideShade(img);
        if (img.getAttribute('data-fd-state') === 'loading') {
          img.removeAttribute('data-fd-state');
          restoreCredit(it.link);
        }
        continue;
      }

      // 已经处理完的卡：观察者重复触发时不再拉起新一轮
      if (img.getAttribute('data-fd-state') === 'done') continue;

      // 正在请求同一道菜：别重复发
      if (img.getAttribute('data-fd-state') === 'loading' && img.getAttribute('data-fd-sig') === dish.sig) continue;

      img.setAttribute('data-fd-state', 'loading');
      img.setAttribute('data-fd-sig', dish.sig);
      showShade(it.card, img);
      paintLoading(it.link);

      (function (item, d, image) {
        resolve(d, image, item.link).then(function (res) {
          // 三级都没拿到外部图：撤遮罩、保留原图原署名，并明确告诉用户原因
          if (!res || res.via === 'dom') {
            image.removeAttribute('data-fd-state');
            hideShade(image);
            restoreCredit(item.link);
            markFail(d.sig);
            stats.viaDom++;
            noteOffline(image, !!getKey());
            if (!getKey()) keyBarOnce();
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
            if (res.via === 'api') stats.viaApi++; else stats.viaWeb++;
            hideShade(image);
            var host = image.parentElement;
            var note = host && host.querySelector('.fd-note');
            if (note) note.parentNode.removeChild(note);
            stats.applied++;
          };
          pre.onerror = function () {
            image.removeAttribute('data-fd-state');
            hideShade(image);
            restoreCredit(item.link);
            markFail(d.sig);
            stats.failed++;
            noteOffline(image, !!getKey());
          };
          pre.src = res.url;
        }, function () {
          image.removeAttribute('data-fd-state');
          hideShade(image);
          restoreCredit(item.link);
          markFail(d.sig);
          stats.failed++;
          noteOffline(image, !!getKey());
        });
      })(it, dish, img);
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
    console.info('[饭搭子·配图] v' + VERSION + ' 已载入（三级回落：API → 模拟浏览器请求 → DOM 兜底' +
      (getKey() ? '，Key 已配置' : '，未配置 Key') + '）');
  }
})();
