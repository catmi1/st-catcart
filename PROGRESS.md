# 猫窝卡带 (CatCart) Progress

- **Version**: `0.7.12`
- **Status**:
  - **本版已发 v0.7.12**：修复手机端 Via/WebView 在 SillyTavern 移动视图下打开猫窝卡带时，宿主 `html`/`body` 被 `transform` 设为 fixed 包含块并塌缩导致 `.spa-backdrop` 仅剩 16px 黑条、`.spa-shell` 压成顶部 5px 棕色横线的问题；竖屏旋转麻将/蜘蛛表改以全屏 backdrop 为包含块。
  - `.spa-backdrop` 补齐四边定位与 `100vh`/`100dvh` 高度兜底，桌面壳补 `100vh` max-height；运行时新增 `syncBackdropViewport()` 按 `visualViewport` 与滚动偏移（`target - rect`）补正并在关闭时清除；4H 复审 LGTM，已推 `main`。
  - **下一步**：真机回归手机端打开与竖屏旋转桌面、地址栏收展。
- **Verification**: 串行全量 `node --test --test-concurrency=1 test/*.test.mjs` 实测 `562/562` 通过、0 失败 0 跳过；`git diff --check` 干净；`PROGRESS.md` ≤ 35 行。
- **Lesson**: fixed 子元素不能只靠 `inset`，必须显式声明视口宽高，并在宿主 `transform` 让包含块塌缩时用 visualViewport 做运行时兜底。