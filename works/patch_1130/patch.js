(function () {
  // 饭搭子罗盘补丁加载器 v2
  // 原来只挂了 get_img.js，所以「关于与来源」里的署名链接没人去删。
  // 现在按顺序加载：先换菜图（get_img.js），再清关于页署名（fandadazi-about-credits.inject.js）。
  var BASE = 'https://hsz75.github.io/works/patch_1130/';

  function loadScript(file, name) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = BASE + file + '?v=' + Date.now(); // 时间戳绕过 GitHub Pages 缓存
      s.onload = function () { resolve(true); };
      s.onerror = function (e) {
        console.error('❌ [patch] ' + name + ' 加载失败', e);
        resolve(false); // 单个失败不阻断后面的
      };
      (document.head || document.documentElement).appendChild(s);
    });
  }

  loadScript('get_img.js', '菜品配图（Pexels 换图 + 拍摄者同步）')
    .then(function () {
      return loadScript('fandadazi-about-credits.inject.js', '关于页署名链接清理');
    });
})();
