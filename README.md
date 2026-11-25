# 围棋布局训练工具

纯前端 Web 的「19 路布局试摆板」：可自由试摆或黑白轮流，点交叉点落子，观察本手的局部势力变化；右键棋盘或点击「撤销一手」再试。

**当前状态：首版为纯前端原型。** Git 仓库已在本地初始化，尚未配置远程地址。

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
- 项目与目录规范：[AGENTS.md](AGENTS.md)

## 目录

- `docs/research/` 调研
- `docs/product/` 产品
- `docs/design/` 设计
- `docs/decisions/` 决策
- `code/` 源码
- `reference/` 参考资料
