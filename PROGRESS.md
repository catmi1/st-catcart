# 猫窝卡带 (CatCart) Progress

- **Version**: `0.12.0.6` (`beta` 测试版)
- **Status**:
  - **本版 `v0.12.0.6`（`beta` 测试版 · 全面去屎山模块化 + 禁用酒馆弹窗 + 全 12 款卡带贪吃蛇同款结算小弹窗）**：
    1. **架构去屎山与成熟开源库接入**：官方 MIT 零依赖单文件接入 `vendor/`（`morphdom@2.7.8`、`zustand@5.1.0`、`immer@10.2.0`、`mitt@3.0.1`、`valibot@1.6.0`）+ `shell/dom-patch.js`；`catnest/engine.js`（4584→27行）、`catnest/ui.js`（3276→61行）、`catnest/index.js`（1711→416行）、`shell/app.js`（2849→1194行，拆出 `fab/updater/drawer/records-controller/request`）全拆清，106 个运行模块 0 裸静态 import、0 循环依赖。
    2. **彻底禁用酒馆 `window.toastr` & 统一贪吃蛇同款结算小弹窗**：全仓 0 处调用酒馆自带弹窗，统一走壳层轻量 `.spa-toast` 并清理全 12 款卡带冗余提示；抽公共 `shell/result.js` + `.spa-result`，将扫雷、数独、空当、2048、方块、蜘蛛、倒水瓶、21点、德扑、麻将胜负/失败结束统一为居中复古小弹窗（支持查看盘面与一键再来一局）。
  - **上版 `v0.12.0.5`（`beta`）**：修清 21点/德扑/空当手机端新手教程半屏问题与《猫窝物语》首轮防重叠改版。
- **Verification**: 串行全量回归 `nice -n 19 node --test --test-concurrency=1 test/*.test.mjs` **669/669 全绿**；Chromium 实测 `morphdom` 输入/滚动/IME/热更通过；`git diff --check` 干净；`PROGRESS.md` ≤ 35 行。
- **Lesson**: 绝不调用宿主 `window.toastr`；所有卡带结算统一复用公共 `shell/result.js` 居中卡片；画方案图与写样式必须 100% 照搬 `style.css` 真实令牌。
