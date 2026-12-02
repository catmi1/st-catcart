# 猫窝卡带 (CatCart) Progress

- **Version**: `0.7.13`
- **Status**:
  - **本版已发 v0.7.13**：修复 2048「撤回后再划同一方向，新生成方块位置与数字固定不变」的问题；`dispatchUndo` 不再把 `rngState` 回滚到 `previous.rngState`，改为保留当前前向随机流，撤回后重复同方向移动会继续消耗后续随机数生成新方块；4H 复审 LGTM，已推 `main`。
  - 保底逻辑：相同种子 + 相同含 `UNDO` 的指令序列仍纯确定性回放；旧存档（快照无 `rngState`）继续通过校验与迁移，存档 schema 未变。
  - **下一步**：真机回归 2048 撤回救命与手机端整体试玩。
- **Verification**: 串行全量 `node --test --test-concurrency=1 test/*.test.mjs` 实测 `563/563` 通过、0 失败 0 跳过；`git diff --check` 干净；`PROGRESS.md` ≤ 35 行。
- **Lesson**: 撤回只应回滚棋盘/分数，不能回滚随机流；否则“同种子确定性”会变成“同种子必出同一方块”，把撤回救命变成必死。