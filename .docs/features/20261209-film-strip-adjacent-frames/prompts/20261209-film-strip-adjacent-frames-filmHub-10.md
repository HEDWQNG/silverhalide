你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里处理一项已实现需求的新增事项。本轮是【修正轮 7】，做用户 2026-12-10 提的四件事：模板改名、登记示例图、批量导出截取图、版本号 0.3.3。只做这四件。

第一步：按顺序读这些文件（UTF-8）：
1. 委托单（红线、工作现场、状态文件约定）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 用户纠正原文（逐字，看「纠正 7」与前面的产品决策）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/corrections.md
3. worktree 内的 run-report.md 的「开发轮 2」「开发轮 3」小节（导出的实现与独立审查结论）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/run-report.md
4. 实施草案里与导出、命名、入口示例图有关的规则（§1.2、规则 24–32）：
   D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考）
Node 22、dev server 起法与清理见委托单 §2；自己起服务用 5199 或 5211，不要依赖 5200。
技能集：不调用任何流程类技能。

【任务 1】模板名改为「135胶片条」
- `src/templates/presets.ts` 里胶片条模板（id `film-135-strip`）的 `name` 与 `shortName` 改为精确的「135胶片条」（不带空格）。
- 同步所有按名字断言的测试与脚本：`src/templates/geometry.test.ts`（现在断言 `'135 黑边全齿孔'`）、`scripts/smoke.mjs` 的期望表（`{ name: '135 黑边全齿孔', ratio: '动态比例' }`）。
- 注释、文档里提到「135 黑边全齿孔」的地方按需更新为「135胶片条（135 黑边全齿孔）」或直接改名；不影响运行、但别留下明显误导。
- 全仓搜 `135 黑边全齿孔`，确认没有漏掉的界面文案（模块名 / id / 文件名不改）。

【任务 2】入口卡片使用用户提供的示例图
- 文件已在 worktree：`src/assets/samples/sample-film-135-strip.jpg`（8413×5880，RGB，约 2.9MB，未压缩，用户要求原样使用，不要缩放、不要覆盖、不要跑 make-sample）。
- `src/components/TemplateGallery.tsx`：import 这张图并登记到 `SAMPLES[FILM_135_STRIP.id]`，`width` / `height` 填真实像素（8413×5880）。按现有登记写法。
- 同步 `scripts/smoke.mjs` 的期望表与相关断言：卡片数量不变（仍 10 张），「已登记样图」由 9 变 10、总 KB 数会变（不只是编码后的实际大小，按脚本现有口径算）；原来对胶片条卡片「舞台留空」的断言改为「有样图」；`visual-check.mjs` 若有相关断言一并核对（不改行为）。
- 注意：这张图远超现有示例（长边 1440），入口页瀑布流卡片高度按比例撑开、懒加载；检查首屏与滚动是否正常（用无头 Edge 打开入口页，确认卡片能正常显示、没有布局错乱或未捕获异常），并在 run-report 里记下加载耗时与页面表现。若明显拖慢入口（例如超过 2 秒），不要擅自换图，把数据记下来交用户决定。

【任务 3】增加批量导出截取图
- 用户原话：「增加批量导出截取图功能」。这推翻了此前「截取图只导出当前选中一张」的拍板，以本条为准：保留现有的「导出截取图」（只导当前选中），新增「批量导出截取图」（按当前顺序导出全部）。
- UI：导出面板里在「截取图」这一组下面加一组「批量截取图」：说明「共 N 张 · 逐张保存」，按钮「批量导出截取图」；`N < 3` 时禁用，导出中禁用。
- 行为：按当前顺序逐张导出，每张用该图自己的取景（transform）与当前设置（retainPct / loop）快照；每张仍走现有的自检 + 降档重试（最多三档）。
- 落盘方式复用现有批量机制，不要新造格式：
  - 先读 `src/components/ExportBar.tsx` 的 `runAll` 与 `src/lib/export.ts` 里的批量辅助（`exportAllPerImage` / `exportAllToDirectory` / `exportAll` / `tryShareBatchOnIosWeb`、`needsDirectoryPicker` / `pickDirectory`），按平台照搬同样的分支（桌面浏览器逐张下载 / 可选目录，iOS Web 批量分享，Android 逐张保存相册，macOS 原生逐张）；
  - 不做 ZIP，除非现有辅助能零成本复用。
- 文件名：每张 `<源文件名>_film-135-strip.<扩展名>`（与单张截取图一致）。同名源文件要有去重策略（例如追加 `_2`），不能互相覆盖；写完把策略记进 run-report。
- 进度与加载态：整页遮罩 + 文字「正在导出截取图 第 i / N 张」（沿用页面现有的 busy 机制，新增一个 busy 类型，例如 `export-crops`）；导出期间增删、排序、取景、设置、返回入口全部禁用，安卓返回键同样拦住。
- 失败处理：单张失败按现有降档规则重试；仍失败就记下是第几张，继续导出其余张，结束时汇总提示（例如「已导出 N 张，第 3 张失败」）；全部失败才报错。不要因为一张失败中断整批。
- 逐张解码、画完立即释放、串行执行，内存峰值与单张导出同级（不要把 N 张原图同时解码）。
- 预计尺寸：批量组不必逐张预估，显示张数即可。

【任务 4】版本号改为 0.3.3
- `package.json` 的 `version`；`package-lock.json` 里根包的两处 `"version": "0.3.2"`（第 3、9 行附近，仅根包条目，别动依赖自身的版本）。
- `android/app/build.gradle`：`versionName "0.3.3"`，`versionCode` 7 → 8（Android 升级安装需要递增）。
- 全仓搜 `0.3.2`（排除 node_modules / dist / release），确认没有别处写死版本；有就一并按语义更新，并在 run-report 列出。

门禁（命令与结果写进 run-report）：`npm test` 全绿（本轮开始前以修正轮 6 结束时的数量为准，先记下来），`npm run build` 通过，`node scripts/smoke.mjs <地址>` 与 `node scripts/smoke-colorwalk.mjs <地址>` 全部通过。
自检（无头 Edge，真实事件）：入口页看到新卡片名与新示例图；胶片条页造 3 张图，点「批量导出截取图」，确认收到 3 个文件、文件名正确、进度文字出现、结束遮罩撤掉；单张「导出截取图」仍只出一张。批量下载的断言方式参考 `scripts/smoke.mjs` 里既有的逐张批量导出段。

状态文件：开工把 `handle/meta.yml` 的 stage 置为 `fix-7`，完成后置为 `done`；run-report 追加「修正轮 7」小节（四件事的做法、改动文件、同名去重策略、示例图加载表现、版本号各处清单、自主决策、用户怎么验）；plan.md 追加一行。临时探针放系统临时目录，结束时列出留下的路径。

权限分层（工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。

退出点：需要用户决策且上面没给口径的事 → 写 questions.md、stage 置 questions → 立即退出；被环境问题卡住或同一问题 3 次尝试仍失败 → stage 置 blocked，run-report 写明 → 退出；四件事做完且门禁全绿 → stage 置 done → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 15 行的中文——
① 结束时的 stage；② 四件事逐条一行（结果 + 关键做法）；③ 改动文件清单（新增标 +）；④ 门禁：npm test（文件数 / 用例数 / 是否全绿）、npm run build、smoke、smoke-colorwalk；⑤ 批量导出的落盘方式与同名去重策略、示例图加载表现；⑥ 自主决策条数、待答疑问条数（0 就写 0）；⑦ 留在系统临时目录的路径与遗留。不要粘贴代码、diff 或测试日志。
