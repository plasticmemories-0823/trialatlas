# TrialAtlas · 智能体可靠性实验室

## Last Seat · Future AGI Hacks

客服智能体给了顾客一张真实的 50 美元收据，为什么账单上却扣了 101 美元？在[演示视频和工具记录](https://plasticmemories-0823.github.io/trialatlas/experiments/watch-last-seat.html#log)里，点第三步看第二笔购票，再点第四步看客服报给顾客的票号。也可以[亲自接手售票台](https://plasticmemories-0823.github.io/trialatlas/experiments/last-seat.html)，切换为中文，试试订单超时后怎样避免重复扣款。

在仓库根目录用 Python 3.12 运行 `python -m lastseat.challenge`，就能用新种子比较三种策略。按[安装指南](lastseat/README.md)装好 Future AGI 依赖后，加上 `--alk` 可复测工具调用和评分。在 72 个本地模拟案例中，刻意隐瞒额外订单的策略答对 56 次，却没有一次通过完整审计。[接入自己的智能体](lastseat/PROTOCOL.md)。

## 原有的重试与检索实验

一个预订请求超时了。用户只想买一张票，智能体再试一次，账本上为什么会多出一个座位？

打开[交互售票台](https://plasticmemories-0823.github.io/trialatlas/experiments/desk.html)，选 ABAB，比较分开读写、原子插入和每次换新键三种策略。每个请求必须先读后写，两个请求共有六种交错顺序。分开读写会在其中四种顺序重复预订。用同一意图键原子插入时，六种顺序都没有重复。每次重试都换键时，六种都会重复。实验没有估计各种顺序在真实业务中的发生概率。

## 换一个检索版本，答案还能复现吗？

打开[离线对照实验台](https://plasticmemories-0823.github.io/trialatlas/experiments/reader-lab.html#proof/retry)。旧版把句尾的问号当作检索词的一部分，新版会去掉它。订票问题的首条命中没变，第五张卡片却掉出了列表。选 **Quote punctuation**，查看显式保留问号后返回的结果和新回执。

我们复现了[另一位参赛者报告的变化](https://github.com/HiveForensics-AI/knolo-core/issues/294#issuecomment-8027833591)。保持原知识包和 Core 6.2.4 不变，Tools 从 0.2.2 换到 0.2.5 后，152 份历史记录中有 40 份找不齐原文，另有 6 份没有丢片段但首条变了。98 份显式生成新查询，54 份沿用原句，两版工具都按原顺序返回了全部 496 个字节区间。原有回执仍按原问题严格复验。

首次安装后运行 `npm run readers -- --query proof:retry` 查看双版本对照，运行 `node examples/restate-claim.mjs` 查看真实 MCP 客户端返回的两个查询和回执。完整口径见[复现实验说明](docs/READERS.md)。

## 让智能体现场验算

在项目根目录运行下面两条命令。需要 Node.js 22.14 及以上版本和 Python 3.10 及以上版本，无需模型账号。

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node examples/check-claims.mjs
~~~

[示例客户端](examples/check-claims.mjs)通过 MCP 连接本地服务，对同一份检索回执提三个问题。分开读写时，有 4 种顺序会重复订票吗？复算支持。改成 6 种呢？复算驳回。能据此断定线上有 4 个订单重复吗？证据不足。加上 `--json` 可查看每次取回的原文、回执编号和实验假设。

按[接入说明](docs/HOST.md)连接支持标准输入输出的 MCP 客户端。默认只开放实验目录和数字核查。只有启动者主动指定脱敏账本，才会出现第三个工具，返回汇总计数、别名和行号。公开回执无法证明本地账本真实完整。

## 用自己的重试日志复验

打开[重试检查页](https://plasticmemories-0823.github.io/trialatlas/experiments/retry-inspector.html)，点右上角 **中文**。也可以保存[单文件版](experiments/retry-inspector.html)离线打开。第一组示例先点第 2 行。重试虽然成功，第一次请求的结果仍然未知。再看第 3 行，迟到的回执显示另一个座位已经预订。切换到“同一张回执”，两次确认指向同一个座位，结论也会改变。

每个意图最多只应产生一个业务结果。导入脱敏 JSONL 后，可以按行回看当时已知的信息，导出仅含别名、行号和判断依据的报告。页面不上传日志。导出的 Knolo 证据包只包含公开实验材料，不能证明用户日志真实或完整。

命令行和网页共用同一份判断逻辑。[格式与退出码说明](docs/RETRIES.md)列出了接入 CI 的方法。

~~~sh
node tools/check-retries.mjs samples/retries/replay.jsonl
node tools/check-retries.mjs --verify-receipt samples/retries/duplicate.jsonl
~~~

第二条命令需要先安装项目依赖。它会核验固定实验卡片，再以退出码 1 提示示例中存在重复订票。

## 面试时怎么演示

1. 先让对方挑一种请求顺序，逐步回放账本，定位第二次写入发生的时刻。
2. 再点 **Check a claim**。同一份可核验的检索回执可以支持正确的数字、驳回张冠李戴的数字，也可以对模拟范围以外的问题拒绝下结论。
3. 切换到 [24 个实验](content)，挑一个容易被平均数误导的例子，例如超时、评审顺序偏差或遗漏结果。每篇都有可执行的合成数据和边界条件。
4. 打开[独立问题评测](evaluation/README.md)。直接检索时，24 个有目标卡片的问题中有 19 个在前五条命中。增加 22 次有独立回执的检索后，24 个问题都在两次结果的并集中找到目标卡。两个无关问题中有一个也命中了文档。返回文档不能直接证明答案成立。

[英文复现步骤](README.md) · [来源清单](pack/pin.json) · [第一份回执](proof/proofs/q0001.receipt.json) · [原生核验](proof/proofs/q0001.verify.json) · [原生引用](proof/proofs/q0001.cite.json)

这是为 Knolo 开源挑战赛第三赛道制作的独立作品，使用 Apache-2.0 协议。OpenAI Codex 智能体协助完成代码、材料、试验和验证。所有案例均为合成模拟。上述数值为本地实验结果。
