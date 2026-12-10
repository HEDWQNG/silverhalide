你是一个无人值守的无头开发会话（Claude Code，-p 模式），在独立 git worktree 里对一项已经实现的需求做一处小修正。本轮是【修正轮 2】：只做下面这一件事，不做别的，尽快收口。

第一步：按顺序读这些文件（UTF-8）：
1. 委托单（红线、工作现场、状态文件约定继续有效）：
   D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md
2. 用户纠正原文（逐字，看「纠正 2」）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/corrections.md
3. worktree 内 run-report.md 的「修正轮 1」小节，尤其是「自主决策留痕」第 1–5 条（画幅边缘遮罩的做法与默认值）：
   D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/run-report.md
草案只在需要时再查：D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md

工作目录：D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree；所有改动只落在这里）
主检出：D:/my/filmHub（只读参考，不要在里面写任何东西）
技能集：不调用任何流程类技能，直接改。
5200 端口上的 dev server 是派发方给用户看的，不要动它。

本轮要改的 —— 用户原话：「画幅间黑缝收窄为2mm」
- 现状：修正轮 1 把画幅边缘做成「向内收 + 起伏羽化遮罩」，画幅可见区四周各内收约 0.33mm（起伏幅度 0.15 + 柔化宽度 0.18），所以画幅之间可见的黑缝约 2.65mm，不是名义上的 2mm；上下同理，画幅可见高度不到 24mm，画幅与齿孔的距离也跟着变大。
- 目标：画幅之间可见的黑缝回到 2mm（平均意义，边缘仍保留起伏），也就是画幅可见区落回名义画幅矩形 36×24mm；上下黑带、画幅与齿孔的距离随之回到草案口径。截取图里中间画幅与两侧露出段之间的黑缝同样。边缘的起伏与柔化观感保持修正轮 1 的样子，四个参数常量的默认值不变。
- 建议做法（以你读码为准）：让图像向外出血——绘制矩形取「名义画幅矩形向外扩一个内收量（起伏幅度 + 柔化宽度）」，源图按 cover 规则相对这个出血矩形取 3:2 裁剪（取景的缩放、平移照旧作用在它上面），再盖同一层起伏羽化遮罩，可见边缘就落在名义画幅矩形上。遮罩本身不必重做。
- 连带要看的：
  ① 长图预览格与截取图舞台的解码尺寸——如果是按可见画幅算的，乘上出血系数，免得略糊；
  ② 单测里钉住「路径在画幅内 / 内收量」的断言同步到新行为，并补一条钉住「可见边缘落在名义画幅矩形、可见黑缝为 2mm」的断言；
  ③ 导出密度规则不变（按 3:2 裁剪区高度 ÷ 24mm），图像因此有约 2.7% 的放大，这是用户要的口径，写进自主决策即可。
- 范围：只动胶片条模板的画幅绘制与它的测试；其它模板、齿孔、拼图页面不碰。

做完之后的门禁（命令与结果写进 run-report）：`npm test` 全绿（本轮开始前是 40 个文件 / 1045 个用例）；`npm run build` 通过。冒烟脚本本轮不要求跑，派发方会对着 5200 自己跑一遍。

状态文件：开工时把 handle/meta.yml 的 stage 置为 fix-2，完成后置为 done；run-report 追加一个简短的「修正轮 2」小节（做法、改动文件、自主决策、用户怎么验）。

权限分层（工具层已硬拦，也不要换别的方式绕过）：禁止 git commit、git push、rm -rf；禁止向用户提问（AskUserQuestion）。

退出点：需要用户决策且上面没给口径的事 → 写 questions.md、stage 置 questions → 立即退出；被环境问题卡住或同一问题 3 次尝试仍失败 → stage 置 blocked，run-report 写明 → 退出；改完且门禁全绿 → stage 置 done → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 12 行的中文——① 结束时的 stage；② 做法一句话；③ 改动文件清单；④ 门禁：npm test（文件数 / 用例数 / 是否全绿）与 npm run build；⑤ 自主决策条数与最值得知道的 1–2 条；⑥ 待答疑问条数（0 就写 0）与遗留。不要粘贴代码、diff 或测试日志。
