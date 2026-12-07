/* 内置高德 Web 服务 Key（可选）。
   - 留空字符串：不内置，只认「高德设置」里填写的 Key 或环境变量 AMAP_KEY。
   - 填写后：用户没有在设置里填 Key 时自动使用这个默认值，开箱即有真实店铺数据。

   优先级：设置里填的 Key > 环境变量 AMAP_KEY > 本文件。
   注意：桌面应用打包成 app.asar 后、以及网页版分发后，这个字符串都可被提取；
   仓库公开时建议留空，改为安装后由使用者在「高德设置」里填自己的 Key。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_AMAP_DEFAULT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

return {
  key: '6e00c85b5f160431ef5d0dc57ad42071'
};
});
