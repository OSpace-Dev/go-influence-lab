# 手·势 / Go Influence Lab

一个围棋学习与探索工具，帮助棋手理解落子如何改变局面，培养对棋形、势力和全局的判断。

A tool for learning and exploring Go, designed to help players understand how moves shape the board and build intuition for shape, influence, and whole-board play.

打开应用先到主界面，不会直接进入棋盘。按想做的事选择：

| 入口 | 适合做什么 |
| --- | --- |
| 试摆 | 自由换色或黑白轮流，观察一手棋的势力变化；可在同一局面比较两个候选落点。 |
| 双人对局 | 在独立棋盘上按规则轮流落子；双方连续停着后，手动标死并确认中国数子结果。 |
| 棋谱研习 | 跟内置教学棋例学习，或导入本地 19 路 SGF 主线回放、试下。 |
| 人机对局 | 在本机与 KataGo 对弈，可设让子和贴目、请教一手，或从棋局库续下。其他三个入口不需要服务。 |

试摆与双人对局支持右键撤销、显示手数与查看双方势力。势力示意不是地盘或胜率，也不判断死活。

顶栏另设独立的**「棋谱研习」**原型工作区：内置 3 个原创 19 路教学棋例（布局方向、连接/断点含合法提子、厚薄/取舍），支持逐手进退、手数切换、研习点先提问（可选一手预测或先不猜）、揭示示范着与原创编辑讲解（棋形/棋势分列）以及同基准按规则试下一手；返回原工作区时原模式与盘面完整保留。内置棋例的势力层默认关闭，仅作几何模型示意（非地盘、非胜率、非棋手判断）。

同一工作区还可**导入本地 SGF 棋谱**（纯本地读取，不上传；仅主线、仅 19 路）。回放时任意手数都能点「从第 N 手试下」进入本地临时变化：锚点那一手固定不动，之后按规则连续试多手（提子/禁入/简单劫与对局一致），可撤销一手、清空试下或一键回到原谱同手。试下期间主线导航停用，避免无意丢掉变化；试下不写回棋谱，换谱成功或退出导入时清理。

**普通练习可独立静态部署。KataGo 对局服务是可选的本机组件，不影响纯静态构建。**

## 本地运行

需要 Node.js 22.12+（推荐 Node.js 24）及 npm。在项目根目录执行：

```bash
cd code
npm ci --include=dev
npm run dev
```

打开终端显示的本地地址。执行 `npm test` 运行单元测试，执行 `npm run build` 检查类型并生成 `code/dist/` 静态产物。

## 可选：在 WSL2 部署本机 KataGo

仅用于本机浏览器，不需要 Docker Desktop，也不适合公网或局域网部署。要求 Linux x86-64、现有 WSL2 Docker Engine、Compose 2.30+（支持 `gpus: all`）和可用的 NVIDIA GPU 容器环境。已有 CUDA 12.6 镜像的 GPU 透传测试不是本服务的运行库验收；正式镜像使用固定摘要的 NVIDIA CUDA 13.2.0 runtime、校验过的 cuDNN 9.24.0.43，以及校验过的 KataGo v1.18.2 CUDA 发布包。构建解包 AppImage，不用 FUSE；CUDA 用户态库不从宿主挂载。依赖来源与摘要见 [Dockerfile](Dockerfile) 和 [KataGo 设计](docs/design/2026-12-01-03-KataGo本机对局服务设计.md)。

### 启动与验收

在 **WSL** 中从仓库根目录操作。将小模型 [kata1-tf2-b10c384-s2941M-d5872M](https://katagotraining.org/networks/kata1/kata1-tf2-b10c384-s2941M-d5872M.bin.gz) 存到 WSL 的 Linux 文件系统，不放进 Git 或构建上下文：

```bash
cp .env.example .env   # 首次使用；已有 .env 不要覆盖
# 校对 .env 中的绝对模型路径与预期 SHA-256，并确认容器 UID 1000 可读
sha256sum /home/dev/katago-wsl-v1.18.2/kata1-tf2-b10c384-s2941M-d5872M.bin.gz
# 核对 Windows 与 WSL 上端口均空闲，再继续；默认发布到 127.0.0.1:18765
docker compose config --quiet
docker compose build
docker compose up -d --no-build --pull never
docker compose logs --tail=100 katago
```

首次构建使用 BuildKit，需要 Docker Hub、npm 和系统软件源。若 Hub 不可达，使用可信代理、镜像缓存或预加载基础镜像，保留 Dockerfile 的基础镜像摘要；可用 `--build-arg NODE_IMAGE=…` / `--build-arg CUDA_IMAGE=…` 指向可信镜像源中的同一摘要。ZIP 和 NVIDIA wheel 可按 [暂存目录说明](deploy/katago-artifacts/README.md) 放入 `deploy/katago-artifacts/`，构建优先使用并重验 SHA-256；否则从 GitHub 和 PyPI 下载。不要把代理密码写入仓库或镜像。不要为了启动本服务擅改 Docker 全局配置、重启 daemon、改 WSL 网络模式或跳过 GPU/校验检查。

**基础镜像不可达时改用本地已核验的镜像：** 如果 CUDA runtime 是通过代理分块下载后 `docker load` 导入的，本地只有标签和 Image ID、没有 repoDigest，就用本地标签构建并核对 ID：

```bash
# 记录本地 Image ID；与部署记录核对一致后再构建
docker image inspect --format '{{.Id}}' nvidia/cuda:13.2.0-runtime-ubuntu22.04
# 例：sha256:1808d8be790d6a86d57931100bb5484503091a39dc834a1d9a13499da3a7791f

# 方式一：写进 .env，之后 update/rollback 脚本自己传 --build-arg 并核对 ID
#   KATAGO_CUDA_IMAGE=nvidia/cuda:13.2.0-runtime-ubuntu22.04
#   KATAGO_CUDA_IMAGE_ID=sha256:1808d8be790d6a86d57931100bb5484503091a39dc834a1d9a13499da3a7791f
# 方式二：单次手动构建（镜像引用与 ID 核对由调用者负责）
docker compose build --build-arg CUDA_IMAGE=nvidia/cuda:13.2.0-runtime-ubuntu22.04
```

`docker compose build --build-arg` 需要 Compose ≥ 2.9（本机 v2.39.1 已验证）；低于该版本时脚本会直接报错而不是静默回退到需要联网的摘要。这两个键只影响构建，不影响运行时镜像和 `.env` 的 `KATAGO_IMAGE`。

就绪前健康接口返回 `{ "ready": false, "humanReady": false }`，每次引擎预热最多 60 秒；失败时看容器日志，静态网页仍可用，不会回退到模拟 AI。Compose 健康检查用 Node 内置 `http` 并自带 `Host: 127.0.0.1:PUBLIC_PORT`，不使用 `fetch`（避免自定义 `Host` 头被改写成容器地址）。启动后在 WSL 验证：

```bash
curl -fsS http://127.0.0.1:18765/api/katago/health
curl -fsS http://127.0.0.1:18765/api/katago/move \
  -H 'Content-Type: application/json' -d '{"moves":[null,180],"level":"fast"}'
docker compose port katago 8080  # 应为 127.0.0.1:18765
```

不配置 Human SL 时，预期健康返回 `{"ready":true,"humanReady":false}`，应手返回 `{"move":<0..360 或 null>}`（null 才是实际停着）。在 Windows 浏览器打开 <http://127.0.0.1:18765>，再实测 Windows 回环转发和局域网地址不可访问；修改端口后使用对应端口。不要使用公网静态页面去跨域调用本机 API。记录实际的镜像 ID/摘要、冷启动，以及开局/中盘/收官的热延迟与显存；GPU 透传成功不等于这些验收通过。

首次部署的构建、启动和上面的验收仍按本节手动完成；从第二次部署起，更新与回滚一律用下节的 `deploy/katago-deploy.sh`，它会自动完成「保留旧镜像 → 构建版本化镜像 → 切换 → 健康门槛 → 失败回滚」。首次构建前可先在 `.env` 里写一个版本标签（如 `KATAGO_IMAGE=go-influence-katago:initial`），构建产物就会以这个标签留存，便于之后回滚。

### 可选：启用拟人棋力（Human SL）

从 [KataGo 官方 v1.15.0 发布页](https://github.com/lightvector/KataGo/releases/tag/v1.15.0) 获取 `b18c384nbt-humanv0.bin.gz`，放在 WSL 的 Linux 文件系统，不放进 Git 或构建上下文。保留原有主模型配置，在部署根的 `.env` 追加（路径按实际情况调整；文件须可供容器 UID 1000 读取）：

```dotenv
KATAGO_HUMAN_MODEL_PATH=/home/dev/katago-wsl-v1.18.2/b18c384nbt-humanv0.bin.gz
KATAGO_HUMAN_MODEL_SHA256=637746e44f0efe00ad1245a50aa9bbf0716efe364c43965ead97bd6835d84ab5
```

更新脚本按 `.env` 的非空路径自动加载 [compose.human.yaml](compose.human.yaml)，将文件只读绑定到容器的 `/models/human.bin.gz`；无需把模型打进镜像。手动使用 Compose 时，在 `docker compose` 后、子命令前加 `-f compose.yaml -f compose.human.yaml`（包括 `config --quiet`）。已有 `.env` 不变时继续按原方式运行。换模型时使用新文件路径和相应 SHA-256，再走更新流程，不要原地覆盖已挂载文件；停用时移除这两行并更新。配置了不存在的宿主路径时，Compose 会拒绝挂载，不会创建空目录。

通过 SHA-256 校验且拟人预热通过才会有 `humanReady:true`。摘要错误或拟人引擎启动失败时，服务使用主模型提供挑战模式；前三档明确不可用，修正配置后需重启。Compose 和更新脚本的健康门槛仍以主模型为准。启用拟人棋力后额外验收 `humanReady:true` 与一次真实拟人应手，例如：

```bash
curl -fsS http://127.0.0.1:18765/api/katago/health
curl -fsS http://127.0.0.1:18765/api/katago/move \
  -H 'Content-Type: application/json' -d '{"moves":[],"level":"practice"}'
```

### 日常操作与回滚

- 看日志：`docker compose logs -f katago`；停止 / 再启动：`docker compose stop katago` / `docker compose start katago`。
- 更新、回滚与验收统一走 [`deploy/katago-deploy.sh`](deploy/katago-deploy.sh)，说明见 [deploy/README.md](deploy/README.md)。脚本只操作 `project=go-influence-katago`，不执行全局 prune，不改 Dockerfile、daemon 或网络模式。

```bash
bash deploy/katago-deploy.sh status                # 容器、镜像标签、端口、健康的只读快照
bash deploy/katago-deploy.sh verify                # 健康门槛自检（--no-probe 跳过真实应手）
bash deploy/katago-deploy.sh update [--tag TAG]    # 构建版本化镜像 -> 切换 -> 过关，失败自动回滚
bash deploy/katago-deploy.sh rollback [--tag TAG]  # 回滚到 :previous 或指定版本标签
```

**快速更新（今后每次改代码）**

1. 仓库内改完并通过 `cd code && npm test && npm run test:server && npm run build`。
2. 在 WSL 中进入源码仓库根目录，将源码同步到部署根，保留机器配置、构建缓存和回滚记录：

   ```bash
   target="$HOME/go-influence-katago-deploy"
   mkdir -p "$target"
   rsync -a --delete \
     --exclude='.git' --exclude='/.env' --exclude='/.deploy-state/' \
     --exclude='/local-kifu/' --exclude='/deploy/katago-artifacts/' \
     --exclude='/code/node_modules/' --exclude='/code/dist/' --exclude='/code/server-dist/' \
     --exclude='/*.log' ./ "$target/"
   ```

   `--delete` 只用于上述专用部署目录，不要指向其他路径；`deploy/katago-artifacts/` 继续使用部署机已有文件。
3. `cd ~/go-influence-katago-deploy && bash deploy/katago-deploy.sh update`。
4. 脚本以 `go-influence-katago:<UTC 时间戳>`（或 `--tag`）构建新镜像，把当前运行镜像留成 `go-influence-katago:previous`，把新标签写进 `.env` 的 `KATAGO_IMAGE`，再 `docker compose up -d --no-build --pull never`。构建时如果 `.env` 配了 `KATAGO_CUDA_IMAGE`（可选 `KATAGO_CUDA_IMAGE_ID`），或传了 `--build-arg KEY=VALUE`，则透传给 `docker compose build`；配了期望 Image ID 时先 `docker image inspect` 核对本地 `.Id`，不符或缺失就直接拒绝构建，不会自动拉取也不会改 Docker 配置。
5. 健康门槛：容器 `healthy` + 仅发布到 `127.0.0.1:<KATAGO_PORT>` + `/api/katago/health` 返回 `{ready:true}` + 空盘 `fast` 真实应手成功。任一项失败即恢复上一版 `.env` 与 `:previous` 镜像并重新过关，脚本以退出码 1 结束；首次部署（此前无运行容器）则只停止本项目容器并提示人工处理。
6. 浏览器实测 `http://127.0.0.1:18765` 的人机对局和一个真实应手，并确认局域网地址不可访问。

本机已完成正式部署及更新、回滚演练：当前标签 `go-influence-katago:deploy-verified`，上一版本保留在 `go-influence-katago:previous`。日常迭代复用本地基础镜像、已校验的 KataGo/cuDNN 构件和 BuildKit 的 npm 缓存，不必重新下载大镜像；只有变更依赖、引擎或基础镜像时才需要获取相应的新资源。更新会重建本项目单个容器、短暂中断正在进行的对局，建议在对局结束后部署。

**回滚**：`bash deploy/katago-deploy.sh rollback` 回到 `:previous`（上一版镜像 + 上一版 `.env` 里的模型路径与 SHA-256），也可用 `--tag` 指更早的版本化镜像。回滚同样要过健康门槛；失败时容器和 `.env` 保持指向该镜像并打印人工排查入口，不会在失败目标间反复翻转。

**记录与清理**：每次更新在 `.deploy-state/history.tsv` 追加一行（时间/上一版镜像/新镜像/结果），过程写入 `.deploy-state/deploy.log`；`.deploy-state/` 不进 Git。镜像只需保留 `:previous` 和仍在使用的版本标签，清理时只删除本项目不再使用的 `go-influence-katago:*` 标签（`docker image rm go-influence-katago:旧标签`），不执行 `docker system prune`，不删除其他项目的容器、镜像、网络或卷。需要移除容器及本项目网络时只执行本目录的 `docker compose down`。

### 棋局存档与续下

本机服务为每盘人机对局分配独立 ID。新局可选无让子或固定让 2–9 子，并单独设定白方贴目（含 4.5、7.5 点）。让子局由黑方预置、白方先行。轮到你时，按 `H` 或点击「推荐一手」即可请 KataGo 给出建议；推荐本身不落子，也不计入停着。双方连续停着，或新规则棋局中机器连续三个自己的回合停着，都会进入数子；由玩家标死并确认后才宣布胜负。旧局保留原有规则。

人机对局顶栏的「棋局库」用于查找历史棋局、继续或查看一盘棋，以及改名、归档和恢复。侧栏不列出历史记录；查看棋局库并关闭不会切换当前对局。

进行中、已结束和已归档分开；尚未确认数子的棋局仍属进行中。离开对局不会结束棋局，继续时按开局设置和着手历史恢复，不在后台替未打开的棋局请求应手。功能边界见[人机指导棋、让子与终局](docs/product/2026-12-05-02-人机指导棋与终局设置.md)。

Compose 使用独立的 `go-influence-katago_games` named volume，将 `/data/go.sqlite` 与只读模型分开。更换镜像不应丢失存档；不要用 `docker compose down -v` 删除卷。**更新前先备份，更新后除引擎检查外单独验收存档**。卷权限、备份、恢复和迁移步骤见 [部署说明](deploy/README.md#棋局库备份恢复与迁移)。存档初始化或写入失败不影响静态页面与独立的 KataGo API。

### 服务契约和开发测试

- `GET /api/katago/health` 返回 `{ready:boolean,humanReady:boolean}`；两字段分别表示主模型与拟人棋力可用，健康检查本身不触发推理。
- `POST /api/katago/move` 接收 JSON。旧请求传 `{moves,level}`，从空盘黑先、白贴 7.5 开始；新请求另传成对的 `setup: {handicap, komi}` 与 `aiColor`。着手历史不含初始让子。均为 19 路、面积计分、简单劫、禁自杀，最多 1000 手及 64 KiB。拟人档从官方 `rank_15k`、`rank_8k`、`rank_2k` 的 `humanPolicy` 按合法落子的权重抽样，64 visits 的常规搜索只决定是否停着（仅第一推荐为停着才停）。挑战按常规搜索 256 visits；旧 `fast` / `standard` 仍按 128 / 256 visits。档位模拟人类落子分布，不是棋力认证。
- 失败返回 JSON `{code,message}`。400 `INVALID_REQUEST` / `INVALID_HISTORY`，403 `FORBIDDEN`，413 `BODY_TOO_LARGE`，415 `UNSUPPORTED_MEDIA_TYPE`；引擎侧 429 `ENGINE_BUSY`、502 `ENGINE_RESULT_INVALID`、503 `ENGINE_UNAVAILABLE` / `HUMAN_MODEL_UNAVAILABLE`、504 `ENGINE_TIMEOUT`。客户端断连会取消；正在取消的搜索仍占用唯一槽位，直到收到最终回包或回收进程。
- `/api/games` 同源 API：`GET` 按 `filter=active|finished|archived`、`limit`（1–100）、`offset` 分页，默认 `active` / `20` / `0`，返回 `{games,total}`（重复读取变化中的列表时分页不是固定快照）；`POST {playerColor,level}` 创建棋局，另可传不可变的开局 `setup`；返回 `201` 与完整记录，初始修订号为 0。档位只接受 `beginner` / `practice` / `advanced` / `challenge`。
- `/api/games/:id`：`GET` 返回完整记录；`PUT {revision,snapshot}` 替换快照；`PATCH {revision,title?,archived?}` 改名或归档/撤销归档（至少一个字段，标题最多 120 字符，不允许空标题）。写成功返回修订号递增后的记录，过期修订号返回 `409 REVISION_CONFLICT`，不存在返回 `404 NOT_FOUND`；数据库不可用返回 `503 GAMES_UNAVAILABLE`。记录字段为 `id,revision,title,archived,createdAt,updatedAt,playerColor,level,snapshot`。
- 快照仅有 `{moves,dead,result}`：`moves` 与 KataGo API 格式相同；`result` 为 `null`、`resigned`（固定为玩家认输）或 `scored`。服务按开局设置与规则重放，进入数子后才可标记整块死子及确认计分；不保存 AI 思考状态。前端会话是唯一提交者，先保存并确认玩家手，再请求引擎，AI 着手也由同一会话保存；KataGo API 不读写存档。
- Node.js 24 下在 `code/` 运行 `npm run test:server`（模拟子进程和临时 SQLite 文件，无需 GPU）和 `npm run build:server`。若使用已有的原生引擎开发，可将可信可执行文件（包装脚本须用 `exec`）、模型路径和预期摘要分别设为 `KATAGO_BIN`、`KATAGO_MODEL`、`KATAGO_MODEL_SHA256`，再运行 `npm run start:server`；页面使用预先执行 `npm run build` 生成的 `dist/`。原生启用 Human SL 时另设 `KATAGO_HUMAN_MODEL`（引擎进程所见的文件路径）与 `KATAGO_HUMAN_MODEL_SHA256`。原生存档需设 `GAME_DB_PATH` 为可写目录中的 SQLite 文件绝对路径（建议在仓库外）；未配置时只禁用存档 API。默认仅监听 `127.0.0.1:18765`；若调整本机端口，设 `PORT`。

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
