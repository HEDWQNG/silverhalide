# at-jarvis 进度快照 · 20261209-film-strip-adjacent-frames

> 受理 2026-12-09

## 受理

- 输入：at-solution 草案 `.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md`（侦察简报与澄清记录：同目录 `explore.md`）。
- 形态：单仓（filmHub），纯前端。跨仓口径对齐关：不适用（单仓，草案已定死口径）。
- 受理路径：filmHub 不是 at-bootstrap 整备的索引仓库（README 无仓库索引表、无 RULES.md），`jarvis.py worktree create` 不可用。2026-12-09 用户选择「无头派发·按草案实施」——单仓手工等价：台账脚手架与状态查询仍用 `jarvis.py`，worktree 手建，执行链不走 muc-ws（未 fe-init），草案即委托单。

## 仓库与 worktree

| 仓库 | 主检出 | worktree | 基线 | 分支 |
|---|---|---|---|---|
| filmHub | `D:/my/filmHub` | `D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames` | `origin/main` @ `3c8a56e`（分离头） | 未建（`worktree status` 的 branch = `HEAD`，detached = true；开发轮保持分离头） |

- worktree 放在仓库外侧：放进去会被主检出的 `tsc` / vitest 扫到。
- 就绪：`npm ci` 已用 Node 22 在 worktree 内装好；基线 `npm test` 37 文件 / 948 用例全绿，`npm run build` 通过。
- 状态查询：
  `python "C:/Users/Administrator/.claude/skills/at-jarvis/scripts/jarvis.py" worktree status --root "D:/my" --repo filmHub --story-id 20261209-film-strip-adjacent-frames --json`

## 派发记录

| 轮次 | run-id | 类型 | 提示词 | 日志 | 结果 |
|---|---|---|---|---|---|
| 1 | `20261209-film-strip-adjacent-frames-filmHub-1` | 开发轮（步骤 1–3） | `prompts/…-1.md` | `runs/…-1.log`（退出码 `runs/…-1.exit`） | 已回收：exit 0，27.2 分钟，151 轮，`glm-5.4[1M]`，无权限拒绝，无疑问 |
| 2 | `20261209-film-strip-adjacent-frames-filmHub-2` | 开发轮（步骤 4–5） | `prompts/…-2.md` | `runs/…-2.log`（退出码 `runs/…-2.exit`） | 已回收：exit 0，31.8 分钟，140 轮，`glm-5.4[1M]`，无权限拒绝，无疑问 |
| 3 | `20261209-film-strip-adjacent-frames-filmHub-3` | 开发轮（步骤 6：冒烟 + 门禁 + 独立审查 + README） | `prompts/…-3.md` | `runs/…-3.log`（退出码 `runs/…-3.exit`） | 已回收：exit 0，32.1 分钟，117 轮，`glm-5.4[1M]`，无权限拒绝，无疑问；结束 stage = `done` |

| 4 | `20261209-film-strip-adjacent-frames-filmHub-4` | 修正轮 1（用户 2026-12-10 的 3 条样式调整 + 3 条修复） | `prompts/…-4.md` | `runs/…-4.log`（退出码 `runs/…-4.exit`） | 已回收：exit 0，85.2 分钟，203 轮，`glm-5.4[1M]`，无权限拒绝，无疑问；6 条全部已修（修复 3 已复现根因）；结束 stage = `done` |
| 5 | `20261209-film-strip-adjacent-frames-filmHub-5` | 修正轮 2（用户 2026-12-10：画幅间黑缝收窄为 2mm） | `prompts/…-5.md` | `runs/…-5.log`（没有 `.exit` 文件：派发命令末尾路径写错，任务报 exit 1；以日志为准） | 已回收：会话 success，32.6 分钟，115 轮，`glm-5.4[1M]`，无疑问；结束 stage = `done` |
| 6 | `20261209-film-strip-adjacent-frames-filmHub-6` | 修正轮 3（用户 2026-12-10：起伏弧度调小、不均匀的微小锯齿） | `prompts/…-6.md` | `runs/…-6.log`（退出码 `runs/…-6.exit`） | 已回收：exit 0，25.2 分钟，63 轮，`glm-5.4[1M]`，无疑问；结束 stage = `done`（用 `--resume` 续接修正轮 2 的会话） |
| 7 | `20261209-film-strip-adjacent-frames-filmHub-7` | 修正轮 4（用户 2026-12-10：锯齿随机化、边缘模糊减一点） | `prompts/…-7.md` | `runs/…-7.log`（退出码 `runs/…-7.exit`） | 已回收：exit 0，21.1 分钟，61 轮，`glm-5.4[1M]`，无疑问；结束 stage = `done`（续接同一会话） |
| 8 | `20261209-film-strip-adjacent-frames-filmHub-8` | 修正轮 5（用户 2026-12-10：宫格拼图 / 长拼图滚轮也修、耗时操作 loading 应用到其它模板） | `prompts/…-8.md` | `runs/…-8.log`（空日志） | 被中断（会话重启）：构建红，`LongStitchPage` 四个变量声明未使用；CollagePage / CollageHubPage 已接遮罩，EditorPage / ColorWalkPage 未接 |
| 9 | `20261209-film-strip-adjacent-frames-filmHub-9` | 修正轮 6（收尾修正轮 5 + 观片台加载遮罩） | `prompts/…-9.md` | `runs/…-9.log`（退出码 `runs/…-9.exit`） | 已回收：exit 0，11.7 分钟，144 轮，`deepseek-v4.1-flash-1017[1M]`（glm 通道两次 503，改用会话同一通道），无疑问；结束 stage = `done` |
| 10 | `20261209-film-strip-adjacent-frames-filmHub-10` | 修正轮 7（改名 135胶片条、登记示例图、批量导出截取图、版本 0.3.3） | `prompts/…-10.md` | `runs/…-10.log`（退出码 `runs/…-10.exit`） | 已回收：exit 0，11.4 分钟，126 轮，`deepseek-v4.1-flash-1017[1M]`，无疑问；结束 stage = `done` |

**修正轮 6（2026-12-10）** — 收尾被中断的修正轮 5 + 观片台加载遮罩；stage `done`。

- 修好构建（TS6133），长拼图补齐首帧遮罩与解码失败提示；加载遮罩接遍宫格拼图、长拼图、拼图入口、逐张边框（DropZone / ExportBar）、ColorWalk、观片台（导入盖托盘、恢复盖整页、分享生成盖预览区/对话框）。
- 滚轮实测：格子上缩放 1→1.12、页面 scrollY 不变；格子外页面正常滚；全仓无第二处 React onWheel+preventDefault。
- 改动文件：LongStitchPage、DropZone、ExportBar、ColorWalkPage、LighttablePage、LighttableTray、LighttableShareDialog、index.css。
- 派发方复核：`npm test` 40/1062、build、smoke 全过；HEAD 仍是分离头，红线未动。
- 自主决策 9 条；探针留在 `%TEMP%\filmhub-fix6\`（未删）。

**修正轮 7（2026-12-10）** — 纠正 7 的四件事；stage `done`。

| # | 事项 | 结果 |
|---|---|---|
| 1 | 模板名改「135胶片条」 | `FILM_135_STRIP` 的 name/shortName 精确改名，同步单测、冒烟期望表、注释；id 与导出后缀不变 |
| 2 | 登记用户示例图 | `SAMPLES[FILM_135_STRIP.id]` = `sample-film-135-strip.jpg`（8413×5880，原样不缩放）；样图 9→10，冒烟断言同步；入口 FCP 404ms，无布局问题 |
| 3 | 批量导出截取图 | 导出面板新增「批量截取图」组；`exportFilmStripCrops` 串行逐张、各自取景、三档降档、失败记序号继续、`uniqueFileName` 加 `_2/_3`、整页遮罩「第 i/N 张」、复用既有落盘分支（目录/iOS 分享/相册/下载） |
| 4 | 版本 0.3.3 | package.json、package-lock 根包两处、android versionName 0.3.3 + versionCode 8、macos Info.plist 两处 |

- 改动文件：`presets.ts`、`geometry.test.ts`、`TemplateGallery.tsx`、`FilmStripPage.tsx`、`filmStripExport.ts(+test)`、`export.ts`、`index.css`、`smoke.mjs`、`README.md`、`package*.json`、`android/app/build.gradle`、`macos/Info.plist`，以及 App/EntryPage/types/store/filmStrip 的注释同步；新增示例图。
- 派发方复核（2026-12-10）：`npm test` 40/1065 全绿、build 通过、对着 5200 实跑冒烟全过（入口 10 张卡片 / 10 张样图 4699KB）；版本号四处核对无误；批量实现通读（串行、快照、失败继续、同名去重）；HEAD 仍是分离头、红线未动、主检出未动、示例图原件未动。
- 遗留风险：iOS Web 批量分享沿用「先全部渲染再一次性分享」，36 张整卷时内存峰值高；2.9MB 示例图进入生产包；真机批量与整卷内存仍需人工验证一次。探针留在 `%TEMP%\filmhub-fix7\`（未删）。

纠正原文逐字誊写在 worktree 的 `.docs/features/20261209-film-strip-adjacent-frames/corrections.md`；派发方对每条的代码定位与处理要求在 `prompts/…-4.md`。其中「收尾图片边加黑色间隔条」按「首尾」理解、间隔默认取画幅间黑缝 2mm；缩略图条那条用户没说具体现象，修正轮先复现再修，派发方同时向用户补问现象。

开发轮 1–3 合计约 91 分钟、约 $44。开发与 review 已完成；按约定不自动衔接提交推送与真机测试。

轮次划分见委托单 §4：轮 1 = 步骤 1–3（模板 + 几何 + 渲染 + store + 入口 + 空壳页），轮 2 = 步骤 4–5（两个预览 + 导出 + 加载态），轮 3 = 步骤 6（全量门禁 + 独立审查 + README）。

派发命令（每轮同一条，换 run-id）：

```bash
cd "D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames" && claude -p "$(cat <提示词>)" \
  --model fable --permission-mode bypassPermissions \
  --disallowedTools "AskUserQuestion" "Bash(git commit:*)" "Bash(git push:*)" "Bash(rm -rf:*)" \
  --output-format json > <runs/日志> 2>&1; echo $? > <runs/退出码文件>
```

- bypassPermissions 是用户 2026-12-09 在对话里明确授权的（「用 bypassPermissions 的方式跑这个无头会话」），仅对本需求的无头派发生效。
- 模型必须显式传 `--model fable`：不传时无头会话落在默认模型 `deepseek-v4.1-flash-1017[1m]`，而用户本次会话用 `/model fable` 切到了 `glm-5.4[1M]`。

## 回收汇总

**开发轮 1（2026-12-09 17:28–17:55）** — 结束 stage：`step3-store-entry`；待答疑问 0 条。

- 新增：`src/lib/filmStrip.ts`（+ 单测 44 例）、`src/store/filmStrip.ts`（+ 单测 12 例）、`src/components/FilmStripPage.tsx`（空壳页，带缩略图条）。
- 修改：`templates/types.ts`、`templates/presets.ts`、`templates/geometry.test.ts`（画廊 9 → 10）、`lib/render.ts`（抽出 `drawPerforationRects`）、`store/collage.ts`（导出三个辅助函数）、`components/TemplateGallery.tsx`、`components/EntryPage.tsx`、`App.tsx`、`scripts/smoke.mjs`（期望表 9 → 10，未实跑）。
- 会话自报门禁：`npm test` 39 文件 / 1005 用例全绿；`npm run build` 通过；`render.test.ts` 零改动。
- 派发方独立复核（同日）：重跑 `npm test` 39 / 1005 全绿、`npm run build` 通过；HEAD 仍是分离头 `3c8a56e`；`package.json`、lock、`render.test.ts`、`IMPLEMENTATION_PLAN.md`、`MAX_COLLAGE_CANVAS_EDGE`、`make-sample.mjs` 均未改动；主检出未动；无残留 dev server。

## 自主决策留痕（轮 1 共 11 条，全文在 worktree 的 run-report.md）

最值得用户知道的三条：

1. 6 张拼接长图的高度取 **2537**，不是草案表格里的 2538——草案表格是约数（35 × 16384 ÷ 226 = 2537.35）；3 张 5120、36 张 420、截取图 8347×5833 与草案一致。
2. 画窗口 API 拆成 `createStripSurface → drawStripFrame → drawStripHoles`，`renderStripWindow` 是它们的一次性组合——为了满足「导出逐张解码、画完即释放」。
3. 可用图片不足 3 张时不写入 store，已有胶片条原样保留（按草案流程 A）。

其余：标记字段用布尔 `strip?: boolean`、几何常量全从模板读；孔位相位 0.385mm 等价于每帧 8 孔居中；降档序列在尺寸不变时去重；提示统一放 store 的 `notice`；新文件换行符统一为 CRLF。

**开发轮 2（2026-12-09 17:57–18:29）** — 结束 stage：`step5-export-loading`；待答疑问 0 条。

- 新增：`src/components/FilmStripPreview.tsx`（长图预览）、`src/lib/filmStripExport.ts`（+ 单测：自检 + 降档 + 串行解码、两种导出与文件名）、`src/components/LoadingOverlay.tsx`。
- 修改：`FilmStripPage.tsx`（补全两个预览、取景手势、滑块与首尾相连、导出条、三处遮罩）、`lib/filmStrip.ts`（+10 例单测）、`CollageStage.tsx`（默认关闭的 `lockSwap`、`swapSourceId` / `onSwap` 改可选、零尺寸命中框不渲染、`onPainted`）、`SortableThumbStrip.tsx`（`disabled`）、`TemplateGallery.tsx`（入口导入遮罩）、`lib/save.ts`（导出 `saveTargetMessage`）、`CollagePage.tsx` 与 `LongStitchPage.tsx`（改用它，文案不变）、`App.tsx`、`index.css`。
- 会话自报门禁：`npm test` 40 文件 / 1031 用例全绿；`npm run build` 通过；冒烟未跑、未改。
- 派发方独立复核（同日）：重跑 `npm test` 40 / 1031 全绿、`npm run build` 通过；HEAD 仍是分离头 `3c8a56e`；红线文件均未改动；`TEMPLATES` 仍是 8 项；主检出未动；无残留监听。逐个看过对已有拼图文件的改动，都是向后兼容的加法（新属性带默认值、私有函数合并为导出函数且文案不变），宫格拼图与长拼图调用方不传新属性。

轮 2 自主决策 15 条，最值得用户知道的三条（全文在 worktree 的 run-report.md）：

1. **原图解码抛错也算该档失败、降档重试**——草案规则 28 没列这一条，是为移动端内存紧张留的余地；已列为轮 3 独立审查的重点（会不会淹埋真正原因）。
2. **长图预览的解码分辨率随取景放大倍数提高（封顶 2 倍）**——草案只说按显示尺寸；不放大时 4 倍取景的那一格在长图里明显糊。属可否决的微调（`stripPreviewDecodeScale`）。
3. **导出画布用 `willReadFrequently: true` 创建**，自检判「不透明黑」用容差 RGB ≤ 8、回读四角 + 中心 5 点。

其余：`CollageStage` 开关叫 `lockSwap`；长图预览格子边界各取整一次保证严格相接；降采样用 `createImageBitmap` 并在失败时回退 `<img>`；进度回调每档先报一次、降档时界面显示「尺寸过大，降档重试 …」；预计尺寸与导出共用同一方案函数；首帧遮罩按「挂载后第一次画出」撤；安卓返回键沿用观片台的 `backRef` 模式；视口缓冲 240px；电脑左右两栏 2:1、手机单列堆叠。

**开发轮 3（2026-12-09 18:31–19:03）** — 结束 stage：`done`；待答疑问 0 条。

- 改动：`scripts/smoke.mjs`（+ 胶片条段）、`README.md`（功能列表 +1）；审查修复涉及 `lib/filmStrip.ts`、`lib/filmStripExport.ts`、`CollageStage.tsx`、`FilmStripPage.tsx`、`FilmStripPreview.tsx`、`App.tsx`、`index.css`，并补了单测。
- 独立审查（只读子代理，只给委托单 / 草案 / worktree 路径与取 diff 的命令）：提出 10 条——0 阻断 / 2 应修 / 8 建议；采纳并修 7 条、部分采纳 1 条、不采纳 2 条。三个重点结论：已有拼图零回归未发现差异；截取图与拼接长图是同一张相位锚定的孔网格；圆角裁剪先于 `drawImage`。
  - 应修并已修：截取图预览里图片解码失败时「正在生成预览…」永久盖住；只剩 1 张且勾选「首尾相连」时两侧露边变成可操作。
  - 不采纳：「解码失败不降档直接报错」（保留移动端内存紧张时的降档，但报错改为带「第 N 张图片解码失败」、降档文案带真实原因）；「冒烟补点导出」（真实下载行为随环境变化）。
- 会话自报门禁（审查修复前后各跑一遍）：`npm test` 40 文件 / 1035 用例全绿；`npm run build` 通过；`scripts/smoke.mjs` 全部通过（含胶片条段）；`smoke-colorwalk.mjs` 通过；`visual-check.mjs` 未跑（截图脚本会往 worktree 写文件）。
- 派发方独立复核（同日）：重跑 `npm test` 40 / 1035 全绿、`npm run build` 通过；**亲自对着 worktree 的 dev server（5200）实跑 `scripts/smoke.mjs`，20 段全部通过**，含胶片条段（喂 2 张留在入口并提示；喂 3 张进入胶片条页，长图 3 格、命中框只有中间画幅、两个导出按钮可用、返回入口可「继续胶片条」）。HEAD 仍是分离头 `3c8a56e`、0 个新提交；红线文件均未改动；worktree 内无 `.tmp-*`；主检出未动；冒烟临时目录与无头 Edge 进程数与派发前相同（原有 6 个目录、7 个 11-25 启动的进程，非本次产生，未动）。

轮 3 自主决策 7 条，最值得知道的两条（全文在 run-report.md）：

1. **只剩 1 张时「首尾相连」不生效**：两侧留空、画布宽度不变，只有中间画幅响应手势——草案没定义这个边角。
2. **冒烟不点导出按钮**：点导出会触发真实下载，行为随环境变化会让门禁不稳定；委托单对冒烟的要求已满足。

其余：冒烟胶片条段插在相机相框段与移动端段之间；README 条目放在「相机相框」之后；解码失败修法用新增 `onDecodeError` 而不是让 `onPainted` 兼报失败；不属于本会话的进程与临时目录未清理。

**修正轮 1（2026-12-10）** — 用户看过效果后提 3 条样式调整 + 3 条修复；结束 stage：`done`；待答疑问 0 条。

| # | 用户纠正 | 结果 | 要点 |
|---|---|---|---|
| 样式 1 | 画幅边缘太平滑，加一点边缘模糊、不规则 | 已修 | 画幅改为「取景绘入 + 黑底羽化起伏洞遮罩」，预览与导出共用；起伏以帧序号为种子，确定不闪 |
| 样式 2 | 截取图预览里的黄框取消 | 已修 | 仅胶片条舞台（`lockSwap`）下去掉选中 / 悬停描边，拼图页黄框不变 |
| 样式 3 | 导出拼接长图首尾加黑色间隔条 | 已修 | 窗口 [0, 38n−2] → [−2, 38n]，首尾各 2mm 纯黑；长图预览首末格同步；截取图不变 |
| 修复 1 | 长图预览鼠标滚轮不响应 | 已修 | 原生非被动 `wheel` 监听，纵向滚轮换算成横向滚动；触控板横向手势与滚到头时不拦截 |
| 修复 2 | 截取图滚轮同时缩放和滚页面 | 已修 | 根因：React `onWheel` 是被动监听，`preventDefault()` 无效；`lockSwap` 下改原生非被动监听，拼图页未动 |
| 修复 3 | 缩略图条长按后鼠标移出区域外有 bug | 已修（已复现） | 根因：排序时 React 移动被按住的节点，浏览器释放指针捕获，之后事件不再送到它，拖拽态卡住；改为在 `window` 捕获阶段统一收尾 |

- 改动文件（均为修改）：`lib/filmStrip.ts`（+ 单测）、`lib/filmStripExport.ts`（+ 单测）、`FilmStripPreview.tsx`、`FilmStripPage.tsx`、`CollageStage.tsx`、`SortableThumbStrip.tsx`、`index.css`。
- 会话自报门禁：`npm test` 40 文件 / 1045 用例；`npm run build` 通过；`smoke.mjs`、`smoke-colorwalk.mjs` 全部通过；另用无头 Edge 真实鼠标 / 滚轮 / 触控事件实测了 6 条。
- 派发方独立复核（2026-12-10）：重跑 `npm test` 40 / 1045 全绿、`npm run build` 通过；对着用户的 dev server（5200）实跑 `scripts/smoke.mjs`，全部通过；HEAD 仍是分离头 `3c8a56e`、0 个新提交；红线文件未改动；无 `.tmp-*`；主检出未动；冒烟临时目录与无头 Edge 进程数与之前相同；用户的 dev server 仍在。**交互修复本身派发方没有亲手再测**，依据是修正轮的实测记录与派发方对 `SortableThumbStrip.tsx` 改后代码的通读。

修正轮 1 自主决策 12 条，最值得用户知道的四条（全文在 run-report.md）：

1. **样式 1 默认值**：起伏幅度 0.15mm、起伏间距 12mm、柔化宽度 0.18mm、四角圆角 0.15mm（草案原定 0.5，参考图四角接近直角）。都是 `src/lib/filmStrip.ts` 顶部的常量（`STRIP_FRAME_EDGE_*`、`STRIP_FRAME_CORNER_MM`）。
2. **画幅可见区四周内收约 0.33mm**：取景是 cover 裁切，画幅外没有像素可外扩，只能向内收；画幅间黑缝观感约 2.65mm。
3. **拼接长图导出尺寸变了**：6000×4000 原图下，3 张 16384×5120 → 16384×4943，6 张 → 16384×2493，36 张 → 16384×419。这是对草案规则 6 的修订。
4. **修复 3 改在共用组件里，宫格拼图 / 长拼图同样受益、同样有两处行为变化**：纵向拖离缩略图后松开不再触发选中（移出再移回、在原缩略图上松开仍选中）；鼠标在窗口外松开后回到页面，拖拽会话按取消收尾。排序判定与阈值未动。

**修正轮 2（2026-12-10）** — 用户原话「画幅间黑缝收窄为2mm」；结束 stage：`done`；待答疑问 0 条。

- 做法：图像向外出血 0.33mm（起伏幅度 + 柔化宽度），起伏基准线取名义画幅矩形；可见边缘落回 36×24，画幅间可见黑缝回到 2mm（会话自报真实渲染回读：三种密度下黑缝均值 1.999 / 1.999 / 2.003mm）。
- 改动文件：`lib/filmStrip.ts`、`lib/filmStrip.test.ts`（净增 6 例）。组件、导出、齿孔、拼图页、CSS 未动。
- 派发方独立复核（2026-12-10）：重跑 `npm test` 40 / 1051 全绿、`npm run build` 通过；对着 5200 实跑 `scripts/smoke.mjs` 全部通过；HEAD 仍是分离头 `3c8a56e`、0 个新提交；红线文件未改动；主检出未动；5200 仍在。
- 自主决策 7 条，值得知道的：
  1. 长图预览格的格界移到黑缝正中（否则左缘的出血会被截成直亮边），选中框因此框在画幅居中的位置，比之前左移约 1mm。
  2. 图像比修正轮 1 放大约 2.7%（导出密度规则未动，导出尺寸不变）；要 1:1 像素需改密度规则，留待用户拍板。
  3. 探针脚本留在系统临时目录 `%TEMP%\filmhub-fix2\`（未入库，`rm -rf` 被硬禁所以没删）。

**修正轮 3（2026-12-10）** — 用户原话「样式调整 1. 起伏弧度调小一些 2. 边缘可以不均匀分布一些微小锯齿」；结束 stage：`done`；待答疑问 0 条。

- 起伏：大起伏幅度 0.15 → 0.08mm，起伏间距 12mm 不动；出血量随之从 0.33 变成 0.26mm。
- 锯齿：在大起伏之上叠一层只向内咬的三角细齿，沿周长按约 18mm 的斑块在「有」与「几乎没有」之间切换，长短强弱与逐齿深浅以帧序号为种子。
- 常量最终默认值（`src/lib/filmStrip.ts`）：起伏幅度 0.08、起伏间距 12、柔化 0.18、圆角 0.15；新增锯齿幅度 0.05、齿距 0.6、不均匀斑块尺度 18。
- 改动文件：`lib/filmStrip.ts`、`lib/filmStrip.test.ts`（净增 7 例）。组件、导出、齿孔、拼图页未动。
- 派发方独立复核（2026-12-10）：重跑 `npm test` 40 / 1058 全绿、`npm run build` 通过；对着 5200 实跑 `scripts/smoke.mjs` 全部通过；HEAD 仍是分离头 `3c8a56e`、0 个新提交；红线文件未改动；主检出未动；5200 仍在。
- 自主决策 8 条，值得知道的：
  1. 锯齿只在导出图里看得见（实测齿深 0.03–0.046mm，3 张封顶的导出里约 4–6px），预览里不到 1px；想让预览也看得到要加大幅度或齿距。
  2. 「只向内咬」让可见黑缝平均比 2mm 宽 0.01–0.02mm（实测 2.005–2.018mm），没有做补偿。
  3. 不均匀的节奏固定为 3 段有锯齿、3 段几乎没有，随帧变化的只是段的长短与强弱。
  4. 探针脚本留在系统临时目录 `%TEMP%\filmhub-fix3\`（未入库，未删）。

**修正轮 4（2026-12-10）** — 用户原话「1. 锯齿太密集太规则了，随机一点，要有真实的质感 2. 画面边缘模糊减一点」；结束 stage：`done`；待答疑问 0 条。

- 锯齿：等距三角齿换成沿周长随机撒开的缺口——间距有成簇（0.3–0.9mm）、有稀疏（到 3mm）、还有整段光滑；深度多数很浅、少数接近上限，宽窄、倾斜、尖底或平底各不相同。仍以帧序号为种子，只向内咬。
- 柔化：宽度 0.18 → 0.12mm，沿边不变；出血量随之 0.26 → 0.20mm。
- 常量最终默认值（`src/lib/filmStrip.ts`）：起伏幅度 0.08、起伏间距 12、圆角 0.15、柔化宽度 0.12、缺口最深 0.05；新增最小间距 0.3、最大间距 3、光滑段典型长度 10。
- 改动文件：`lib/filmStrip.ts`、`lib/filmStrip.test.ts`（净增 3 例）。组件、导出、齿孔、拼图页未动。
- 派发方独立复核（2026-12-10）：重跑 `npm test` 40 / 1061 全绿、`npm run build` 通过；对着 5200 实跑 `scripts/smoke.mjs` 全部通过；HEAD 仍是分离头 `3c8a56e`、0 个新提交；红线文件未改动；主检出未动；5200 仍在。
- 自检图（真实渲染路径，110 px/mm 的四段边缘局部，派发方读过）：`C:\Users\Administrator\AppData\Local\Temp\filmhub-fix4\edge-zoom.png`——平缓起伏 + 偶发的小缺口簇 + 整段光滑，不再是等距锯条。
- 自主决策 9 条，值得知道的：
  1. 会话自报耗时与改前持平（3 张封顶的导出整窗改前 980–1144ms / 改后 922–1021ms）。
  2. 没叠带限噪声、没提高遮罩密度，理由在 run-report。
  3. 缺口仍只在导出图里看得见，预览下约 1px。
  4. 探针、自检图与实现文件备份留在系统临时目录 `%TEMP%\filmhub-fix4\`（未入库，未删）。

## 最终状态

- worktree：16 个已跟踪文件修改（+622 / −79 行）+ 新增 9 个文件（`lib/filmStrip.ts`、`lib/filmStripExport.ts`、`store/filmStrip.ts`、`FilmStripPage.tsx`、`FilmStripPreview.tsx`、`LoadingOverlay.tsx` 及 3 个单测），全部未提交；另有 worktree 内台账 3 个文件（`handle/meta.yml`、`plan.md`、`run-report.md`）同样未提交。
- 跨仓口径对齐关：不适用（单仓）。
- 部署与测试关：本轮没有部署动作，不出部署方案；真机导出等人工验证项列在 run-report.md「给用户的人工验证步骤」。

## 下一步（都要用户确认）

1. 视觉验收：worktree 的 dev server `http://127.0.0.1:5200/`（派发方所起，PID 37520）。
2. 提交推送轮：需要用户确认，并定分支——worktree 是分离头；主检出上的 `feature_oliver_20261209_135_film_scanning` 正被主检出占用且无独立提交。注意 `origin` 配了两个推送地址（GitHub 与 Gitee），推送会同时发到两边。
3. 真机人工验证：iPhone / Android / WebView2 各导一次 36 张长图；若移动端几乎必然在 16384 档先失败一次，是否改成起步档 8192 需用户拍板。
4. 卡片示例成品图：用户提供后在 `TemplateGallery.tsx` 的 `SAMPLES` 登记，并把冒烟期望表从留空改回有图。

## 疑问清单

无待答项。

## 备注

- 委托单未带 RULES.md「子仓库红线」（仓库没有该文件），红线由委托单 §3 的专项约束承担。
- 主检出上的手工分支 `feature_oliver_20261209_135_film_scanning`（与 main 同提交、无独立提交）未被动用；分支与提交留到用户确认后的提交推送轮。
- 部署与测试关：本需求有真机导出的人工验证项（草案 §5.2），开发轮 3 回收后再出方案交用户确认。
