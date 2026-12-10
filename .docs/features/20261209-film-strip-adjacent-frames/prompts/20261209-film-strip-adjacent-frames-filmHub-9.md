你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里处理一项已实现需求的收尾与追加。本轮是【修正轮 6】。上一个会话（修正轮 5）在做到一半时被强制中断，代码停在半成品状态：单测全绿，但 `npm run build` 报 TS6133（`src/components/LongStitchPage.tsx` 里 `stagePainted` / `stageDecodeError` / `onStagePainted` / `onStageDecodeError` 声明未使用）。本轮的任务是：把修正轮 5 没做完的收尾（任务 A），然后做用户追加的观片台加载遮罩（任务 B）。只做这两件事。

第一步：按顺序读这些文件（UTF-8）：
1. 委托单（红线、工作现场、状态文件约定）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 用户纠正原文（逐字）：看「纠正 5」「纠正 6」和「事故记录」：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/corrections.md
3. worktree 内的 run-report.md 的「修正轮 1」小节（滚轮修复的根因与做法）与「开发轮 2」小节（LoadingOverlay 组件与胶片条接入方式）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/run-report.md
4. 修正轮 5 的提示词（上一轮的范围与要求，部分已完成）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/prompts/20261209-film-strip-adjacent-frames-filmHub-8.md

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考）
Node 22 的用法、dev server 的起法与清理见委托单 §2。5200 上有一个 dev server（之前起的，可能已失效，不要依赖它）；你自己起服务用 5199 或 5211。
技能集：不调用任何流程类技能。

【任务 A】把修正轮 5 收尾
A1. 先读懂半成品：`git -C <worktree> diff` 看修正轮 5 留下的改动（CollagePage / LongStitchPage / CollageHubPage / CollageStage / collage.ts / collage.test.ts / index.css 等），以现有改动为准继续，不要推倒重来。
A2. 修好构建：`LongStitchPage.tsx` 里那四个变量是准备接「舞台首帧遮罩 + 解码失败提示」的，把 `CollageStage` 已有的 `onPainted` / `onDecodeError` 属性接上；`CollagePage.tsx` 已经接好的照它的样子做。删光图片后再加图要重新盖首帧遮罩；解码失败要撤遮罩并提示是第几张。
A3. 完成加载遮罩接入清单（修正轮 5 任务 B 的剩余部分）：
   - 宫格拼图 CollagePage、长拼图 LongStitchPage：导入、预览首帧、导出都要有遮罩（导入 / 首帧盖区域，导出 page 模式）；
   - 拼图入口页 CollageHubPage：检查已改的部分是否完整；
   - 逐张边框编辑 EditorPage（含 Editor / ExportBar 等子组件，按实际结构判断）：导入、导出接上；
   - ColorWalkPage：导入、取色、导出接上（原来的 busy 状态与按钮禁用保留，只把文字提示换成遮罩）。
   盘点表写进 run-report。只换显示：渲染输出、导出结果、文件命名不变；LoadingOverlay 尽量不改（确需改只能加可选属性、默认行为不变），胶片条页面不能受影响。观片台留给任务 B。
A4. 滚轮（修正轮 5 任务 A）：确认 `CollageStage` 的原生非被动 wheel 监听已放开给宫格拼图 / 长拼图（不再只在 lockSwap 下生效），且「格子上只缩放不滚页面、格子外页面照常滚」。用无头 Edge 真实滚轮事件在宫格拼图页、长拼图页各测一次。若修正轮 5 还没改这块，就按修正轮 1 的做法补上。顺手全仓排查还有没有别处用 React onWheel + preventDefault 做缩放（例如逐张边框裁剪舞台、观片台、ColorWalk），有就列出来，本轮不改。

【任务 B】观片台也接加载遮罩（用户原话「观片台也加下」）
B1. 盘点观片台的耗时操作，写进 run-report。派发方 grep 到的线索（以你读码为准）：
   - 导入照片上台：`src/store/lighttable.ts` 的 `loading`（三段式；并发导入时等最后一批结束才收起，失败提示跨批累计）；
   - 恢复上次的照片：`RESTORE_NOTICE`「正在恢复上次的照片，请稍候…」与恢复标志（恢复期间禁止导入）；
   - 分享对话框 `LighttableShareDialog`：`busy` 状态 + `phase.kind === 'working'` 时的「正在生成图片…」+ 按钮禁用。
   可能还有别的（片边检测、大图解码等），先盘点再接。
B2. 接入 LoadingOverlay：有明确区域的盖在区域上（舞台 / 托盘 / 对话框内）；恢复、导入这类期间整页不可操作的用 page 模式。原有禁用逻辑、状态判断一律保留；文案意思不变，可沿用原句。
B3. 特别留意：并发导入与「最后一批结束才收起 loading」的现有逻辑，遮罩不能提前撤，也不能卡住；任何耗时操作无论成功、失败还是被取代，结束都必须撤掉遮罩。
B4. 只动界面显示：观片台的 WebGL 渲染、持久化、分享图生成结果一律不变。

自检：
- 任务 A：用无头 Edge 跑宫格拼图、长拼图、逐张编辑、ColorWalk 各一遍（导入 → 看到遮罩出现并撤掉；导出 → 看到整页遮罩；无未捕获异常）。也看一眼宫格拼图 / 长拼图的格子滚轮与页面滚动。
- 任务 B：无头 Edge 实测导入若干张、返回入口再进来触发恢复、打开分享对话框生成图片；遮罩出现并能撤掉、无未捕获异常。WebGL 在无头 Edge 通常可用；不可用就如实写明哪项没测成，不要写「已通过」。
- 不派视觉验证代理。

门禁（命令与结果写进 run-report）：`npm test` 全绿（本轮开始前 40 个文件 / 1062 个用例，注意构建是红的，先修好构建）；`npm run build` 通过；`node scripts/smoke.mjs <地址>` 与 `node scripts/smoke-colorwalk.mjs <地址>` 全部通过（如果修正轮 5 改了断言的定位方式，只允许同步定位、不放宽检查）。

状态文件：开工把 `handle/meta.yml` 的 stage 置为 `fix-6`，完成后置为 `done`；run-report 追加「修正轮 6」小节（修正轮 5 收尾情况、两件事的接入清单、改动文件、自主决策、用户怎么验）；plan.md 追加一行。临时探针放系统临时目录，结束时列出留下的路径。

权限分层（工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。

退出点：需要用户决策且上面没给口径的事 → 写 questions.md、stage 置 questions → 立即退出；被环境问题卡住或同一问题 3 次尝试仍失败 → stage 置 blocked，run-report 写明 → 退出；两件事做完且门禁全绿 → stage 置 done → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 15 行的中文——
① 结束时的 stage；② 任务 A 收尾情况（构建是否恢复、各页面接入清单一行一条、滚轮实测结果、排查到的其它同类位置）；③ 任务 B 接入清单；④ 改动文件清单；⑤ 门禁：npm test（文件数 / 用例数 / 是否全绿）、npm run build、smoke、smoke-colorwalk；⑥ 自主决策条数、待答疑问条数（0 就写 0）；⑦ 留在系统临时目录的路径与遗留。不要粘贴代码、diff 或测试日志。
