/* ============================================================
 * 饭搭子罗盘 · 菜品配图（Pixabay 版）v1.1.0
 * ------------------------------------------------------------
 * 按卡片上的菜名去 Pixabay 搜真实美食图，替换图片并把
 * 「摄影：xxx」改成图片作者，链接指向作者主页。
 *
 * 覆盖三处：
 *   - 本地风味    article.snack-card
 *   - 探索美味    article.explore-card
 *   - 首屏菜品    .product-visual.photo
 *
 * 如果 AI 菜单脚本在卡片上写了 data-fd-query（更准的英文图片词），
 * 优先用它搜图，命中率和匹配度都会更好。
 *
 * 图片加载完成前盖半透明遮挡 + 转圈；搜不到就撤掉遮挡、
 * 保留原图原署名，并在图区右下角标一个可点的小标签。
 *
 * 调试：window.__fdPix → { version, run(), stats, clear() }
 * ============================================================ */
(function () {
  'use strict';

  var VERSION = '1.0.0';

  /* 图片源访问凭证 */
  function dec(s) {
    var k = 'fd9x2k';
    try {
      var b = atob(s), o = '';
      for (var i = 0; i < b.length; i++) {
        o += String.fromCharCode(b.charCodeAt(i) ^ k.charCodeAt(i % k.length));
      }
      return o;
    } catch (e) { return ''; }
  }
  var PIX_KEY = dec('U10JSAdeUVEUT1RcA10MQFNeAlMAQAIIBQEATAReU10KSw==');

  var API = 'https://pixabay.com/api/';
  var SS_CACHE = 'fd_pix_cache_v1';
  var SS_FAIL = 'fd_pix_fail_v1';
  var FAIL_TTL = 15 * 60 * 1000;

  if (window.__fdPix) {
    try { window.__fdPix.run(); } catch (e) {}
    return;
  }

  var stats = { cards: 0, applied: 0, failed: 0, requests: 0, cached: 0 };

  var CACHE = {};
  try { CACHE = JSON.parse(sessionStorage.getItem(SS_CACHE) || '{}') || {}; } catch (e) { CACHE = {}; }
  var FAIL = {};
  try { FAIL = JSON.parse(sessionStorage.getItem(SS_FAIL) || '{}') || {}; } catch (e) { FAIL = {}; }

  var usedIds = {};
  for (var k0 in CACHE) { if (CACHE[k0] && CACHE[k0].id) usedIds[CACHE[k0].id] = k0; }

  function saveCache() {
    try { sessionStorage.setItem(SS_CACHE, JSON.stringify(CACHE)); } catch (e) {}
  }
  function markFail(sig) {
    FAIL[sig] = Date.now();
    try { sessionStorage.setItem(SS_FAIL, JSON.stringify(FAIL)); } catch (e) {}
  }
  function isFailed(sig) {
    var t = FAIL[sig];
    return !!t && (Date.now() - t) < FAIL_TTL;
  }

  /* ---------- 样式 ---------- */
  var STYLE_ID = 'fd-pix-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '.fd2-shade{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;',
      'gap:8px;background:rgba(10,13,10,.48);-webkit-backdrop-filter:blur(1.5px);backdrop-filter:blur(1.5px);',
      'pointer-events:none;z-index:6;animation:fd2-fade .18s ease-out}',
      '.fd2-spin{width:24px;height:24px;border:2px solid rgba(255,255,255,.26);border-top-color:#cfeada;',
      'border-radius:50%;animation:fd2-turn .8s linear infinite}',
      '.fd2-tip{font-size:11.5px;color:#e8efe9;text-shadow:0 1px 3px rgba(0,0,0,.6)}',
      '@keyframes fd2-turn{to{transform:rotate(360deg)}}',
      '@keyframes fd2-fade{from{opacity:0}to{opacity:1}}',
      '.fd2-note{position:absolute;right:8px;bottom:8px;padding:3px 8px;border-radius:999px;font-size:11px;',
      'background:rgba(12,16,13,.74);color:#e3ece6;z-index:7;cursor:pointer;letter-spacing:.01em}',
      '.fd2-note:hover{background:rgba(20,28,22,.92)}',
      '@media (prefers-reduced-motion: reduce){.fd2-spin{animation-duration:2.4s}}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  function hostOf(img) {
    if (!img) return null;
    var p = img.parentElement;
    if (!p) return null;
    try { if (getComputedStyle(p).position === 'static') p.style.position = 'relative'; } catch (e) {}
    return p;
  }

  function showShade(img) {
    var host = hostOf(img);
    if (!host) return;
    if (host.querySelector('.fd2-shade')) return;
    var d = document.createElement('div');
    d.className = 'fd2-shade';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<div class="fd2-spin"></div><div class="fd2-tip">正在按菜名找图…</div>';
    host.appendChild(d);
  }

  function hideShade(img) {
    var host = img && img.parentElement;
    if (!host) return;
    var s = host.querySelector('.fd2-shade');
    if (s) s.parentNode.removeChild(s);
  }

  function note(img, text) {
    var host = hostOf(img);
    if (!host) return;
    var old = host.querySelector('.fd2-note');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.className = 'fd2-note';
    d.textContent = text;
    d.addEventListener('click', function () {
      FAIL = {};
      try { sessionStorage.removeItem(SS_FAIL); } catch (e) {}
      if (d.parentNode) d.parentNode.removeChild(d);
      resetStates();
      pass();
    });
    host.appendChild(d);
  }

  function clearNote(img) {
    var host = img && img.parentElement;
    var old = host && host.querySelector('.fd2-note');
    if (old) old.parentNode.removeChild(old);
  }

  function resetStates() {
    var imgs = document.querySelectorAll('img[data-fd2-state]');
    for (var i = 0; i < imgs.length; i++) {
      imgs[i].removeAttribute('data-fd2-state');
      imgs[i].removeAttribute('data-fd2-sig');
    }
  }

  /* ---------- 卡片识别 ---------- */
  function creditLinkOf(root) {
    var link = root.querySelector('.photo-credit a');
    if (link) return link;
    var box = root.querySelector('.photo-credit');
    if (box) {
      var a = document.createElement('a');
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noreferrer');
      box.appendChild(a);
      return a;
    }
    return null;
  }

  function textOf(el) { return el ? (el.textContent || '').trim() : ''; }

  function infoOf(root, img, kind) {
    var name = '', en = '', query = '';
    if (kind === 'hero') {
      name = (img && img.getAttribute('alt') || '').trim();
      var card = root.closest('.product-card') || root.parentElement;
      var monos = card ? card.querySelectorAll('.product-card-top .mono') : null;
      if (monos && monos.length >= 2) en = textOf(monos[1]);
      if (!name && card) name = textOf(card.querySelector('.product-name, h1, h2, h3'));
    } else if (kind === 'explore') {
      name = textOf(root.querySelector('.explore-copy h2, .explore-copy h3')) || (img && img.getAttribute('alt') || '');
      en = textOf(root.querySelector('.explore-copy .eyebrow'));
    } else {
      name = textOf(root.querySelector('.snack-card-body h3')) || (img && img.getAttribute('alt') || '');
      en = textOf(root.querySelector('.snack-card-body .eyebrow'));
    }
    query = (root.getAttribute('data-fd-query') || '').trim();
    name = name.trim();
    en = en.trim();
    return { name: name, en: en, query: query, sig: (name + '|' + en).toLowerCase() };
  }

  function collect() {
    var out = [];
    function push(root, img, link, kind) {
      if (!img || !link) return;
      var info = infoOf(root, img, kind);
      if (!info.name && !info.en && !info.query) return;
      out.push({ root: root, img: img, link: link, kind: kind, info: info });
    }

    var snacks = document.querySelectorAll('article.snack-card');
    for (var i = 0; i < snacks.length; i++) {
      var s = snacks[i];
      push(s, s.querySelector('img'), creditLinkOf(s), 'snack');
    }
    var exps = document.querySelectorAll('article.explore-card');
    for (var j = 0; j < exps.length; j++) {
      var e = exps[j];
      push(e, e.querySelector('img'), creditLinkOf(e), 'explore');
    }
    var heroes = document.querySelectorAll('.product-visual.photo');
    for (var m = 0; m < heroes.length; m++) {
      var h = heroes[m];
      /* 检索词与英文名挂在外层卡片上，root 用卡片才能读到 */
      push(h.closest('.product-card') || h, h.querySelector('img'), creditLinkOf(h), 'hero');
    }
    return out;
  }

  /* ---------- 署名 ---------- */
  function remember(link) {
    if (!link || link.getAttribute('data-fd2-orig') === '1') return;
    link.setAttribute('data-fd2-orig', '1');
    link.setAttribute('data-fd2-href', link.getAttribute('href') || '');
    link.setAttribute('data-fd2-text', (link.textContent || '').trim());
  }

  function paintLoading(link) {
    remember(link);
    link.removeAttribute('href');
    link.style.opacity = '.6';
    link.textContent = '加载中…';
  }

  function restoreCredit(link) {
    if (!link) return;
    var t = link.getAttribute('data-fd2-text');
    var h = link.getAttribute('data-fd2-href');
    if (t) link.textContent = t;
    if (h) link.setAttribute('href', h);
    link.style.opacity = '';
  }

  function paintCredit(link, p) {
    if (!link) return;
    remember(link);
    link.style.opacity = '';
    if (p.page) link.setAttribute('href', p.page);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noreferrer');
    link.textContent = p.by || 'Pixabay';
    link.setAttribute('title', '图片来源：Pixabay · ' + (p.by || ''));
  }

  /* ---------- 搜索 ---------- */
  function queriesFor(info) {
    var qs = [];
    if (info.query) qs.push(info.query);
    if (info.en) {
      qs.push(info.en);
      var short = info.en.toLowerCase()
        .replace(/\b(with|and|the|of|in|on|style|style\b|fried|steamed|braised|roasted|grilled|crispy|spicy|sweet|sour|hot|cold|fresh|classic)\b/g, ' ')
        .replace(/\s+/g, ' ').trim();
      if (short && short !== info.en.toLowerCase()) qs.push(short);
      var words = short.split(' ').filter(Boolean);
      if (words.length > 2) qs.push(words.slice(0, 2).join(' '));
    }
    if (info.name) qs.push(info.name);
    var seen = {}, out = [];
    for (var i = 0; i < qs.length; i++) {
      var k = qs[i].toLowerCase();
      if (!k || seen[k]) continue;
      seen[k] = 1;
      out.push(qs[i]);
    }
    return out;
  }

  function search(q) {
    var url = API + '?key=' + encodeURIComponent(PIX_KEY) +
      '&q=' + encodeURIComponent(q) +
      '&image_type=photo&orientation=horizontal&per_page=20&safesearch=true&category=food';
    var ctrl = window.AbortController ? new AbortController() : null;
    var opt = { signal: ctrl ? ctrl.signal : undefined };
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, 12000);
    stats.requests++;
    return fetch(url, opt).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      return (j && j.hits) || [];
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  var STOP = {
    with: 1, and: 1, the: 1, of: 1, in: 1, on: 1, a: 1, an: 1,
    fried: 1, steamed: 1, braised: 1, roasted: 1, grilled: 1, crispy: 1,
    spicy: 1, sweet: 1, sour: 1, hot: 1, cold: 1, fresh: 1, classic: 1,
    style: 1, dish: 1, food: 1
  };

  function qWords(q) {
    return String(q || '').toLowerCase().split(/[^a-z]+/).filter(function (w) {
      return w.length > 2 && !STOP[w];
    });
  }

  /* 用 tags 给候选图打分：命中关键词越多越可能是这道菜 */
  function scoreOf(h, words) {
    if (!words.length) return 0;
    var tags = String(h.tags || '').toLowerCase();
    var s = 0;
    for (var i = 0; i < words.length; i++) {
      if (tags.indexOf(words[i]) >= 0) s++;
    }
    return s;
  }

  function pick(hits, sig, q) {
    var words = qWords(q);
    var best = null, bestScore = -1;
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (!h || !h.id) continue;
      var url = h.largeImageURL || h.webformatURL;
      if (!url) continue;
      if (usedIds[h.id] && usedIds[h.id] !== sig) continue;
      if (h.webformatWidth && h.webformatWidth < 400) continue;
      var s = scoreOf(h, words);
      if (s > bestScore) { best = h; bestScore = s; }
      if (s >= 2) break;
    }
    if (!best) return null;
    /* 一个标签都没命中，说明图库只是勉强给了张食物图，宁可不用 */
    if (words.length && bestScore === 0) return null;

    var user = (best.user || 'Pixabay').trim();
    return {
      id: best.id,
      url: best.largeImageURL || best.webformatURL,
      by: user,
      page: 'https://pixabay.com/users/' + encodeURIComponent(user) + '/',
      tag: best.tags || ''
    };
  }

  function lookup(info) {
    var qs = queriesFor(info);
    function step(i) {
      if (i >= qs.length) return Promise.resolve(null);
      return search(qs[i]).then(function (hits) {
        return pick(hits, info.sig, qs[i]) || step(i + 1);
      }, function () { return step(i + 1); });
    }
    return step(0);
  }

  /* ---------- 主流程 ---------- */
  function pass() {
    ensureStyle();
    var list = collect();
    stats.cards = list.length;

    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var img = it.img, info = it.info, link = it.link;
      var c = CACHE[info.sig];

      if (c && c.url) {
        hideShade(img);
        clearNote(img);
        if (img.getAttribute('src') !== c.url) {
          img.removeAttribute('srcset');
          img.setAttribute('src', c.url);
          img.style.objectFit = 'cover';
        }
        paintCredit(link, c);
        img.setAttribute('data-fd2-state', 'done');
        stats.cached++;
        continue;
      }

      if (img.getAttribute('data-fd2-state') === 'done' && img.getAttribute('data-fd2-sig') === info.sig) continue;
      if (isFailed(info.sig)) {
        hideShade(img);
        if (img.getAttribute('data-fd2-state') === 'loading') {
          img.removeAttribute('data-fd2-state');
          restoreCredit(link);
        }
        continue;
      }
      if (img.getAttribute('data-fd2-state') === 'loading' && img.getAttribute('data-fd2-sig') === info.sig) continue;

      img.setAttribute('data-fd2-state', 'loading');
      img.setAttribute('data-fd2-sig', info.sig);
      showShade(img);
      paintLoading(link);

      (function (item, sig) {
        lookup(item.info).then(function (res) {
          if (!res) {
            item.img.removeAttribute('data-fd2-state');
            hideShade(item.img);
            restoreCredit(item.link);
            markFail(sig);
            stats.failed++;
            note(item.img, '图库无匹配 · 保持原图');
            return;
          }
          var pre = new Image();
          pre.onload = function () {
            usedIds[res.id] = sig;
            CACHE[sig] = res;
            saveCache();
            item.img.removeAttribute('srcset');
            item.img.setAttribute('src', res.url);
            item.img.style.objectFit = 'cover';
            item.img.setAttribute('data-fd2-state', 'done');
            paintCredit(item.link, res);
            hideShade(item.img);
            clearNote(item.img);
            stats.applied++;
          };
          pre.onerror = function () {
            item.img.removeAttribute('data-fd2-state');
            hideShade(item.img);
            restoreCredit(item.link);
            markFail(sig);
            stats.failed++;
            note(item.img, '图片加载失败 · 点此重试');
          };
          pre.src = res.url;
        }, function () {
          item.img.removeAttribute('data-fd2-state');
          hideShade(item.img);
          restoreCredit(item.link);
          markFail(sig);
          stats.failed++;
          note(item.img, '图库请求失败 · 点此重试');
        });
      })(it, info.sig);
    }
  }

  /* ---------- 跟随重渲染 ---------- */
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; pass(); }, 180);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
      if (muts[i].type === 'attributes') { schedule(); return; }
      if (muts[i].type === 'characterData') { schedule(); return; }
    }
  });

  function boot() {
    if (!document.documentElement) return;
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-fd-query']
    });
    window.addEventListener('load', schedule);
    window.addEventListener('hashchange', schedule);
    pass();
  }

  window.__fdPix = {
    version: VERSION,
    run: pass,
    stats: stats,
    clear: function () {
      CACHE = {};
      usedIds = {};
      FAIL = {};
      try {
        sessionStorage.removeItem(SS_CACHE);
        sessionStorage.removeItem(SS_FAIL);
      } catch (e) {}
      resetStates();
    }
  };

  boot();

  if (window.console) console.info('[饭搭子·配图] v' + VERSION + ' 已载入（Pixabay 图源）');
})();
