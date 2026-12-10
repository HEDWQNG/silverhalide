你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里实现一项已经出好实施草案的需求。本轮是【开发轮 1】。

第一步：按顺序完整读完这三份文件（UTF-8），之后严格照它们执行：
1. 委托单（最高优先级，冲突时以它为准）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 实施草案（需求真源）：
   D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md
3. 侦察简报与澄清记录：
   D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/explore.md

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考，不要在里面写任何东西）

技能集：不调用任何流程类技能（不跑 muc-ws / at-* 的需求流程），直接按委托单 §4 开发。

本轮范围（委托单 §4「轮次划分」的开发轮 1）：草案 §5.1 实施顺序的步骤 1–3——
① 模板登记 + 几何纯函数 + 单测；
② 渲染：先抽 drawPerforationRects（现有渲染单测一行不改、全绿），再写画窗口函数与 mock 断言；
③ store + 入口分流 + 空壳编辑页，并同步既有断言 9 → 10（含 scripts/smoke.mjs 的期望表）。
步骤 4–6 不在本轮，不要提前做。

权限分层（开发轮；工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。

退出点与疑问退出点：见委托单 §7。遇需用户决策 → 写 questions.md、stage 置 questions → 立即退出；本轮范围完成 → stage 置 step3-store-entry、run-report 追加轮次小结 → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 30 行的中文摘要，只写这六项——
① 结束时的 stage；② 改动文件清单（路径，新增标 +）；③ 门禁：npm test（文件数 / 用例数 / 是否全绿）与 npm run build；④ 自主决策条数，以及最值得用户知道的 1–3 条；⑤ 待答疑问条数（0 就写 0）；⑥ 遗留与给下一轮的提示。
不要粘贴代码、diff 或测试日志。
