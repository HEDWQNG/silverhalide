# 委托单 · 20261209-film-strip-adjacent-frames · filmHub

> 派发方：at-jarvis（单仓手工等价），2026-12-09
> filmHub 不是索引仓库、没有 RULES.md「子仓库红线」小节，红线统一见 §3。
> 需求一句话：给银盐（Silverhalide）新增边框模板「135 黑边全齿孔」——把至少 3 张图排成一条 35mm 胶片条，既能导出整条拼接长图，又能导出当前选中图的截取图（两侧露出相邻图）。纯前端。

## 1. 需求范围

**需求真源**：实施草案。§1 功能范围、§2 架构与系统边界、§4.1 的 36 条业务规则、§5.1 的交付要点 / 实施顺序 / 测试要点都要落地。草案里标了【仅供参考】的 §3 数据结构与 §4.2 函数契约可以按实际情况调整，但 §4.1 的规则与 §1.2 的「不做」清单不得增减。

**输入文档（UTF-8，按顺序读完再动手）**

| 文档 | 绝对路径 | 用途 |
|---|---|---|
| 实施草案 | `D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md` | 需求真源 |
| 侦察简报 + 澄清记录 | `D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/explore.md` | 项目事实、代码锚点、用户已拍板的决策 |
| 参考图（只读） | `D:/my/filmHub/example/ex5.jpg` | 观感参考，只看内容区；不复制进仓库、不改写 |

同目录的 `solution-minimal-change.md` / `solution-robust-complete.md` 是出草案过程中的中间产物，与草案冲突时以草案为准。

**已经定死、不要再问的决策**（出处：`explore.md` §5 澄清记录）：截取图只导出当前选中一张；长边封顶 16384、失败减半重试两档；仅横向；长图预览固定片高 + 横向滚动；两侧露边不响应点击；卡片示例图留空占位；两侧保留宽度默认 14%、黑缝固定 2mm；首尾相连只影响截取图。

**不在范围**：草案 §1.2「不做」一行的全部；提交 / 推送；打包发布；真机测试（iPhone / Android / WebView2 的真机导出由用户人工做）。

## 2. 工作现场

| 项 | 值 |
|---|---|
| 工作目录（git worktree，分离头） | `D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames` |
| 基线 | `origin/main` @ `3c8a56e10b7c3b24dfdf7ccb683df96b214255d6` |
| 主检出（只读参考） | `D:/my/filmHub` |
| 索引侧台账（只读） | `D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/` |
| 技术栈 | React 18 + Vite 6 + zustand 5 + TypeScript + Canvas 2D；vitest（node 环境）；Windows 11 + Git Bash |

- **所有改动只落在 worktree。** 主检出里的 `.docs/`、`example/ex5.jpg` 没有入库，所以 worktree 里没有——需要时按绝对路径读，不要复制，更不要在主检出里写任何文件。
- worktree 是全新检出，`node_modules` 已由派发方用 Node 22 `npm ci` 装好；没有别的本地配置。
- **Node**：PATH 里的 node 是 14，跑不了测试与构建。每个 shell 命令先执行：
  `export PATH="/c/Users/Administrator/.local/nodejs/node-v22.19.0-win-x64:$PATH"`
- **dev server**：5173–5176 上可能有别人正在用的 dev server，不要动。需要起服务时自起独立端口：`npx vite --port 5199 --strictPort --host 127.0.0.1`（被占就换 5211），脚本显式传地址；用完按 PID 清理：`netstat -ano | grep <端口>` 找到 PID → `taskkill //PID <pid> //T //F`。
- **代码检索**：直接用内置 Read / Grep / Glob。本仓没有 `.codegraph/` 索引，也不在公司 NAS 镜像里，不要用 NAS 检索工具。
- 仓库根的 `IMPLEMENTATION_PLAN.md` 已入库，属于已合入的「观片台」需求，**不要覆盖、不要删**。本需求的计划写到 §5 的 `plan.md`。

## 3. 红线约束

**工具层硬拦（本轮已禁，也不要换别的方式绕过）**：`git commit`、`git push`、`rm -rf`、AskUserQuestion。

**仓库红线**

1. 不在主检出 `D:/my/filmHub` 里创建、修改、删除任何文件。
2. 不动 git 状态：不 commit / push / stash / reset / rebase / amend，不切分支；worktree 保持分离头，让改动留在工作区。
3. 不新增第三方依赖：不改 `package.json`、`package-lock.json`。
4. 既有行为逐像素不变：8 种逐张边框的渲染输出不变；编辑页「本图边框」下拉（`TEMPLATES`）仍是 8 项；拼图的 `MAX_COLLAGE_CANVAS_EDGE = 8192` 不动。16384 上限只用于本模板的导出。
5. 齿孔只复用 `src/lib/render.ts` 现有的柔边 sprite 算法（抽成导出函数），不另写孔形；抽出之后现有渲染单测一行不改必须全绿。
6. 预览里不出现任何一边超过 8192px 的位图（长图预览是逐帧小画布）。
7. 卡片示例图留空占位：不生成示例图、不登记样图、不动 `example/ex5.jpg`、不改 `scripts/make-sample.mjs`。
8. 顶部 Tab 的数字角标仍只统计逐张编辑的图片，胶片条不计入。
9. 不引入边字、白边、做旧效果；图片全程本地处理，不向任何外部地址发送图片或数据。

**工程红线**

10. 全部文档、注释、界面文案、日志用简体中文；代码标识符沿用仓库既有命名（英文）。
11. 渐进式小步：按 §4 的步骤顺序做，每一步结束都 `npm test` 全绿、`npm run build` 通过再进下一步；测试先行。
12. 不禁用、不跳过、不删既有测试来求绿；不用 `--no-verify`；不改测试断言去迁就实现——唯一例外是草案点名的「入口画廊 9 → 10」同步。
13. 不删除仓库已有的任何文件（删除需用户确认）。确实认为该删的，写进 run-report 的「建议」。
14. `npm test` 从仓库根收集所有 `*.test.ts`：临时 / 试探用的测试文件不得以 `.test.ts` 结尾；worktree 里不留 `.tmp-*` 之类的沙箱副本。
15. 视觉美感由用户自己看图验收：不派视觉验证 / 美学调参代理，不做像素级对照测量。自动化只保留三道门禁：`npm test`、`npm run build`、冒烟脚本 `scripts/smoke.mjs`。
16. 同一问题最多尝试 3 次，仍不过就停下，按 §7 退出，不要死循环。
17. 收尾要干净：自己起的 dev server 进程必须清理掉，不留后台进程。

## 4. 交付物、轮次与完成定义

**最终交付物**（草案 §5.1「各端交付要点」逐项）

1. 模板与入口：模板常量与标记字段；`GALLERY_TEMPLATES` 10 项（`TEMPLATES` 仍 8 项）；画廊分流到新回调；入口的张数校验、替换确认、导入 loading；页头「继续胶片条」；新卡片舞台留空占位。
2. 几何与渲染：`src/lib/filmStrip.ts`（窗口布局、孔位、像素换算、导出密度与降档、画窗口）；`render.ts` 抽出 `drawPerforationRects` 并导出圆角路径函数。
3. 状态：`src/store/filmStrip.ts`；从拼图 store 导出解码入库、释放资源、取景钳制三个辅助函数。
4. 编辑页：`FilmStripPage`、长图预览组件、截取图预览（复用 `CollageStage` + 默认关闭的开关）、设置控件、导出条。
5. 加载态：通用加载遮罩组件与转圈样式；入口、两个预览、导出四处接入。
6. 文档：README 功能列表补一条。

**测试**（草案 §5.1「测试要点」逐项）：纯函数直测、渲染 mock 断言、store 测试、既有断言同步（9 → 10，「卡片数」与「示例图数」拆开）、冒烟补一小段（喂 2 张 → 留在入口且有提示；喂 3 张 → 进入胶片条页，两个导出按钮可用）。

**轮次划分**（需求分三轮派发，每轮一个无头会话；本轮范围以提示词里的「轮次」为准）

| 轮次 | 范围（草案 §5.1 实施顺序的步骤） | 本轮做完的标志 |
|---|---|---|
| 开发轮 1 | 步骤 1–3：模板登记 + 几何纯函数 + 单测；渲染（先抽 `drawPerforationRects`，现有渲染单测一行不改全绿；再写画窗口函数与 mock 断言）；store + 入口分流 + 空壳编辑页；同步既有断言 9 → 10（含 `scripts/smoke.mjs` 的期望表） | 步骤 1–3 已完成；`npm test`、`npm run build` 全绿；轮次小结写进 run-report |
| 开发轮 2 | 步骤 4–5：两个预览 + 取景手势 + 设置控件；导出（自检 + 降档）+ 加载态 | 步骤 4–5 已完成；`npm test`、`npm run build` 全绿；轮次小结写进 run-report |
| 开发轮 3 | 步骤 6：全量门禁 + 独立审查与修复 + README；冒烟补一小段并实跑 | §4「完成」满足 |

**独立审查（开发轮 3 做）**：实现与门禁完成后，派一个**没有参与实现**的子代理做代码审查。给它的材料只有：本委托单路径、草案路径、worktree 路径，以及取 diff 的命令（`git status --porcelain`、`git diff`、未跟踪的新文件清单）——不要给它你的实现结论。让它对照草案 §2.3 系统边界与 §4.1 的 36 条规则逐条核对，并专找「歧义 / 内部矛盾 / 做不出来 / 验收不了」四类问题。审查子代理只读、不改代码；确认属实的问题由主会话修掉并重跑门禁，不采纳的写明理由。

**门禁**（所在轮次结束前必须实跑，命令与结果写进 run-report）

- `npm test`：全绿，记下测试文件数与用例数（基线见 §6）。
- `npm run build`：通过。
- `node scripts/smoke.mjs http://127.0.0.1:<端口>/`（开发轮 3）：通过，含新增小段。环境原因确实跑不了（Edge / CDP 起不来等）就如实写明原因与已尝试的命令，不要写「已通过」。

**完成 = 六项交付物 + 测试 + 三道门禁 + 独立审查都完成，且 run-report 写完。**

## 5. 状态文件（worktree 内，由被派发的会话维护）

目录：`D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/`

| 文件 | 内容 | 更新时机 |
|---|---|---|
| `handle/meta.yml` | 顶格两行 `stage:` 与 `updated:`（格式见下） | 每次阶段变化立即更新 |
| `plan.md` | 阶段表：阶段 / 目标 / 状态（未开始 · 进行中 · 已完成）/ 完成时间 / 该阶段的改动文件 | 首轮开工时建表，每步结束更新 |
| `questions.md` | 疑问清单：只放「待答项」，每条含 背景 / 问题 / 可选项 / 推荐 | 遇需用户决策时写，写完立即退出 |
| `run-report.md` | 运行报告：每轮一小节——改动文件清单、门禁结果（命令 + 结果 + 用例数）、自主决策留痕（每条：决策 / 理由 / 影响）、独立审查结论（轮次 3）、给用户的建议与人工验证步骤 | 每轮结束或阻塞时追加 |

`handle/meta.yml` 固定格式（前两行必须是这两个键，行首顶格，值不带引号）：

```yaml
stage: plan
updated: 2026-12-09T18:00:00+08:00
```

`stage` 只能取这些标识：
`plan` → `step1-template-geometry` → `step2-render` → `step3-store-entry` → `step4-previews` → `step5-export-loading` → `step6-gates-review` → `done`；
中途需要用户决策时置 `questions`，被环境或阻塞问题卡住时置 `blocked`。

**续做**：开工先读这四个文件（首轮不存在就新建）。文件已存在说明是续做——从 `plan.md` 里第一个未完成的阶段继续，不要重做已完成的阶段。

## 6. 基线（派发方在 worktree 里预跑，未改动前）

见本节末尾「基线记录」。

## 7. 退出点

到以下任一情形就**停止并退出**，不要等待、不要自问自答：

| 退出点 | 条件 | 退出前 |
|---|---|---|
| 本轮完成 | 提示词里写明的本轮范围做完 | `stage` 置本轮最后一步的标识，run-report 追加轮次小结 |
| 终态 | §4 的「完成」满足（仅开发轮 3） | `stage: done`，run-report 写完 |
| 疑问 | 遇到草案没定、且会影响实现方向的事（产品口径、不可逆取舍、两条规则互斥） | `stage: questions`，`questions.md` 写清待答项 |
| 阻塞 | 环境 / 依赖 / 基线问题导致无法继续，或同一问题 3 次尝试仍失败 | `stage: blocked`，run-report 写明卡在哪、试过什么、报错原文 |

疑问退出点的口径：**在交互会话里你会向用户提问的那一刻，就是这里该退出的那一刻**。能由草案、澄清记录或现有代码事实定下来的，不算疑问——自己定，并记进 run-report 的「自主决策」。

不自动衔接的事：提交 / 推送、真机测试、打包发布、示例图登记——都不做，留给后续轮次。

## 基线记录

派发方 2026-12-09 在 worktree（未改动、`npm ci` 之后）实测：

| 项 | 结果 |
|---|---|
| 基线提交 | `origin/main` @ `3c8a56e`（分离头） |
| `npm test` | 37 个测试文件、948 个用例，全部通过（约 5 秒） |
| `npm run build` | 通过；有一条既有的「chunk 大于 500 kB」警告，与本需求无关 |
| `scripts/smoke.mjs` | 基线未跑，由开发轮 3 实跑 |

对照口径：既有测试一个都不能少；用例数只增不减，增量都应来自本需求的新测试。
