# 猫窝卡带 (CatCart) Progress

- **Version**: `0.6.1`
- **Status**:
  - 品牌与仓库统一：正式更名为 **猫窝卡带 (CatCart)**（`catmi1/st-catcart`），覆盖 `manifest.json`、壳体标题、弹窗与导出文件名；`shell/storage.js` 主键切至 `st_catcart_v1` 并无损兼容迁移旧键 `st_pocket_arcade_v1`。
  - 视觉与交互打磨：大厅明暗切换改为纯太阳/月亮 SVG 按钮；修复麻将状态栏 `overflow-x: auto` 裁切底部硬投影及空当接龙叠牌中央花色露头；还原 A1 悬浮球双圈同心环与居中胶囊手柄；「跟随酒馆」保留宿主底色、消息面与边框色（仍不拷贝 `--SmartThemeQuoteColor`）。
  - 全游戏基线：麻将全集（大众/国标/四川血战&血流/立直日麻）、无猜扫雷（含大师/地狱 6 难度）、2048、空当接龙（含指定牌局号跳局）全量可用。
- **Verification**: `npm test` `261/261` 通过，`git diff --check` 干净。
- **Lesson**: 横向滚动条容器（`overflow-x: auto`）在 CSS 中会隐式把 `overflow-y` 变为 `auto` 从而切掉子按钮的 `box-shadow`，必须预留底部内边距；采样宿主主题时要避免向默认中性黑回拉稀释。
