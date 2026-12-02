/* ============================================================
 * 饭搭子罗盘 · 菜品配图修正（纯前端注入脚本）
 * ------------------------------------------------------------
 * 解决两个问题：
 *   1) 图片与菜名不符：例如「油爆虾」被塞了一张寿司图、
 *      「腌笃鲜」被塞了一张火锅图、「生煎鲜肉包」用的是蒸饺图。
 *   2) 图片重复：站点内 food-5.jpg 同时被「烤串」和「糕点」两个
 *      分类共用，一旦同一城市生成这两类菜，两张卡就是同一张图。
 *
 * 做法：
 *   - 按菜名关键词匹配一份「已人工核对过内容」的 Pexels 照片表，
 *     把卡片里的 <img> 换成真正对应这道菜的照片；
 *   - 换图前先 fetch 预载确认能拿到，拿不到就保留原图，不制造裂图；
 *   - 同一张照片不会分配给两道菜（自动去重）；
 *   - 同步改写卡片下方的「摄影：作者」文字与其链接，避免图文署名打架；
 *   - 站点用 React 重渲染（切换 3D/真实图片、AI 换菜）后自动重新执行。
 *
 * 想让它「真·实时搜图」而不是用内置照片，给一个 Pexels API Key：
 *   localStorage.setItem('fd_pexels_key', '你的 key')
 * 脚本会先走 https://api.pexels.com/v1/search 实时检索，失败再回落内置表。
 *
 * 部署：和 patch.js 放同一目录，在 patch.js 里动态插入本文件即可。
 * ============================================================ */
(function () {
  'use strict';

  if (window.__fdDishes) { window.__fdDishes.rescan(); return; }

  var VERSION = '1.1.0';

  /* ---------- 1. 照片表：菜名关键词 → Pexels 照片 ---------- */
  /* 每条都已核对过图片内容与菜品对得上，by 为 Pexels 上的作者名 */
  var RULES = [
    {
      q: 'scallion oil noodles',
      keys: ['葱油', '拌面', '热干', '凉面', '捞面', '炒面', '拌粉', '担担', '凉皮'],
      photos: [{ id: 27238149, by: '徐颖' }]
    },
    {
      q: 'pan fried pork buns',
      keys: ['生煎', '小笼', '包子', '肉包', '菜包', '蒸饺', '水饺', '锅贴', '馄饨', '饺'],
      photos: [{ id: 36131751, by: 'VIVO Ken' }, { id: 7287725, by: 'Anna Tarazevich' }]
    },
    {
      q: 'chinese shrimp dish',
      keys: ['虾', '蟹', '海鲜', '蛤', '蛏', '贝'],
      photos: [{ id: 36942418, by: 'Will Chen' }, { id: 6426095, by: 'Lan Yao' }]
    },
    {
      q: 'chinese pork soup',
      keys: ['汤', '羹', '煲', '笃', '炖', '煨', '汆'],
      photos: [{ id: 38519302, by: 'mackling' }, { id: 40184273, by: 'ivi nnnnnn' }]
    },
    {
      q: 'chinese pastry',
      keys: ['糕', '团子', '糕团', '青团', '酥饼', '桃酥', '月饼', '甜品', '甜点'],
      photos: [
        { id: 6850390, by: 'Ella Wei' },
        { id: 33921273, by: 'Change C.C' },
        { id: 36435848, by: 'Marta Branco' }
      ]
    }
  ];

  var state = { applied: 0, skipped: 0, used: {} };

  /* ---------- 2. 小工具 ---------- */
  function norm(s) { return String(s || '').replace(/\s+/g, '').trim(); }

  function pxUrl(id) {
    return 'https://images.pexels.com/photos/' + id + '/pexels-photo-' + id +
      '.jpeg?auto=compress&cs=tinysrgb&fit=crop&w=960&h=640';
  }

  function matchRule(name) {
    var n = norm(name);
    if (!n) return null;
    for (var i = 0; i < RULES.length; i++) {
      var keys = RULES[i].keys;
      for (var j = 0; j < keys.length; j++) {
        if (n.indexOf(keys[j]) !== -1) return RULES[i];
      }
    }
    return null;
  }

  function pickFromRule(rule, dishName) {
    var list = rule.photos || [];
    for (var i = 0; i < list.length; i++) {
      var owner = state.used[list[i].id];
      if (!owner || owner === dishName) return list[i];
    }
    return null;
  }

  function pexelsKey() {
    try {
      return window.FD_PEXELS_KEY || localStorage.getItem('fd_pexels_key') || '';
    } catch (e) { return ''; }
  }

  /* ---------- 3. 可选：前端实时检索 Pexels ---------- */
  var liveCache = {};

  function liveSearch(rule) {
    var key = pexelsKey();
    if (!key) return Promise.resolve(null);
    if (liveCache[rule.q] !== undefined) return Promise.resolve(liveCache[rule.q]);

    var url = 'https://api.pexels.com/v1/search?query=' + encodeURIComponent(rule.q) +
      '&per_page=3&orientation=landscape';
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, 6000);

    return fetch(url, {
      headers: { Authorization: key },
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        clearTimeout(timer);
        var hit = (json && json.photos || []).filter(function (p) {
          return p && p.src && (p.src.large2x || p.src.large || p.src.original);
        })[0];
        var out = hit ? {
          id: hit.id,
          by: hit.photographer || 'Pexels',
          page: hit.url,
          url: hit.src.large2x || hit.src.large || hit.src.original
        } : null;
        if (out) {
          PHOTO_META[String(out.id)] = {
            by: out.by,
            page: out.page || ('https://www.pexels.com/photo/' + out.id + '/')
          };
        }
        liveCache[rule.q] = out;
        return out;
      })
      .catch(function () {
        clearTimeout(timer);
        liveCache[rule.q] = null;
        return null;
      });
  }

  /* ---------- 4. 换图 + 改署名 ---------- */
  /* 照片 id → 作者与 Pexels 页面。作用有二：
     a) 换图时把卡片上的「摄影：xxx」改成新图的作者；
     b) React 重渲染（切 3D/真实图片、AI 换菜、换城市）把署名写回旧作者时，
        每一轮扫描都会按 img 上的 data-fd-dish 再校正一次，避免图文对不上。 */
  var PHOTO_META = {};
  RULES.forEach(function (rule) {
    (rule.photos || []).forEach(function (p) {
      PHOTO_META[String(p.id)] = {
        by: p.by,
        page: 'https://www.pexels.com/photo/' + p.id + '/'
      };
    });
  });

  function syncCredit(card, id) {
    var meta = PHOTO_META[String(id)];
    if (!card || !meta) return false;

    /* 站点真实的署名容器是 div.photo-credit：<span>风味参考图 · </span>摄影：<a>作者</a> */
    var box = card.querySelector('.photo-credit') || card;
    var link = box.querySelector('a[href*="pexels.com"]') || card.querySelector('a[href*="pexels.com"]');
    if (!link) return false;

    if (link.getAttribute('href') !== meta.page) link.setAttribute('href', meta.page);
    if (link.getAttribute('target') !== '_blank') link.setAttribute('target', '_blank');
    if (link.getAttribute('rel') !== 'noreferrer') link.setAttribute('rel', 'noreferrer');
    if (meta.by && link.textContent.trim() !== meta.by) link.textContent = meta.by;

    var title = '照片来源：Pexels · ' + (meta.by || '');
    if (link.getAttribute('title') !== title) link.setAttribute('title', title);
    return true;
  }

  function setImage(img, cand, dishName) {
    var marker = String(cand.id);
    var cur = img.getAttribute('data-fd-dish');
    if (cur === marker || cur === 'p:' + marker) return; // 已换过 / 正在换
    img.setAttribute('data-fd-dish', 'p:' + marker);

    var url = cand.url || pxUrl(cand.id);

    // 先预载确认图能拿到，再改 src，避免出现裂图
    fetch(url, { mode: 'cors', cache: 'force-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      })
      .then(function () {
        img.removeAttribute('srcset');
        img.setAttribute('src', url);
        img.setAttribute('data-fd-dish', marker);
        img.style.objectFit = 'cover';
        img.style.backgroundColor = '#e9e4da';
        syncCredit(img.closest('article') || img.parentElement, marker);
        state.applied++;
        if (state.applied <= 8 && window.console) {
          console.info('[饭搭子] ' + dishName + ' → Pexels #' + marker + ' · ' + (cand.by || ''));
        }
      })
      .catch(function () {
        img.removeAttribute('data-fd-dish');
        state.skipped++;
      });
  }

  /* ---------- 5. 主流程 ---------- */
  function pass() {
    // LOCAL FLAVOUR 的风味卡：有 img[alt] 且带 pexels 署名链接
    var cards = Array.prototype.filter.call(
      document.querySelectorAll('article'),
      function (a) {
        return !!(a.querySelector('img[alt]') && a.querySelector('a[href*="pexels.com/photo"]'));
      }
    );

    cards.forEach(function (card) {
      var img = card.querySelector('img[alt]');
      if (!img) return;

      /* 图片已经换过（且没在换的过程中）：只校正署名。
         这一步是必须的 —— React 重渲染会把「摄影：」后面的作者文本写回旧值，
         而图片 src 仍是新图，不校正就会出现「新图配旧作者」。 */
      var done = img.getAttribute('data-fd-dish');
      if (done && done.indexOf('p:') !== 0) {
        var curSrc = img.getAttribute('src') || '';
        if (curSrc.indexOf(done) !== -1) {
          syncCredit(card, done);
          return;
        }
        img.removeAttribute('data-fd-dish'); // 图被重渲染回原图：丢弃标记，重新走换图
      }

      var head = card.querySelector('h3, h2, h1');
      var dishName = norm(head ? head.textContent : '') || norm(img.getAttribute('alt'));
      var rule = matchRule(dishName);
      if (!rule) return;

      var fixed = pickFromRule(rule, dishName);
      if (fixed) {
        state.used[fixed.id] = dishName;
        setImage(img, { id: fixed.id, by: fixed.by }, dishName);
        return;
      }

      // 内置表里的照片都被占了：试试实时检索（仅在配置了 API Key 时生效）
      liveSearch(rule).then(function (live) {
        if (!live) return;
        if (state.used[live.id] && state.used[live.id] !== dishName) return;
        state.used[live.id] = dishName;
        setImage(img, live, dishName);
      });
    });
  }

  /* ---------- 6. 跟随 React 重渲染 ---------- */
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; pass(); }, 120);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      // 子节点增删（React 首次挂载、换菜、换城市）
      if (muts[i].type === 'childList' && muts[i].addedNodes.length) { schedule(); return; }
      // src 被改回原图（React 重渲染时直接改属性，不产生子节点变化）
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
  schedule();

  window.__fdDishes = {
    version: VERSION,
    rescan: pass,
    stats: state,
    rules: RULES
  };

  if (window.console) console.info('[饭搭子] 菜品配图修正 v' + VERSION + ' 已载入');
})();
