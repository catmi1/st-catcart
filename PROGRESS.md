# 猫窝卡带 (CatCart) Progress

- **Version**: `0.12.0.5` (`beta` 测试版)
- **Status**:
  - **本版 `v0.12.0.5`（`beta` 测试版 · 《猫窝物语》纯文字 UI 全面美化重构 + 21点/德扑/空当手机弹窗半屏修复）**：
    1. **《猫窝物语》视觉与动线全面重构**：根治竖屏 flexbox 收缩导致的卡片文字重叠与顶部截断 bug（纵向块强制 `flex: 0 0 auto; height: auto`）；瘦身顶栏去重复标题、新增新手 5 步轻指引条、砍掉 80% 套娃细框与全量原生丑 `<select>` 换为点选芯片与 5 列不裁切时长网格；首屏直出菜地/灶台/动物实体格阵，空牧场给开局引导与一键买鸡，自动补买/高阶照料/高级配装默认折叠或进设置弹层；370×740 真机级渲染实拍校验 0 重叠、0 裁切。
    2. **手机端教程/弹窗半屏共性病批量修清**：21点、德州扑克与空当接龙弹窗由易受酒馆宿主 `transform` 截断的 `position: fixed` 改为锚定 `.spa-shell` 的 `position: absolute; inset: 0`，并为紧贴壳层补齐 `.spa-shell-modal-open` + `:has(...)` 双保险全高展开（`max-height: 94%`），手机端教程完整铺满屏不再只剩半屏。
  - **上版 `v0.12.0.4`（`beta`）**：《猫窝物语》全量玩法首版落盘并通过三轮 GPT 严审清零全部 P0/P1/P2。
- **Verification**: 串行全量回归 `nice -n 19 node --test --test-concurrency=1 test/*.test.mjs` 全绿；370×740 真机渲染截图实测黑夜 G3 / 白天灰 / 21点教程无重叠无半屏；`git diff --check` 干净；`PROGRESS.md` ≤ 35 行。
- **Lesson**: 纵向滚动容器内所有子模块务必显式 `flex: 0 0 auto` 防止 WebView 挤压撞字；紧贴 `height: auto` 壳层内弹层须脱离 `position: fixed` 并触发壳层全高展开；大改界面务必出真机渲染截图目测核验。
