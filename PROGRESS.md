# 猫窝卡带 (CatCart) Progress

- **Version**: `0.6.2`
- **Status**:
  - 品牌与仓库统一：正式更名为 **猫窝卡带 (CatCart)**（`catmi1/st-catcart`），覆盖 `manifest.json`、壳体标题、弹窗与导出文件名；`shell/storage.js` 主键切至 `st_catcart_v1` 并无损兼容迁移旧键 `st_pocket_arcade_v1`。
  - 最终视觉打磨：图标回归初版单音符/三横/八叉/圆润猫爪，A1 悬浮球去掉内圈改为单圈黑金/米白红；顶栏融进机身并使用 28×26 扁方键帽；亮色猫爪、`CAT-01~04` 与页脚爪印统一改主题红；四川胡牌事件去掉外层套框。
  - 全游戏基线：麻将全集（大众/国标/四川血战&血流/立直日麻）、无猜扫雷（含大师/地狱 6 难度）、2048、空当接龙（含指定牌局号跳局）全量可用。
- **Verification**: `npm test` `263/263` 通过，`git diff --check` 干净。
- **Lesson**: 横向滚动条容器（`overflow-x: auto`）在 CSS 中会隐式把 `overflow-y` 变为 `auto` 从而切掉子按钮的 `box-shadow`，必须预留底部内边距；半透明宿主色参与对比度计算前应先与其实际底色合成。
