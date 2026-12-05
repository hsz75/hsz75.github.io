/* ============================================================
 * 饭搭子罗盘 · AI 推荐菜品（DeepSeek 版）v2.3.0
 * ------------------------------------------------------------
 * 调用 DeepSeek 按当前城市生成 5 道地方菜，其中前 4 道替换：
 *   - 本地风味    article.snack-card        菜名 / 英文名 / 描述 / 图片词
 *   - 首屏菜品    .product-card             菜名 / 英文名 / 价格 / 4 个切换标签 / 图片词
 * 第 5 道给：
 *   - 探索美味    article.explore-card      菜名 / 英文名 / 描述 / 价格 / 图片词
 * 多出一道是为了让探索卡不和本地风味卡撞成同一道菜、同一张图。
 *
 * 最后自动把菜品展示切到「真实图片」，用实拍图顶掉 3D 造型。
 *
 * 图片由 pixabay_img.js 按 data-fd-query 去 Pixabay 取，
 * 两个脚本各管一件事，互不依赖。
 *
 * 右下角有「AI 换一批」按钮，点一次重新生成。
 *
 * 调试：window.__fdAI → { version, run(), stats, regen() }
 * ============================================================ */
(function () {
  'use strict';

  var VERSION = '2.4.0';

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
  var DS_KEY = dec('FQ8UTAZdUV0NQQJZVV0ATAAJBQZbHgQKBFQJQFFaAgUAG1Q=');
  var API = 'https://api.deepseek.com/chat/completions';

  var SS_MENU = 'fd_ai_menu_v1';
  var MENU_TTL = 30 * 60 * 1000;

  if (window.__fdAI) {
    try { window.__fdAI.run(); } catch (e) {}
    return;
  }

  var stats = { generated: 0, applied: 0, failed: 0 };
  var MENU = null;        /* { t, city, dishes } */
  var busy = false;

  function loadMenu() {
    if (MENU) return MENU;
    try {
      var m = JSON.parse(sessionStorage.getItem(SS_MENU) || 'null');
      if (m && m.dishes && m.dishes.length >= 9 && (Date.now() - m.t) < MENU_TTL) MENU = m;
    } catch (e) {}
    return MENU;
  }

  function saveMenu(city, dishes) {
    MENU = { t: Date.now(), city: city, dishes: dishes };
    try { sessionStorage.setItem(SS_MENU, JSON.stringify(MENU)); } catch (e) {}
  }

  function cityNow() {
    var inp = document.querySelector('input[placeholder="城市"], input[aria-label="城市"]');
    var v = inp && (inp.value || '').trim();
    return v || '上海';
  }

  /* ---------- 样式 ---------- */
  var STYLE_ID = 'fd-ai-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '.fd-ai-fab{position:fixed;right:18px;bottom:88px;z-index:9998;display:flex;align-items:center;gap:7px;',
      'padding:9px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(22,28,24,.94);',
      'color:#e8efe9;font-size:12.5px;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.35);',
      '-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);transition:transform .15s ease,opacity .15s ease}',
      '.fd-ai-fab:hover{transform:translateY(-1px)}',
      '.fd-ai-fab[disabled]{opacity:.6;cursor:default;transform:none}',
      '.fd-ai-dot{width:7px;height:7px;border-radius:50%;background:#6fae8b}',
      '.fd-ai-dot.busy{background:#d8a86a;animation:fd-ai-pulse 1s ease-in-out infinite}',
      '@keyframes fd-ai-pulse{0%,100%{opacity:.35}50%{opacity:1}}',
      '.fd-ai-toast{position:fixed;left:50%;bottom:140px;transform:translateX(-50%);z-index:9999;',
      'padding:8px 14px;border-radius:10px;background:rgba(22,28,24,.96);color:#e8efe9;font-size:12px;',
      'border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 24px rgba(0,0,0,.4);animation:fd-ai-in .18s ease-out}',
      '@keyframes fd-ai-in{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}',
      '@media (prefers-reduced-motion: reduce){.fd-ai-dot.busy{animation:none}}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  var toastTimer = null;
  function toast(msg) {
    ensureStyle();
    var old = document.querySelector('.fd-ai-toast');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.className = 'fd-ai-toast';
    d.textContent = msg;
    document.body.appendChild(d);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (d.parentNode) d.parentNode.removeChild(d);
    }, 2600);
  }

  /* ---------- 浮动按钮 ---------- */
  function fab() {
    ensureStyle();
    var b = document.getElementById('fd-ai-fab');
    if (b) return b;
    b = document.createElement('button');
    b.id = 'fd-ai-fab';
    b.type = 'button';
    b.className = 'fd-ai-fab';
    b.innerHTML = '<span class="fd-ai-dot"></span><span class="fd-ai-label">AI 换一批菜</span>';
    b.addEventListener('click', function () {
      if (busy) return;
      regen(true);
    });
    document.body.appendChild(b);
    return b;
  }

  function setBusy(on) {
    busy = !!on;
    var b = fab();
    b.disabled = !!on;
    var dot = b.querySelector('.fd-ai-dot');
    var lab = b.querySelector('.fd-ai-label');
    if (dot) dot.className = 'fd-ai-dot' + (on ? ' busy' : '');
    if (lab) lab.textContent = on ? 'AI 正在配菜…' : 'AI 换一批菜';
  }

  /* ---------- 生成 ---------- */
  /* 页面上每个菜品位都挂着一个固定形态的立体造型，换菜时它不会跟着变。
     先记下四个位置的原始菜，生成时按位保持同一形态，模型才和菜对得上。 */
  var originTabs = null;

  function readOriginTabs() {
    var tabs = document.querySelectorAll('.product-card .material-tab');
    var out = [];
    for (var i = 0; i < tabs.length; i++) {
      var t = '';
      for (var n = 0; n < tabs[i].childNodes.length; n++) {
        if (tabs[i].childNodes[n].nodeType === 3) t += tabs[i].childNodes[n].nodeValue;
      }
      t = t.trim();
      if (t) out.push(t);
    }
    return out.length ? out : null;
  }

  function promptFor(city, origins, count) {
    var total = count || 9;
    var shape = '';
    if (origins && origins.length) {
      shape = '3. 页面每个菜品位都有一个固定的立体造型，按菜的形态生成，换菜后造型不会跟着变。\n' +
        '   原菜依次是：' + origins.map(function (n, i) { return (i + 1) + '. ' + n; }).join('；') + '。\n' +
        '   前 4 道请逐位对应替换：第 1 道必须和原菜第 1 道是同一形态类别（比如都是煎炸点心或年糕），第 2 道同理，以此类推。\n' +
        '   不要把一个面/粉的位置换成汤锅，也不要把点心的位置换成火锅。第 5 道之后不受此限制。\n';
    } else {
      shape = '3. 前 4 道用于页面顶部和本地风味区，第 5 道之后用于探索页。\n';
    }
    return '城市：' + city + '\n' +
      '请为这个城市生成 ' + total + ' 道有地方代表性的中餐菜品，风格是本地小馆里能吃到的那种，不要西餐、不要生僻到没人认识的菜。\n' +
      '严格输出 JSON，不要任何解释文字，格式：\n' +
      '{"dishes":[{"name":"中文菜名","en":"ENGLISH NAME IN CAPS","desc":"18到34字的中文描述，写清口感和适合几个人吃","price":28,"imgQuery":"2-4 english keywords for a stock food photo","kind":"hotpot|noodle|dumpling|sushi|salad|skewer|pastry|soup"}]}\n' +
      '要求：\n' +
      '1. ' + total + ' 道菜互不重复，菜名和主料都不能撞。\n' +
      '2. price 是「一个人吃这顿大概花多少」，人民币整数，按当地小馆实际水平给：\n' +
      '   - 面、饭、点心、包子、小吃这类单人主食：20 到 40；\n' +
      '   - 普通炒菜、凉菜：35 到 65；\n' +
      '   - 火锅、炖汤、大份硬菜这种几个人分着吃的：50 到 88，按人均算，不要按整锅算。\n' +
      '   宁可低一点，不要出现 90 以上或与菜量明显不符的价格。\n' +
      shape +
      '4. imgQuery 用最常见、最容易搜到美食图的英文词，比如 "braised pork belly"、"soup dumplings"。';
  }

  function request(city, origins, count) {
    var total = count || 9;
    var body = {
      model: 'deepseek-chat',
      temperature: 1.15,
      max_tokens: 2200,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: '你是中餐菜单生成器，只输出合法 JSON，不要 markdown 代码块。' },
        { role: 'user', content: promptFor(city, origins, total) }
      ]
    };
    var ctrl = window.AbortController ? new AbortController() : null;
    var opt = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + DS_KEY
      },
      body: JSON.stringify(body)
    };
    if (ctrl) opt.signal = ctrl.signal;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, 45000);
    return fetch(API, opt).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (e) {
      clearTimeout(timer);
      throw e;
    }).then(function (j) {
      var txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!txt) throw new Error('empty');
      var clean = String(txt).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      var obj = JSON.parse(clean);
      var list = obj.dishes || obj.data || obj.menu || [];
      if (!list.length) throw new Error('no dishes');
      return list.filter(function (d) { return d && d.name; }).map(cleanDish).slice(0, total);
    });
  }

  /* 价格兜底：模型偶尔会给整锅价或离谱数字，压到人均合理区间 */
  function cleanDish(d) {
    var p = parseInt(d.price, 10);
    var big = /hotpot|soup/.test(String(d.kind || ''));
    if (isNaN(p)) p = big ? 58 : 32;
    if (big) {
      if (p > 88) p = 88;
      if (p < 45) p = 45;
    } else {
      if (p > 65) p = 65;
      if (p < 18) p = 18;
    }
    d.price = p;
    return d;
  }

  /* ---------- 写入 DOM ---------- */
  function setText(el, v) {
    if (!el || !v) return false;
    var cur = (el.textContent || '').trim();
    if (cur === v) return false;
    el.textContent = v;
    return true;
  }

  function setEnglish(card, v) {
    var el = card.querySelector('.eyebrow');
    return setText(el, v);
  }

  function applySnacks(dishes) {
    var cards = document.querySelectorAll('article.snack-card');
    var head = Math.min(4, dishes.length);
    var n = 0;
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var d = dishes[i % head];
      var changed = false;
      changed = setText(c.querySelector('.snack-card-body h3'), d.name) || changed;
      changed = setEnglish(c, d.en) || changed;
      changed = setText(c.querySelector('.snack-card-body p'), d.desc) || changed;
      var img = c.querySelector('img');
      if (img) {
        if (img.getAttribute('alt') !== d.name) { img.setAttribute('alt', d.name); changed = true; }
      }
      if (d.imgQuery && c.getAttribute('data-fd-query') !== d.imgQuery) {
        c.setAttribute('data-fd-query', d.imgQuery);
        changed = true;
      }
      if (changed) {
        c.setAttribute('data-fd-ai', '1');
        n++;
      }
    }
    return n;
  }

  /* 探索页是一张张往下翻的，只拿同一道菜会被看出重复。
     第 5 道起专供探索页，翻到快见底时再补一批，翻多久都不撞。 */
  var exploreQueue = null;
  var exploreIdx = -1;
  var refilling = false;
  var recent = [];

  function ensureQueue(dishes) {
    if (!exploreQueue || !exploreQueue.length) {
      exploreQueue = dishes.length > 4 ? dishes.slice(4) : dishes.slice();
    }
    return exploreQueue;
  }

  /* 往后找一道最近没露过面的，实在都露过再顺着轮 */
  function nextIndex(q) {
    var n = q.length;
    for (var k = 1; k <= n; k++) {
      var i2 = (exploreIdx + k) % n;
      if (recent.indexOf(q[i2].name) < 0) return i2;
    }
    return (exploreIdx + 1) % n;
  }

  function promptNext(q) {
    for (var k = 1; k <= q.length; k++) {
      var i3 = (exploreIdx + k) % q.length;
      if (recent.indexOf(q[i3].name) < 0) return i3;
    }
    return (exploreIdx + 1) % q.length;
  }


  function refillExplore() {
    if (refilling) return;
    refilling = true;
    var city = (MENU && MENU.city) || cityNow();
    request(city, null, 8).then(function (list) {
      if (!list || !list.length) { refilling = false; return; }
      var have = {};
      var i;
      if (MENU && MENU.dishes) {
        for (i = 0; i < MENU.dishes.length; i++) have[MENU.dishes[i].name] = 1;
      }
      if (exploreQueue) for (i = 0; i < exploreQueue.length; i++) have[exploreQueue[i].name] = 1;
      for (i = 0; i < list.length; i++) {
        if (have[list[i].name]) continue;
        have[list[i].name] = 1;
        exploreQueue.push(list[i]);
      }
      if (MENU) {
        MENU.dishes = MENU.dishes.slice(0, 4).concat(exploreQueue.slice(0, 24));
        saveMenu(MENU.city, MENU.dishes);
      }
      refilling = false;
    }, function () { refilling = false; });
  }

  function applyExplore(dishes) {
    var card = document.querySelector('article.explore-card');
    if (!card) return 0;

    var q = ensureQueue(dishes);

    /* 滑到下一张时页面会把卡内容换回原始数据，
       这里比对菜名与描述，两者都还是我们写的那份才算翻页 */
    var h2 = card.querySelector('.explore-copy h2, .explore-copy h3');
    var pEl = card.querySelector('.explore-copy p');
    var imgEl = card.querySelector('img');
    var curName = (h2 ? h2.textContent : '').trim();
    var curDesc = (pEl ? pEl.textContent : '').trim();
    var curAlt = imgEl ? (imgEl.getAttribute('alt') || '').trim() : '';
    var d0 = q[exploreIdx] || q[0];
    var ours = !!d0 && curName === d0.name && curDesc === d0.desc && (!curAlt || curAlt === d0.name);
    if (!ours) {
      exploreIdx = exploreIdx < 0 ? 0 : nextIndex(q);
      if (q[exploreIdx]) {
        recent.push(q[exploreIdx].name);
        if (recent.length > 8) recent.shift();
      }
    }
    /* 翻过两张就开始补，等翻到底时新菜基本已经回来了 */
    if (exploreIdx >= 2) refillExplore();

    var d = q[exploreIdx] || q[0] || dishes[0];
    var changed = false;
    changed = setText(card.querySelector('.explore-copy h2, .explore-copy h3'), d.name) || changed;
    changed = setEnglish(card, d.en) || changed;
    changed = setText(card.querySelector('.explore-copy p'), d.desc) || changed;

    var priceBox = card.querySelector('.explore-price');
    if (priceBox && d.price) {
      /* 价格被拆成「¥」和数字两个文本节点，只改前一个会拼成 ¥2268 这种 */
      var want = '¥' + d.price;
      var small = priceBox.querySelector('small');
      var headNode = priceBox.firstChild;
      var clean = headNode && headNode.nodeType === 3 &&
        (headNode.nodeValue || '').trim() === want &&
        priceBox.childNodes.length <= 2;
      if (!clean) {
        var kids = Array.prototype.slice.call(priceBox.childNodes);
        for (var k = 0; k < kids.length; k++) {
          if (kids[k] !== small) priceBox.removeChild(kids[k]);
        }
        if (small) priceBox.insertBefore(document.createTextNode(want), small);
        else priceBox.appendChild(document.createTextNode(want));
        changed = true;
      }
    }

    var img = card.querySelector('img');
    if (img && img.getAttribute('alt') !== d.name) { img.setAttribute('alt', d.name); changed = true; }
    if (d.imgQuery && card.getAttribute('data-fd-query') !== d.imgQuery) {
      card.setAttribute('data-fd-query', d.imgQuery);
      changed = true;
    }
    if (changed) {
      card.setAttribute('data-fd-ai', '1');
      return 1;
    }
    return 0;
  }

  var heroIdx = 0;

  function applyHero(dishes) {
    var card = document.querySelector('.product-card');
    if (!card) return 0;
    var changed = false;

    /* 四个切换标签换成新菜，保留前面的小圆点 */
    var tabs = card.querySelectorAll('.material-tab');
    var head = Math.min(4, dishes.length);
    var domIdx = -1;
    for (var t = 0; t < tabs.length; t++) {
      var idx = t % head;
      var d = dishes[idx];
      var tab = tabs[t];
      if (tab.classList.contains('active') || tab.getAttribute('aria-selected') === 'true') domIdx = idx;

      if (tab.getAttribute('title') !== d.desc) { tab.setAttribute('title', d.desc); changed = true; }

      var dot = tab.querySelector('.material-dot');
      var cur = '';
      for (var n = 0; n < tab.childNodes.length; n++) {
        if (tab.childNodes[n].nodeType === 3) cur += tab.childNodes[n].nodeValue;
      }
      if (cur.trim() !== d.name) {
        for (var m = tab.childNodes.length - 1; m >= 0; m--) {
          if (tab.childNodes[m].nodeType === 3) tab.removeChild(tab.childNodes[m]);
        }
        tab.appendChild(document.createTextNode(d.name));
        changed = true;
      }
    }

    /* 标记读不到时沿用上一次点选的序号，而不是退回第一道；
       刚点过标签的这段时间里以点选序号为准，避免读到尚未刷新的旧标记 */
    var freshClick = Date.now() - clickAt < 700;
    if (domIdx >= 0 && domIdx !== heroIdx && !freshClick) {
      heroIdx = domIdx;
    }
    var activeIdx = freshClick ? heroIdx : (domIdx >= 0 ? domIdx : heroIdx);
    var active = dishes[activeIdx] || dishes[0];

    if (setText(card.querySelector('.product-name'), active.name)) changed = true;

    var top = card.querySelectorAll('.product-card-top .mono');
    if (top.length >= 2 && setText(top[1], active.en)) changed = true;

    /* 价格：卡里唯一一个纯数字叶子节点 */
    var priceEl = null;
    var leaves = card.querySelectorAll('*');
    for (var p = 0; p < leaves.length; p++) {
      var el = leaves[p];
      if (el.children.length === 0 && /^\d{1,3}$/.test((el.textContent || '').trim())) priceEl = el;
    }
    if (priceEl && active.price && setText(priceEl, String(active.price))) changed = true;

    var img = card.querySelector('.product-visual.photo img');
    if (img) {
      if (img.getAttribute('alt') !== active.name) { img.setAttribute('alt', active.name); changed = true; }
      if (active.imgQuery && img.getAttribute('data-fd-query') !== active.imgQuery) {
        img.setAttribute('data-fd-query', active.imgQuery);
      }
    }
    if (active.imgQuery && card.getAttribute('data-fd-query') !== active.imgQuery) {
      card.setAttribute('data-fd-query', active.imgQuery);
      changed = true;
    }

    /* 立体造型的说明文字跟着当前菜走，别念成上一道 */
    var stage = card.querySelector('.compass-canvas');
    if (stage) {
      var lab = stage.getAttribute('aria-label') || '';
      if (lab.indexOf(active.name) !== 0) {
        stage.setAttribute('aria-label', active.name + ' 3D 造型示意。拖动或使用方向键旋转，Home 键重置。');
        changed = true;
      }
    }
    if (changed) card.setAttribute('data-fd-ai', '1');
    return changed ? 1 : 0;
  }

  /* 首屏默认是 3D 造型，先自动切一次实拍图；
     之后只要你手动点过视图开关，就不再插手，免得把 3D 抢回去 */
  var autoSwitched = false;
  var viewPinned = false;

  function bindViewSwitch() {
    var card = document.querySelector('.product-card');
    if (!card || card.__fdViewBound || !card.addEventListener) return;
    card.__fdViewBound = true;
    card.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.dish-view-switch button') : null;
      if (b) viewPinned = true;
    }, true);
  }

  function preferPhotoView() {
    if (viewPinned || autoSwitched) return;
    var btns = document.querySelectorAll('.product-card .dish-view-switch button');
    for (var i = 0; i < btns.length; i++) {
      if (!/真实图片/.test(btns[i].textContent || '')) continue;
      autoSwitched = true;
      if (btns[i].getAttribute('aria-pressed') !== 'true') {
        try { btns[i].click(); } catch (e) {}
      }
      return;
    }
  }

  /* 点标签时先记下序号并立即重写，不等页面的状态更新 */
  var boundCard = null;
  var clickAt = 0;
  function bindHeroTabs() {
    var card = document.querySelector('.product-card');
    if (!card || card === boundCard || !card.addEventListener) return;
    boundCard = card;
    card.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('.material-tab') : null;
      if (!t || !card.contains(t)) return;
      var list = Array.prototype.slice.call(card.querySelectorAll('.material-tab'));
      var i = list.indexOf(t);
      if (i < 0) return;
      var m = loadMenu();
      if (!m || !m.dishes) return;
      heroIdx = i % Math.min(4, m.dishes.length);
      clickAt = Date.now();
      setTimeout(function () { applyHero(m.dishes); preferPhotoView(); }, 0);
      setTimeout(function () { applyHero(m.dishes); preferPhotoView(); }, 260);
    }, true);
  }

  function applyAll() {
    var m = loadMenu();
    if (!m || !m.dishes) return;
    var n = 0;
    n += applySnacks(m.dishes);
    n += applyExplore(m.dishes);
    n += applyHero(m.dishes);
    bindHeroTabs();
    bindViewSwitch();
    preferPhotoView();
    if (n) {
      stats.applied += n;
    }
  }

  /* ---------- 生成与重跑 ---------- */
  function regen(userAsked) {
    if (busy) return;
    var city = cityNow();
    /* 城市换过或还没记过原始菜名时重新采一次，否则沿用；
       已经被换成 AI 菜名的位置不算原始菜，避免把旧结果当基准 */
    if (!originTabs || !MENU || MENU.city !== city) {
      var o = readOriginTabs();
      if (o) {
        var ours = MENU && MENU.dishes ? MENU.dishes.map(function (d) { return d.name; }) : [];
        var pure = o.filter(function (n) { return ours.indexOf(n) < 0; });
        if (pure.length === o.length) originTabs = o;
      }
    }
    setBusy(true);
    if (userAsked) toast('AI 正在按「' + city + '」配菜…');
    request(city, originTabs).then(function (dishes) {
      saveMenu(city, dishes);
      stats.generated++;
      MENU = { t: Date.now(), city: city, dishes: dishes };
      applyAll();
      setBusy(false);
      if (userAsked) toast('已换上 ' + dishes.length + ' 道新菜');
      if (window.console) console.info('[饭搭子·AI] 已生成 ' + dishes.length + ' 道菜：' + dishes.map(function (d) { return d.name; }).join('、'));
    }, function (e) {
      stats.failed++;
      setBusy(false);
      if (userAsked) toast('AI 生成失败，稍后再试');
      if (window.console) console.warn('[饭搭子·AI] 生成失败：', e && e.message);
    });
  }

  /* ---------- 跟随重渲染 ---------- */
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; applyAll(); }, 220);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].type === 'characterData') { schedule(); return; }
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
    }
  });

  function run() {
    if (!document.documentElement) return;
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.addEventListener('load', schedule);
    window.addEventListener('hashchange', schedule);

    /* 在任何改写之前，先记下四个位置上的原始菜 */
    if (!originTabs) originTabs = readOriginTabs();

    var m = loadMenu();
    if (m && m.dishes) {
      applyAll();
    } else {
      regen(false);
    }
  }

  window.__fdAI = {
    version: VERSION,
    run: applyAll,
    stats: stats,
    regen: function () { regen(true); },
    menu: function () { return loadMenu(); }
  };

  /* 等 React 首屏挂载完再动 */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(run, 300); });
  } else {
    setTimeout(run, 300);
  }

  if (window.console) console.info('[饭搭子·AI] v' + VERSION + ' 已载入（DeepSeek 推荐菜品）');
})();
