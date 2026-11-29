# st-pocket-arcade 交接进度

- **项目路径**：`/root/workspace/项目/st-pocket-arcade`（纯单机零 API 酒馆扩展，手机 360px 竖屏优先）
- **冻结规则**：大众麻将规则见 `RULES.md`（136张：缺1门+1/缺2门+2、暗杠+2不破门清、明杠+1破门清、门清×2/自摸×2/门清自摸×4、庄家分在倍率外+1、一炮多响、牌墙摸尽流局、封顶64）
- **协作纪律**：每阶段必须我 + DS（优先 `[搭子]`/`[火山]`/wb 的 `4.1-flash`，严禁 `deepseek-official`）都审完确认 PASS，才进下一阶段。

## 当前阶段状态（Phase 1 麻将 + v0.1.1 打磨全收官，38/38 全绿）
- **Phase 0（底座 + 骰子切片）**：✅ **已 PASS**（7/7）。
- **Phase 1a~1d（麻将核心引擎/UI/存读档/音效引导）**：✅ **已 PASS**（32/32，含 M1 坏档回滚、跨标签页冲突写锁、WebAudio 降级、番型速查表、新手引导）。
- **v0.1.1 实机打磨（Phase 1e）**：✅ **已 PASS**（6/6，合计 **38/38 全绿**，DS 2 轮复审 PASS）：手牌改为恒定单排+摸牌右置分离、白板去中间“白”字、状态栏增二段确认 `RESTART_ROUND` 重开本局、`shell/app.js` 接一键热更新（`/api/extensions/version` + GitHub 零缓存检查 + `/api/extensions/update` + 无缝 `hotReload()` 保留打开状态与暂停/外部锁，冲突锁或未落盘强制拦截）。
  - **教训**：热更新前必须校验 `isConflictLocked()` 与 `flush()` 后的 `isDirty()`，且在 `hotReload()` 紧前面现拍含暂停与外部锁的快照；`hotReload() !== true` 与中途 `cleanup()` 必须 `AbortController` 取消并清理 restore flag。

## 下一步动作（Phase 2：大富翁）
1. 跑 `cd /root/workspace/项目/st-pocket-arcade && npm test` 确认 38/38 全绿。
2. 开工 **Phase 2（单机大富翁）**：先冻结大富翁规则文档（棋盘格数、买地/升级/过路费/机会命运卡/坐牢/破产判定、纯 JSON 状态机 Schema、3-AI 策略与 360px 竖屏棋盘交互），再分引擎+压测与 UI 联调落地。
3. 交 DS 交叉二审拿到 **PASS**，再进 **Phase 3~5**（空当接龙 → 泡泡龙 → 打砖块）。
