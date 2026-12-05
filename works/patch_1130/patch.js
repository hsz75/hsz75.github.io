(function () {
  /* 饭搭子罗盘补丁加载器 v3
     依次加载：AI 配菜 → 按菜名取图 → 关于页署名链接清理
     顺序不能反：AI 脚本先写入菜名与图片检索词，取图脚本再按这些词去搜。 */
  var BASE = 'https://hsz75.github.io/works/patch_1130/';

  function loadScript(file, name) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = BASE + file + '?v=' + Date.now();
      s.onload = function () { resolve(true); };
      s.onerror = function (e) {
        console.error('[patch] ' + name + ' 加载失败', e);
        resolve(false);
      };
      (document.head || document.documentElement).appendChild(s);
    });
  }

  loadScript('ai_menu.js', 'AI 推荐菜品')
    .then(function () {
      return loadScript('pixabay_img.js', '按菜名配图 + 拍摄者同步');
    })
    .then(function () {
      return loadScript('no_3d.js', '收起 3D 模型切换');
    })
    .then(function () {
      return loadScript('fandadazi-about-credits.inject.js', '关于页署名链接清理');
    });
})();
