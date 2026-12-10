你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里对一项已经实现并经过几轮修正的需求做两处改动。本轮是【修正轮 5】：只做下面的任务 A 和任务 B，不做别的。

第一步：按顺序读这些文件（UTF-8）：
1. 委托单（红线、工作现场、状态文件约定）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 用户纠正原文（逐字，看「纠正 5」）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/corrections.md
3. worktree 内的 run-report.md，只读这几处：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/run-report.md
   - 「修正轮 1」小节里「修复 1 / 修复 2」两行与「自主决策留痕」第 8–9 条（滚轮的根因与现有做法）；
   - 「开发轮 2」小节里加载态（LoadingOverlay）接入的记录。
   其余小节不必读。需要背景时再查草案：D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考，不要在里面写任何东西）
Node 22 的用法、dev server 的起法与清理见委托单 §2。5200 端口上的 dev server 是派发方给用户看的，不要动它；你自己起服务用 5199 或 5211。
技能集：不调用任何流程类技能，直接按下面的任务改。

【任务 A】宫格拼图和长拼图的滚轮也修
- 背景：修正轮 1 只在胶片条舞台（CollageStage 的 lockSwap）下把滚轮改成了原生非被动监听——指针落在有命中框的格子上时只缩放、不滚动页面。宫格拼图 / 长拼图没有 lockSwap，仍走 React 的 onWheel + preventDefault()（被动监听，不生效），所以缩放的同时页面也在滚。
- 要求：把同样的行为放开给宫格拼图 / 长拼图（以及它们的全屏编辑，如果也走 CollageStage）：指针在格子上滚滚轮只缩放、页面不滚；指针在格子之外（间隙、画布空白、页面其它区域）滚，页面照常滚。
- 顺手排查：全仓搜一下还有没有别处用 React onWheel + preventDefault() 做缩放的（例如逐张边框的裁剪舞台、观片台、ColorWalk）。有的话本轮不要改，在最终回复和 run-report 里列出来交用户决定。
- 自检：用无头 Edge 派发真实滚轮事件，在宫格拼图页、长拼图页各测一次——格子上滚：缩放变化、页面 scrollY 不变；格子外滚：页面滚动。

【任务 B】耗时操作的 loading 应用到其它模板
- 背景：本需求新增了通用组件 src/components/LoadingOverlay.tsx（半透明遮罩 + 转圈 + 文案；page 模式整页遮罩并拦截操作）和 src/index.css 里的 loading-overlay / loading-spin 样式，目前只接在入口的胶片条卡片和胶片条编辑页。其它模板页的耗时操作还是旧的文字提示：
  - 宫格拼图 CollagePage、长拼图 LongStitchPage：导入靠 store.loading + 空状态文案「正在导入照片…」；导出靠按钮文案「导出中…」+ 禁用控件；
  - 逐张边框编辑页（EditorPage / Editor / ExportBar 等）：导出靠 store 的 exporting；
  - ColorWalkPage：busy 字符串状态 + 舞台上的文字（⏳「正在读取照片…」、.cw-stage__busy，按钮「取色中…」「导出中…」）。
- 要求：
  1. 先盘点：把每个模板页的耗时操作列出来（导入、导出、全尺寸渲染、取色等），写进 run-report；
  2. 给这些操作接上 LoadingOverlay：有明确「区域」的（舞台、预览、缩略图条）盖在区域上；导出这类整页禁用的用 page 模式。原有的禁用逻辑、状态判断一律保留，只换显示；原有文案的意思不变，可以沿用原句；
  3. 现成有计数的就带上进度（例如逐张批量导出「第 i / N 张」）；没有现成计数的不为它新造进度机制；
  4. 任何耗时操作无论成功、失败还是被取代，结束都必须撤掉遮罩；
  5. 只动界面显示：各模板的渲染输出、导出结果、文件命名一律不变。LoadingOverlay 本身尽量不改；确需改只能加可选属性、默认行为不变，胶片条页面不能受影响；
  6. 观片台不是模板，本轮不动。
- 自检与门禁：scripts/smoke.mjs 与 scripts/smoke-colorwalk.mjs 里有对这些页面的断言（文案、按钮状态）。改完自起 dev server 实跑，两个都要通过；断言如果需要同步（例如原来靠「导出中…」按钮文案定位），只改定位方式，不放宽检查。视觉不派验证代理；用无头 Edge 的手机视口各看一次——没有未捕获异常、遮罩能正常撤掉即可。

做完之后的门禁（命令与结果写进 run-report）：
- npm test 全绿（本轮开始前 40 个文件 / 1061 个用例）；npm run build 通过；
- node scripts/smoke.mjs <地址> 与 node scripts/smoke-colorwalk.mjs <地址> 全部通过。

状态文件：开工时把 handle/meta.yml 的 stage 置为 fix-5，全部完成后置为 done；run-report 追加「修正轮 5」小节（两件事的做法、改动文件、耗时操作盘点表、自主决策、用户怎么验）；plan.md 追加一行。

临时文件：如需探针脚本，放系统临时目录，尽量少留；rm -rf 被硬禁所以你不能删，结束时把留下的路径列进最终回复。

权限分层（工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。

退出点：需要用户决策且上面没给口径的事 → 写 questions.md、stage 置 questions → 立即退出；被环境问题卡住或同一问题 3 次尝试仍失败 → stage 置 blocked，run-report 写明 → 退出；两件事做完且门禁全绿 → stage 置 done → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 15 行的中文——
① 结束时的 stage；② 任务 A：做法一句话、自检结果、排查到的其它同类位置；③ 任务 B：接入清单（每个页面哪些操作、盖在哪里）一行一条；④ 改动文件清单；⑤ 门禁：npm test（文件数 / 用例数 / 是否全绿）、npm run build、smoke、smoke-colorwalk；⑥ 自主决策条数、待答疑问条数（0 就写 0）；⑦ 留在系统临时目录的路径与遗留。不要粘贴代码、diff 或测试日志。
