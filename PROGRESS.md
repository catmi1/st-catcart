# st-pocket-arcade 交接进度

- **项目路径**：`/root/workspace/项目/st-pocket-arcade`（纯单机零 API 酒馆扩展，360px 竖屏优先）
- **冻结规则**：大众麻将基线见 `RULES.md`；已上线 麻将全集（4玩法×3局制）+ 2048（30步撤回）+ 无猜扫雷（4难度）+ 空当接龙。
- **协作纪律**：开发交 `[搭子]`/`[火山]` `4.1-flash` 实现，跑全量单测并经不同模型交叉二审 **PASS**。

## 当前阶段状态（v0.5.2 紧急修复误覆盖酒馆主 CSS）
- **v0.5.1（热更新样式迁入 registry + 扫雷长按/确认修净 + 隐藏验机）**：✅ **已 PASS**（232/232）。
- **v0.5.2（紧急修复宿主 `style.css` 误覆盖）**：✅ **已 PASS**（232/232，Gemini 4 Hydrogen 实图定位 + 修复）：
  - `shell/registry.js` 与 `index.js` 解析现有 `<link>` 的 `href` 改为以 `link.href` / `document.baseURI`（宿主根目录）为基准，彻底杜绝将酒馆自己的 `<link href="style.css">` 误当成插件样式替换掉。
  - **教训**：`<link>` 相对路径相对宿主 `document.baseURI` 解析而非模块 `import.meta.url`，用模块 `baseUrl` 去 `new URL('style.css', baseUrl)` 会命中宿主同名相对样式。

## 下一步动作
1. 等 `[火山] DeepSeek-V4.1-Flash` 两组只读全检报告回传，逐条核实并按 P0/P1/P2 出修复计划交用户确认。
2. 跑 `cd /root/workspace/项目/st-pocket-arcade && npm test` 确认 232/232 全绿。
