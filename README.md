# 手·势 / Go Influence Lab

一个围棋学习与探索工具，帮助棋手理解落子如何改变局面，培养对棋形、势力和全局的判断。

A tool for learning and exploring Go, designed to help players understand how moves shape the board and build intuition for shape, influence, and whole-board play.

纯前端 Web 的 19 路围棋布局训练工具：可自由试摆、黑白轮流出招（提子/禁入/简单劫生效）或开启完整规则对局；右键棋盘可撤销。规则对局支持提子、禁入、简单劫、停着和数子，三个模式均可显示棋子手数，并常驻展示黑白双方势力汇总（可收起）。

顶栏另设独立的**「棋谱研习」**原型工作区：内置 3 个原创 19 路教学棋例（布局方向、连接/断点含合法提子、厚薄/取舍），支持逐手进退、手数切换、研习点先提问（可选一手预测或先不猜）、揭示示范着与原创编辑讲解（棋形/棋势分列）以及同基准按规则试下一手；返回原工作区时原模式与盘面完整保留。研习原型暂不引入第三方棋谱与 SGF 导入，势力层默认关闭，仍仅作几何模型示意（非地盘、非胜率、非棋手判断）。

**当前状态：首版为纯前端原型。**

## 本地运行

需要 Node.js 22.12+（推荐 Node.js 24）及 npm。在项目根目录执行：

```bash
cd code
npm ci --include=dev
npm run dev
```

打开终端显示的本地地址。执行 `npm test` 运行单元测试，执行 `npm run build` 检查类型并生成 `code/dist/` 静态产物。

## 从哪里开始

- 第一阶段调研：[docs/research/2026-11-25-01-第一阶段调研.md](docs/research/2026-11-25-01-第一阶段调研.md)
- [首版范围与验收](docs/product/2026-11-25-02-首版范围与验收.md)
- [首版实现设计](docs/design/2026-11-25-03-首版实现设计.md)
- [首轮试用反馈和更新后的验收](docs/design/2026-11-25-04-首轮试用反馈.md)
- [规则对局、数子与手数：范围与验收](docs/product/2026-11-25-05-规则对局数子与手数.md)
- [侧栏操作与文案](docs/design/2026-11-26-01-侧栏操作与文案.md)
- [同局面 A/B 试下](docs/product/2026-11-26-02-同局面AB试下.md)
- 项目与目录规范：[AGENTS.md](AGENTS.md)

## 目录

- `docs/research/` 调研
- `docs/product/` 产品
- `docs/design/` 设计
- `docs/decisions/` 决策
- `code/` 源码
- `reference/` 参考资料
