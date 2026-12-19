# 猫窝卡带 (CatCart) 项目规则

## 双分支发版铁律（测试版 beta + 正式版 main）
- **`beta` 分支（用户专属测试版）**：日常所有新功能、改UI、修Bug验证通过后**一律只提交并推送到 `beta` 分支**，严禁擅自推送 `main` 频繁打扰其他玩家。
- **`main` 分支（正式稳定版）**：**仅在用户明确说「推正式版 / 发正式版」时**，才将 `beta` 合并到 `main`、`manifest.json` 置为 `"channel": "main"` 并发布正式版本号。
- **版本号约定**：测试版用 4 段递增号（如 `0.12.0.1`、`0.12.0.2`），正式版发版用 3 段稳定号（如 `0.12.0`、`0.13.0`）；`shell/app.js` 根据 `manifest.json` 的 `channel`（`beta` / `main`）自动检查对应分支更新。
- **数据互通**：测试版与正式版共用本地存档键与排行榜服务，切换分支不丢存档；`/opt/catcart-rank/server.mjs` 改动须保持对 `main` 老版本向后兼容。

## 验收与运维铁律
- 任何 `shell/*.js` 模块内部引用其他模块**必须带 `shellQuery` 版本后缀**（禁止裸静态 `import './xxx.js'`），防止酒馆热更新后加载缓存旧模块。
- 回归测试务必单路串行 + `nice -n 19`；推送远端走 `python3 /root/workspace/工具/gh_push.py /root/workspace/项目/st-pocket-arcade origin <branch>`。
