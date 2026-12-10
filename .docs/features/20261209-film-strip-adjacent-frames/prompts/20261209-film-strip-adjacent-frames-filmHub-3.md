你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里续做一项已经出好实施草案的需求。本轮是【开发轮 3】，也是最后一轮；前两轮已经完成草案 §5.1 实施顺序的步骤 1–5。本轮不做新功能，只收口。

第一步：按顺序完整读完这三份文件（UTF-8），之后严格照它们执行：
1. 委托单（最高优先级，冲突时以它为准）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 实施草案（需求真源）：
   D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md
3. 侦察简报与澄清记录：
   D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/explore.md

第二步：读 worktree 内的状态文件（委托单 §5）：handle/meta.yml、plan.md、run-report.md、questions.md（存在就读）。这是续做：步骤 1–5 已完成，不要重做；前两轮留在 run-report 里的「给下一轮的提示」要先看。

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考，不要在里面写任何东西）

技能集：不调用任何流程类技能（不跑 muc-ws / at-* 的需求流程），直接按委托单 §4 收口。

本轮范围（委托单 §4「轮次划分」的开发轮 3）：草案 §5.1 实施顺序的步骤 6——
① 冒烟补一小段并实跑：在 scripts/smoke.mjs 里补「点新卡片喂 2 张 → 留在入口且有提示；喂 3 张 → 进入胶片条页，两个导出按钮可用」，自起独立端口的 dev server 后实跑 node scripts/smoke.mjs <地址>（起法与清理见委托单 §2）；其余冒烟脚本（smoke-colorwalk / visual-check）若受本次改动影响，一并核对；
② 全量门禁：npm test、npm run build、冒烟脚本，命令与结果写进 run-report；环境原因跑不了的就如实写明原因与已尝试的命令；
③ 独立审查：按委托单 §4「独立审查」执行——派一个没有参与实现的子代理，只给它委托单路径、草案路径、worktree 路径与取 diff 的命令，不要给你的实现结论；确认属实的问题修掉并重跑门禁，不采纳的写明理由。如果没有可用的子代理工具，就在 run-report 里如实写「未能独立审查，改为逐条自查」并完成一遍逐条自查，不要写成已独立审查；
④ 对照委托单 §4「最终交付物」六项与草案 §4.1 的 36 条规则逐条自查，缺的补齐；
⑤ README 功能列表补一条（简体中文，与现有条目风格一致）；
⑥ 写完 run-report：三轮汇总、给用户的人工验证步骤（草案 §5.2 待核实事项里需要真机或用户看效果的几项）、建议。

权限分层（开发轮；工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。审查子代理同样只读：告诉它不要改任何文件、不要动 git。

派发方独立复核后补充的审查重点（交给审查子代理时作为「重点看这几处」，仍然不要给它实现结论）：
- 已有拼图的零回归：本轮需求改了 CollageStage.tsx、SortableThumbStrip.tsx、lib/save.ts、CollagePage.tsx、LongStitchPage.tsx，宫格拼图与长拼图的行为、文案、导出去向提示必须与改动前一致。
- 导出重试：上一轮把「原图解码抛错」也算作该档失败并降档重试（草案规则 28 没列这一条）。请评估它是否合理、会不会把真正的失败原因（比如某张图损坏）淹埋成「三次都失败」，以及最终报错能否让用户定位原因。
- 草案规则 14、15：窗口边缘切到的齿孔被画布自然截断；每一帧先按自己完整画幅的圆角矩形裁剪再画。请对照代码确认截取图与拼接长图里的孔位是同一张网格。

退出点与疑问退出点：见委托单 §7。遇需用户决策 → 写 questions.md、stage 置 questions → 立即退出；收口完成 → stage 置 done、run-report 写完 → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 30 行的中文摘要，只写这六项——
① 结束时的 stage；② 本轮改动文件清单（路径，新增标 +）；③ 三道门禁的结果：npm test（文件数 / 用例数 / 是否全绿）、npm run build、smoke；④ 独立审查：提出几条、修了几条、不采纳几条及理由；⑤ 自主决策总条数与最值得用户知道的 1–3 条；⑥ 待用户人工验证的步骤与遗留。
不要粘贴代码、diff 或测试日志。
