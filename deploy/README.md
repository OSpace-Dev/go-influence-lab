# 部署脚本目录

本目录放 KataGo 本机服务的部署辅助文件，服务本体仍由根目录 `compose.yaml`、`Dockerfile` 和 `.env` 定义。

- `katago-deploy.sh`：版本化镜像更新、健康门槛验收与失败回滚。用户入口见根 `README.md` 的「日常操作与回滚」，这里补充脚本自身约定。
- `katago-artifacts/`：可选的构建暂存目录，说明见 [katago-artifacts/README.md](katago-artifacts/README.md)。

## 前提

- WSL bash（已用 GNU bash 5.1 校验），现有 WSL/Docker Engine 与 Compose 2.30+。
- 只依赖 `docker compose`、`docker`、`curl`、`sha256sum`、`awk`、`mktemp`、`ss`；不需要 `jq`、不需要 Docker Desktop。
- 部署根（含 `compose.yaml`、`.env`、本脚本）默认 `~/go-influence-katago-deploy`；把仓库工作树同步过去即可整体使用，脚本按自身位置定位仓库根，因此仓库内和部署根副本里都能执行。

## 子命令

| 子命令 | 作用 | 是否改状态 |
| --- | --- | --- |
| `status` | 打印部署根、`.env` 的 `KATAGO_IMAGE`、基础镜像配置与 `--build-arg` 支持、容器/健康、镜像 ID 与标签、端口发布、健康接口、回滚镜像 | 否 |
| `verify [--no-probe]` | 跑一遍完整健康门槛 | 否 |
| `update [--tag TAG] [--no-build] [--no-probe] [--build-arg K=V]` | 保留 `:previous`、构建版本化镜像、写入 `.env`、重启并过关；失败自动回滚 | 是 |
| `rollback [--tag TAG] [--no-probe]` | 切到 `:previous` 或指定镜像并过关 | 是 |

## 基础镜像与本地 Image ID 核对

Dockerfile 的两个基础镜像默认钉 registry 摘要。当 Docker Hub 或该摘要不可达、而镜像已通过代理分块下载并 `docker load` 导入到本地时，本地只有标签和 Image ID、**没有 repoDigest**，必须改用标签构建。脚本为此提供三个能力：

1. `.env`（或环境变量）配 `KATAGO_CUDA_IMAGE=nvidia/cuda:13.2.0-runtime-ubuntu22.04` / `KATAGO_NODE_IMAGE=...`，脚本把它们做成 `docker compose build --build-arg CUDA_IMAGE=…` / `--build-arg NODE_IMAGE=…`。
2. 同时配 `KATAGO_CUDA_IMAGE_ID=sha256:…` / `KATAGO_NODE_IMAGE_ID=sha256:…` 时，构建前用 `docker image inspect --format '{{.Id}}'` 核对本地 Image ID：不符、镜像不存在或格式不对，都直接失败退出（退出码 1），**不会**自动 `pull`、不会改 Dockerfile、不会改 daemon 配置。无 repoDigest 时脚本会明确提示“只核对 Image ID，不核验 registry 摘要”。
3. 一个实例里临需要别的基础镜像时，用 `--build-arg KEY=VALUE`（可重复）逐次透传；这种写法脚本不做核对，由调用者负责。

`--build-arg` 转发需要 `docker compose build` 支持该选项（Compose ≥ 2.9；本机 v2.39.1 已验证）。脚本在需要转发时先探测 `docker compose build --help`，不支持就报错而不是静默忽略。当前本机记录的 CUDA 镜像：`nvidia/cuda:13.2.0-runtime-ubuntu22.04`，Image ID `sha256:1808d8be790d6a86d57931100bb5484503091a39dc834a1d9a13499da3a7791f`（无 repoDigest）。

## 健康门槛

`update` / `rollback` / `verify` 共用同一套门槛，全部满足才算通过：

1. 容器健康状态为 `healthy`（等待上限 `KATAGO_GATE_TIMEOUT`，默认 180 秒；`unhealthy`/`exited` 立即判失败并打印最近日志）。
2. `docker compose port katago 8080` 为 `127.0.0.1:<KATAGO_PORT>`，即没有对局域网发布。
3. `GET /api/katago/health` 的 `ready` 为 `true`（主模型 SHA-256 校验与引擎预热都已完成）。`humanReady` 不影响此门槛；启用 Human SL 后需单独确认。
4. `POST /api/katago/move` 用空盘 `{"moves":[],"level":"fast"}` 拿到 `{"move":<0..360 或 null>}`，证明真实推理可用；`--no-probe` 可跳过，超时上限 `KATAGO_PROBE_TIMEOUT`（默认 90 秒）。

Compose 健康检查在容器内用 Node 内置 `http` 并显式带 `Host: 127.0.0.1:PUBLIC_PORT`（不用 `fetch`，避免自定义 `Host` 被改写），所以门槛依赖容器 `healthy`；脚本另外从宿主侧 `curl` 复核 `ready:true` 与真实应手。

## 棋局库备份、恢复与迁移

- 默认卷为 `go-influence-katago_games`，挂在 `/data`；单实例使用，勿把卷同时给另一服务实例或放在网络文件系统上。镜像中的 `/data` 归容器 UID/GID `1000:1000`（权限 `0700`）；新空卷由 Docker 从镜像目录初始化。rootless 模式沿用 Docker 的 UID 映射和卷权限，不要把卷换成宿主目录后直接 `chown 1000`，也不要用 `chmod 777` 或 root 跑服务。旧卷/恢复卷需在同一 Docker context 用容器身份验证可写；如权限不符，保留旧卷并恢复到新卷。
- 更新前做一致性备份并至少演练一次恢复。SQLite 使用 WAL；**不要直接复制正在使用的 `go.sqlite`**（最近提交可能仍在 `-wal` 中）。卷和备份都不进 Git、构建上下文或源码同步目标；用普通 `docker compose down` 保留卷，禁止 `down -v` 或清理该卷。
- 启动时在事务中按 `PRAGMA user_version` 迁移。v1 为旧版无让子对局；v2 增加每局独立的初始让子和贴目，原有记录不重写着手或计分。不认识的版本或不可写的卷使存档 API 返回 `503 GAMES_UNAVAILABLE`，不影响静态或引擎。**回滚镜像不会降级棋局库**：v1 镜像不能读取 v2 库。需要回到 v1 时，将升级前的备份恢复到新卷并指定该卷，保留升级后的卷；不要把新旧主文件和 WAL 混起来。
- 现有脚本健康门槛仅验证引擎和回环发布，不自动备份、校验或回滚存档。更新完另执行 `curl -fsS 'http://127.0.0.1:18765/api/games?filter=active&limit=1&offset=0'`（自定义端口按实际替换）。再从浏览器两盘交替续下并刷新，返回同一 ID 和修订；维护窗内确认容器重建后仍可恢复。健康或存档检查失败时分别排查模型和卷，不要删卷来重试。

### 一致性备份（服务可在线）

在当前部署根、同一个 Docker context 中执行。脚本借用当前镜像运行 SQLite 在线备份 API，不需要 GPU、模型或改变服务状态；首次升级若旧镜像还没有挂 `/data`，没有库要备份。

```bash
(
  set -euo pipefail
  umask 077
  cid=$(docker compose ps -q katago)
  image=$(docker inspect --format '{{.Image}}' "$cid")
  volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$cid")
  test -n "$volume"
  mkdir -p "$HOME/go-game-backups"
  dest="$HOME/go-game-backups/go-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
  tmp=$(mktemp "$dest.XXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  docker run --rm --pull never --entrypoint node \
    --mount "type=volume,source=$volume,target=/data" "$image" --input-type=module -e '
      import { backup, DatabaseSync } from "node:sqlite";
      import { createReadStream } from "node:fs";
      import { pipeline } from "node:stream/promises";
      const source = new DatabaseSync("/data/go.sqlite", { readOnly: true });
      try { await backup(source, "/tmp/go-backup.sqlite"); } finally { source.close(); }
      const copy = new DatabaseSync("/tmp/go-backup.sqlite", { readOnly: true });
      try {
        if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("Invalid backup");
      } finally { copy.close(); }
      await pipeline(createReadStream("/tmp/go-backup.sqlite"), process.stdout);
    ' >"$tmp"
  mv -- "$tmp" "$dest"
  printf 'Backup: %s\n' "$dest"
)
```

### 恢复到新卷（保留原卷）

先选确认支持备份数据库版本的本地镜像。下例支持 v1 或 v2 备份；如果目标镜像只支持 v1，把 `supported` 改成 `[1]`。把镜像和备份路径改成实际值；不要使用未知来源数据库。此步骤只准备新卷，不切换运行服务。

```bash
(
  set -euo pipefail
  image='go-influence-katago:填入支持存档的版本标签'
  backup_file="$HOME/go-game-backups/填入实际备份文件.sqlite"
  test -s "$backup_file"
  volume="go-influence-katago_games_restore_$(date -u +%Y%m%dT%H%M%SZ)"
  ! docker volume inspect "$volume" >/dev/null 2>&1 || exit 1
  docker volume create --label com.docker.compose.project=go-influence-katago \
    --label com.docker.compose.volume=games "$volume"
  docker run --rm --pull never -i --entrypoint node \
    --mount "type=volume,source=$volume,target=/data" "$image" --input-type=module -e '
      import { DatabaseSync } from "node:sqlite";
      import { createWriteStream } from "node:fs";
      import { pipeline } from "node:stream/promises";
      const path = "/data/go.sqlite";
      await pipeline(process.stdin, createWriteStream(path, { flags: "wx", mode: 0o600 }));
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const supported = [1, 2];
        if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
            !supported.includes(db.prepare("PRAGMA user_version").get()?.user_version)) throw new Error("Invalid or incompatible backup");
        console.log(db.prepare("SELECT count(*) AS games FROM games").get());
      } finally { db.close(); }
    ' <"$backup_file"
  printf 'Validated restore volume: %s\n' "$volume"
)
```

仅在维护窗内，将已验证的新卷名写入部署根 `.env` 的 `KATAGO_GAMES_VOLUME`，按正常流程更新/重建容器，然后复核存档列表和实际续下。若启用 Human SL，手动调用 Compose 仍需带相应 overlay。部署脚本会恢复历史 `.env` 做镜像回滚，所以回滚后请用 `docker inspect` 确认实际 `/data` 卷名；不要假定镜像回滚同时恢复了数据。若上面任一校验失败，不要切换卷。

## 可选 Human SL 挂载

在部署根 `.env` 配置 `KATAGO_HUMAN_MODEL_PATH`（WSL 宿主绝对文件路径）和 `KATAGO_HUMAN_MODEL_SHA256`（可信 64 位十六进制摘要）。脚本每次调用 Compose 时按 `.env` 的路径自动叠加 `compose.human.yaml`，恢复 `.env` 后也会重新选择。文件只读挂载，摘要由服务启动时校验；基础版 `.env` 不需要新增配置。手动验收见 [根 README](../README.md#可选启用拟人棋力human-sl)。

## 前置检查（失败即停，不做任何变更）

- `docker info` 可用、`compose.yaml` 与 `.env` 存在、`docker compose config --quiet` 通过。
- `.env` 的 `KATAGO_MODEL_PATH` 存在且可读、实际 SHA-256 与 `KATAGO_MODEL_SHA256` 一致。
- `update` 在配置 Human SL 挂载时还要求其宿主路径为可读的绝对文件路径，避免切换时因缺失挂载而失败。
- 当前无运行容器时，宿主 `KATAGO_PORT` 不得被其他进程占用。
- 配了 `KATAGO_*_IMAGE_ID` 时，对应本地镜像存在且 Image ID 一致。
- `update --no-build` 要求目标镜像已存在；`rollback` 要求回滚镜像已存在。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `KATAGO_DEPLOY_ROOT` | 脚本父目录，否则 `~/go-influence-katago-deploy` | 部署根 |
| `KATAGO_GATE_TIMEOUT` | 180 | 等待容器 `healthy` 的秒数 |
| `KATAGO_PROBE_TIMEOUT` | 90 | 真实应手探测的超时秒数 |
| `KATAGO_CUDA_IMAGE` / `CUDA_IMAGE` | 空（用 Dockerfile 摘要） | 构建时的 CUDA 基础镜像 |
| `KATAGO_CUDA_IMAGE_ID` | 空（不核对） | 期望的本地 CUDA Image ID |
| `KATAGO_NODE_IMAGE` / `NODE_IMAGE` | 空（用 Dockerfile 摘要） | 构建时的 Node 基础镜像 |
| `KATAGO_NODE_IMAGE_ID` | 空（不核对） | 期望的本地 Node Image ID |

这些键都可以写在 `.env` 里；同名环境变量优先。扫描 `.env` 时按行读取，不 `source`，所以带空格的中文/英文路径不会被展开。

## 安全边界

- 所有 Docker 操作都带 `--project-name go-influence-katago`、`--project-directory`、`--file`、`--env-file`，不依赖当前目录，不碰其他 Compose project。
- 不执行 `docker system prune`、`docker container rm`、`docker image rm`、`docker volume rm`，不重启 daemon、不改 WSL 网络模式、不改 `Dockerfile`。
- 只给本项目镜像打标签：新版本 `go-influence-katago:<标签>`，回滚点固定 `go-influence-katago:previous`；回滚标签前缀不是 `go-influence-katago` 时只告警，便于人工确认。
- 构建参数 `NODE_IMAGE` / `CUDA_IMAGE` 只在调用者环境中透传，用于指向可信镜像源中的同一摘要，不写入仓库。
- `.env` 按行原地改写（保留注释与顺序，缺失键追加），写前整份备份到 `.deploy-state/env.previous`；`.deploy-state/` 已被 `.gitignore` 排除。

## 失败语义

| 场景 | 行为 |
| --- | --- |
| 前置检查不过 | 直接退出，镜像、容器、`.env` 均不变 |
| 基础镜像 Image ID 不符/缺失 | 在 `docker build` 之前失败，不产生半成品，`.env` 不变 |
| 构建失败 | 保持旧容器与旧 `.env` 运行，退出码 1 |
| 启动或健康门槛失败（有上一版） | 恢复 `.env` 备份 → `up` 回到 `:previous` → 重新过关；回滚也失败则退出码 1 并提示人工检查 |
| 启动或健康门槛失败（首次部署，无上一版） | 恢复 `.env` 并停止本项目容器，退出码 1，不留下不健康的常驻服务 |
| 显式回滚的门槛失败 | 容器与 `.env` 保持指向该回滚目标，打印上一份配置路径 `…/env.before-rollback`，不回翻 |

退出码：`0` 成功；`1` 失败；`2` 用法错误。
