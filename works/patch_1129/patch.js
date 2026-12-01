(function () {
  function loadScript(src, name) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src + '?v=' + Date.now(); // 加时间戳，绕过github缓存
      s.onload = () => {
        console.log(`✅ [patch] ${name} 加载成功`);
        resolve();
      };
      s.onerror = (e) => {
        console.error(`❌ [patch] ${name} 加载失败`, e);
        reject(e);
      };
      (document.head || document.documentElement).appendChild(s);
    });
  }

  // 串行加载：先图片，再音乐
  loadScript('https://hsz75.github.io/works/patch_1129/img_upload.js', 'img_upload')
    .then(() => loadScript('https://hsz75.github.io/works/patch_1129/music_btn.js', 'music_btn'))
    .then(() => loadScript('https://hsz75.github.io/works/patch_1129/fb_img_del.js', 'fb_img_del'))
    .catch(err => console.error('补丁加载链路异常：', err));
})();
