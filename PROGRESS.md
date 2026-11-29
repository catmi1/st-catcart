# st-pocket-arcade 交接进度

- **项目路径**：`/root/workspace/项目/st-pocket-arcade`（纯单机零 API 酒馆扩展，手机 360px 竖屏优先）
- **冻结规则**：大众麻将规则见 `RULES.md`（136张：缺1门+1/缺2门+2、暗杠+2不破门清、明杠+1破门清、门清×2/自摸×2/门清自摸×4、庄家分在倍率外+1、一炮多响、牌墙摸尽流局、封顶64）
- **协作纪律**：每阶段必须我 + DS（优先 `[搭子]`/`[火山]`/wb 的 `4.1-flash`，严禁 `deepseek-official`）都审完确认 PASS，才进下一阶段。

## 当前阶段状态（Phase 1 麻将已全部收官，32/32 全绿）
- **Phase 0（底座 + 骰子切片）**：✅ **已 PASS**（7/7）。
- **Phase 1a（麻将核心引擎 + AI + 压测）**：✅ **已 PASS**（9/9，含 M1 全量互洽/负例校验、AI 20ms 硬熔断；1000 局压测 `p95=0.4ms, p99=0.8ms, max<19ms`）。
- **Phase 1b（360px 竖屏 SVG 麻将牌桌）**：✅ **已 PASS**（7/7）。
- **Phase 1c（存读档全链路与 Shell 联调 + 结算账单细化）**：✅ **已 PASS**（5/5，DS 3 轮复审 PASS：游戏级 `validateState` 坏档回滚、跨标签页冲突写锁+暂停+`skipPersist`、`visibilitychange`/`blur`/`pagehide` 统一外部锁、结算转账流水与浅色 AA/1.4.11 级联覆写）。
- **Phase 1d（麻将打磨收口）**：✅ **已 PASS**（4/4，合计 **32/32 全绿**，DS 2 轮复审 PASS）：
  - `shell/sound.js`：9 种区分音色的零资源 WebAudio 麻将合成音效（摸/打/吃/碰/杠/提示/胡/负/流局），构造器与 `resume`/`suspend`/`close` 全链路 `try/catch` 安全降级；
  - `games/mahjong/index.js` + `shell/storage.js` + `style.css`：由 `PATTERN_TABLE` 实时驱动的番型速查表（含 `supersedes` 消重、暂停态可看、Escape 捕获关闭）、首次新手轻引导（一键关闭经 `persist(true)` 同步 `remainingMs` 立即落盘、冲突锁警告、结算页重开 toast、`prefs.mahjongGuideDismissed` 兼容旧存档）。
  - **教训**：WebAudio `new AudioContext()` 与 `resume()` 可能同步抛错，必须全程 `try/catch` 否则会沿 `runCommand` 误触发对局 `onFatalError`；任何偏好立即落盘都应走游戏 `persist(true)` 先同步实时 `remainingMs`。

## 下一步动作（Phase 2：大富翁）
1. 跑 `cd /root/workspace/项目/st-pocket-arcade && npm test` 确认 32/32 全绿。
2. 开工 **Phase 2（单机大富翁）**：先冻结大富翁规则文档（棋盘格数、买地/升级/过路费/机会命运卡/坐牢/破产判定、纯 JSON 状态机 Schema、3-AI 策略与 360px 竖屏棋盘交互），再分引擎+压测与 UI 联调落地。
3. 交 DS 交叉二审拿到 **PASS**，再进 **Phase 3~5**（空当接龙 → 泡泡龙 → 打砖块）。
