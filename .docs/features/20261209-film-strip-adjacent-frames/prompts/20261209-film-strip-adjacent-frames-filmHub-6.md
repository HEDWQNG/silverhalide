【修正轮 3 · 续接上一轮】用户看过修正轮 2 的效果后，又提了两条样式调整。原话逐字如下（已誊写在 corrections.md 的「纠正 3」）：

样式调整
1. 起伏弧度调小一些
2. 边缘可以不均匀分布一些微小锯齿

本轮只做这两条，尽快收口。委托单、红线、权限分层（禁 git commit / git push / rm -rf，禁向用户提问）、「5200 端口的 dev server 不要动」、状态文件约定，都与上一轮相同。

开工先确认上下文：读 D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames/.docs/features/20261209-film-strip-adjacent-frames/corrections.md 与同目录 run-report.md 的「修正轮 2」小节。如果你是新会话、不记得上一轮的实现，再读委托单 D:/my/filmHub/.docs/features/20261209-film-strip-adjacent-frames/dispatch/filmHub.md 和 D:/my/filmHub/.docs/solutions/20261209-film-strip-adjacent-frames/20261209-film-strip-adjacent-frames.md。工作目录是 D:/my/.worktrees/filmHub/20261209-film-strip-adjacent-frames（分离头 worktree，所有改动只落在这里）；主检出 D:/my/filmHub 只读。

派发方的理解（以你读码和实际渲染为准）：
1.「起伏弧度调小」指画幅边缘那层大起伏的幅度降下来：现在 STRIP_FRAME_EDGE_WAVE_MM = 0.15，建议先减到 0.08 左右；起伏间距 12mm 不动。出血量按常量推导，会自动跟着变；上一轮定下的「画幅间可见黑缝 2mm、可见画幅 36×24」不能破。
2.「不均匀分布的微小锯齿」指在大起伏之上再叠一层细小的锯齿状抖动：
   - 幅度很小（0.03–0.06mm 量级），比大起伏细得多；
   - 分布不均匀：有的段落密、有的段落几乎没有，不要沿边均匀排布；
   - 以帧序号为种子，确定、不闪烁，预览与导出一致；
   - 参数做成有名字的常量（幅度、疏密、不均匀程度），放在现有那几个常量旁边；
   - 建议只向内咬（边缘出现小缺口），不要让可见边缘超出名义画幅矩形而吃掉黑缝；
   - 遮罩分辨率与柔化：柔化宽度 0.18mm 会把太细的锯齿抹平，要让锯齿在导出图里看得见、在预览里不糊成一团；必要时提高遮罩最大密度或调整采样间距，但导出与预览耗时不能明显变长（上一轮留有性能数据，改完对照）。

验收：不做像素对照，视觉由用户自己看。纯函数部分用单测钉住：确定性、总偏移上限（起伏 + 锯齿，且不超出名义画幅矩形）、不均匀性（有的段落幅度为 0）。

门禁（命令与结果写进 run-report）：npm test 全绿（本轮开始前 40 个文件 / 1051 个用例）；npm run build 通过。冒烟不要求跑，派发方会对着 5200 自己跑。

状态文件：开工把 handle/meta.yml 的 stage 置为 fix-3，完成后置为 done；run-report 追加简短的「修正轮 3」小节（做法、改动文件、各常量最终默认值、自主决策、用户怎么验）。

退出点：需要用户决策且上面没给口径 → 写 questions.md、stage 置 questions → 立即退出；被环境问题卡住或同一问题 3 次尝试仍失败 → stage 置 blocked，run-report 写明 → 退出；两条做完且门禁全绿 → stage 置 done → 退出。不要挂起等待。

最终回复（派发方只读这一段）：不超过 12 行的中文——① 结束时的 stage；② 两条各一句话做法；③ 改动文件清单；④ 门禁：npm test（文件数 / 用例数 / 是否全绿）与 npm run build；⑤ 各常量的最终默认值；⑥ 自主决策条数、待答疑问条数（0 就写 0）与遗留。不要粘贴代码、diff 或测试日志。
