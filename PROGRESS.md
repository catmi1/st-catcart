# 猫窝卡带 (CatCart) Progress

- **Version**: `0.7.11`
- **Status**:
  - **本版已发 v0.7.11**：旧存档/导入里的 `leftHanded:true` 在迁移与读取两层强制复位，麻将碰/过重回右侧；PC 大屏 `>=960px` 布局与双列大厅拖拽适配；实时游戏桌面切窗自动暂停；扫雷噩梦首点 7.65× 提速；麻将多槽坏档单槽隔离并修桌面滚动条；方块严格状态校验；俄罗斯方块 4×4 图标精确对齐网格；旧 WebView `color-mix` 兜底；4H 复审 LGTM，已推 `main`。
  - **下一步**：跟真机反馈继续打磨，视觉/大改取舍待拍板。
- **Verification**: 串行全量 `node --test --test-concurrency=1 test/*.test.mjs` 实测 `560/560` 通过、0 失败 0 跳过；`git diff --check` 干净；`PROGRESS.md` ≤ 35 行。
- **Lesson**: 退役偏好必须在迁移和读取两层都强制复位，否则旧存档会绕过 UI 让已删功能复活。