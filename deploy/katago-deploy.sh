#!/usr/bin/env bash
# KataGo 本机对局服务：版本化镜像更新、失败回滚与健康验收。
#
# 只操作本项目 Compose（project=go-influence-katago），不清理其他项目，
# 不修改 Docker daemon、网络模式或 Dockerfile。
#
# 在仓库根或部署根（默认 ~/go-influence-katago-deploy）用 WSL bash 执行：
#   bash deploy/katago-deploy.sh status                 # 只读查看当前状态
#   bash deploy/katago-deploy.sh verify [--no-probe]    # 健康门槛自检
#   bash deploy/katago-deploy.sh update [--tag TAG] [--no-build] [--no-probe] [--build-arg K=V]
#   bash deploy/katago-deploy.sh rollback [--tag TAG] [--no-probe]
#
# 可选环境变量（也可写进 .env）：
#   KATAGO_DEPLOY_ROOT    部署根（含 compose.yaml 与 .env），默认脚本父目录
#   KATAGO_GATE_TIMEOUT   等待 healthy 的秒数，默认 180
#   KATAGO_PROBE_TIMEOUT  真实应手探测超时秒数，默认 90
#   KATAGO_CUDA_IMAGE     基础 CUDA 镜像引用（离线导入时用本地标签）
#   KATAGO_CUDA_IMAGE_ID  期望的本地 CUDA Image ID；设置后构建前必须核对一致
#   KATAGO_NODE_IMAGE / KATAGO_NODE_IMAGE_ID  同上，对应 Node 基础镜像
#   CUDA_IMAGE / NODE_IMAGE  与上两者等价的兼容写法（环境变量优先）
#
# 退出码：0 成功；1 失败（update 会先自动回滚到上一版镜像）；2 用法错误。

set -Eeuo pipefail

PROJECT_NAME="go-influence-katago"
SERVICE="katago"
IMAGE_PREFIX="go-influence-katago"
ROLLBACK_TAG="${IMAGE_PREFIX}:previous"
DEFAULT_ROOT="${HOME:-/root}/go-influence-katago-deploy"
GATE_TIMEOUT="${KATAGO_GATE_TIMEOUT:-180}"
PROBE_TIMEOUT="${KATAGO_PROBE_TIMEOUT:-90}"
DEFAULT_PORT="18765"

resolve_root() {
  local script_dir repo_root
  script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
  repo_root=$(cd -- "$script_dir/.." && pwd)
  if [[ -n ${KATAGO_DEPLOY_ROOT:-} ]]; then
    printf '%s\n' "$KATAGO_DEPLOY_ROOT"
  elif [[ -f "$repo_root/compose.yaml" ]]; then
    printf '%s\n' "$repo_root"          # 仓库根，或 rsync 到部署根的完整副本
  elif [[ -f "$DEFAULT_ROOT/compose.yaml" ]]; then
    printf '%s\n' "$DEFAULT_ROOT"
  else
    printf '%s\n' "$repo_root"          # 交给调用方报缺少 compose.yaml
  fi
}

ROOT="$(resolve_root)"
STATE_DIR="$ROOT/.deploy-state"
ENV_FILE="$ROOT/.env"
COMPOSE_FILE="$ROOT/compose.yaml"

# ---------------------------------------------------------------- 基础工具 ---

BUILD_ARGS=()

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

warn() {
  printf '[%s] WARN: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2
  [[ -d $STATE_DIR ]] && printf '[%s] WARN: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >>"$STATE_DIR/deploy.log"
  return 0
}

die() {
  printf '[%s] ERROR: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2
  [[ -d $STATE_DIR ]] && printf '[%s] ERROR: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >>"$STATE_DIR/deploy.log"
  exit 1
}

ensure_state_dir() {
  [[ -d $STATE_DIR ]] || { mkdir -p "$STATE_DIR" && chmod 700 "$STATE_DIR"; }
  [[ -f $STATE_DIR/deploy.log ]] || : >"$STATE_DIR/deploy.log"
  chmod 600 "$STATE_DIR/deploy.log" 2>/dev/null || true
}

# 记录一行历史：时间/上一版镜像/新镜像/结果。失败不阻断主流程。
record_history() {
  local result=$1 previous=$2 target=$3
  ensure_state_dir
  printf '%s\t%s\t%s\t%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$previous" "$target" "$result" \
    >>"$STATE_DIR/history.tsv" || true
}

# 读取 .env 中的键值（不 source，避免路径里的空格/通配符被展开）。
env_get() {
  local key=$1 file=${2:-$ENV_FILE} value
  [[ -f $file ]] || return 1
  value=$(awk -v k="$key" 'index($0, k"=") == 1 { sub(/^[^=]*=/, ""); sub(/\r$/, ""); print; exit }' "$file")
  [[ -n $value ]] || return 1
  printf '%s\n' "$value"
}

# 原子写入 .env：保留注释与顺序，缺键则追加。
set_env_var() {
  local key=$1 value=$2 file=${3:-$ENV_FILE} tmp
  [[ -f $file ]] || return 1
  tmp=$(mktemp "${file}.tmp.XXXXXX")
  awk -v k="$key" -v v="$value" '
    index($0, k"=") == 1 { if (!done) { print k"="v; done=1 } next }
    { print }
    END { if (!done) print k"="v }
  ' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

compose() {
  local files=(--file "$COMPOSE_FILE")
  # Read .env on each call: rollback restores it before invoking Compose again.
  if env_get KATAGO_HUMAN_MODEL_PATH >/dev/null; then
    files+=(--file "$ROOT/compose.human.yaml")
  fi
  docker compose \
    --project-name "$PROJECT_NAME" \
    --project-directory "$ROOT" \
    --env-file "$ENV_FILE" \
    "${files[@]}" \
    "$@"
}

container_id() { compose ps -q "$SERVICE" 2>/dev/null | head -n1; }

service_port() {
  local p
  if p=$(env_get KATAGO_PORT); then printf '%s\n' "$p"; else printf '%s\n' "$DEFAULT_PORT"; fi
}

health_state() {
  local cid=$1
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true
}

image_tags() {
  local id=$1
  docker image inspect --format '{{range .RepoTags}}{{.}} {{end}}' "$id" 2>/dev/null | sed 's/ *$//' || true
}

show_logs() {
  log "最近容器日志（本项目 $SERVICE）："
  compose logs --tail=40 "$SERVICE" 2>&1 || true
}

# ---------------------------------------------------------------- 前置检查 ---

require_base() {
  command -v docker >/dev/null 2>&1 || die "未找到 docker，请在 WSL 中执行"
  [[ -f $COMPOSE_FILE ]] || die "缺少 $COMPOSE_FILE"
  [[ -f $ENV_FILE ]] || die "缺少 $ENV_FILE（首次先 cp .env.example .env 并填写模型路径与 SHA-256）"
  docker info >/dev/null 2>&1 || die "Docker 不可用或当前用户无权限；不要为此修改 daemon 配置或重启其他容器"
  compose config --quiet >/dev/null 2>&1 || die "compose 配置校验失败：检查 .env 的 KATAGO_MODEL_PATH / KATAGO_MODEL_SHA256 等必填项"
}

preflight() {
  local model sha actual port
  require_base

  model=$(env_get KATAGO_MODEL_PATH) || die ".env 缺少 KATAGO_MODEL_PATH"
  sha=$(env_get KATAGO_MODEL_SHA256) || die ".env 缺少 KATAGO_MODEL_SHA256"
  [[ $sha =~ ^[0-9a-fA-F]{64}$ ]] || die "KATAGO_MODEL_SHA256 不是 64 位十六进制"
  [[ -f $model && -r $model ]] || die "模型不存在或不可读：$model（容器以 UID 1000 读取，注意属主与权限）"
  command -v sha256sum >/dev/null 2>&1 || die "未找到 sha256sum"
  actual=$(sha256sum -- "$model" | cut -d' ' -f1)
  [[ $actual == "${sha,,}" ]] || die "模型 SHA-256 不符：实际 $actual，期望 ${sha,,}"

  port=$(service_port)
  if [[ -z $(container_id) ]] && command -v ss >/dev/null 2>&1; then
    if ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; then
      die "宿主端口 $port 已被其他进程占用；改 KATAGO_PORT 或自行释放端口（脚本不会停止其他项目）"
    fi
  fi
}

# --------------------------------------------------- 基础镜像引用与 Image ID ---

# 取第一个非空值（环境变量优先于 .env）。
first_set() {
  local v
  for v in "$@"; do
    [[ -n $v ]] && { printf '%s\n' "$v"; return 0; }
  done
  return 1
}

norm_id() { local v=${1,,}; printf 'sha256:%s\n' "${v#sha256:}"; }

# 将 CUDA_IMAGE/NODE_IMAGE 基础镜像以 --build-arg 传给 compose build。
# 配了期望 Image ID 时，构建前必须核对本地镜像 ID；不一致就拒绝构建。
add_build_arg() { # 引用 标签名 构建参数名 期望ID
  local ref=$1 label=$2 argname=$3 expected=$4 actual digests
  if [[ -z $ref ]]; then
    [[ -z $expected ]] || die "配置了 ${label} 的期望 Image ID，却没有对应的镜像引用（$argname）"
    return 0
  fi
  if [[ -n $expected ]]; then
    [[ $expected =~ ^(sha256:)?[0-9a-fA-F]{64}$ ]] \
      || die "${label} 期望 Image ID 格式不正确（需 64 位十六进制，可带 sha256: 前缀）：$expected"
    actual=$(docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null) \
      || die "本地没有镜像 $ref；请先导入或从可信源获取，再重试（脚本不自动拉取，也不改 Docker 配置）"
    [[ $(norm_id "$actual") == $(norm_id "$expected") ]] \
      || die "${label} 的本地 Image ID 不符：实际 $actual，期望 $(norm_id "$expected")"
    log "已核对 ${label} 本地 Image ID：$(norm_id "$actual")"
    digests=$(docker image inspect --format '{{range .RepoDigests}}{{.}} {{end}}' "$ref" 2>/dev/null | sed 's/ *$//')
    if [[ -z $digests ]]; then
      log "  $ref 无 repoDigest（多为本地导入的分块 layer），本次只核对 Image ID，不核验 registry 摘要"
    fi
  else
    warn "${label} 未配置期望 Image ID：$ref 按本地标签解析，未做 ID/摘要核对"
  fi
  BUILD_ARGS+=(--build-arg "$argname=$ref")
}

collect_build_args() {
  local cuda_ref cuda_id node_ref node_id
  cuda_ref=$(first_set "${CUDA_IMAGE:-}" "${KATAGO_CUDA_IMAGE:-}" "$(env_get KATAGO_CUDA_IMAGE || true)" || true)
  cuda_id=$(first_set "${KATAGO_CUDA_IMAGE_ID:-}" "$(env_get KATAGO_CUDA_IMAGE_ID || true)" || true)
  node_ref=$(first_set "${NODE_IMAGE:-}" "${KATAGO_NODE_IMAGE:-}" "$(env_get KATAGO_NODE_IMAGE || true)" || true)
  node_id=$(first_set "${KATAGO_NODE_IMAGE_ID:-}" "$(env_get KATAGO_NODE_IMAGE_ID || true)" || true)
  BUILD_ARGS=()
  add_build_arg "$cuda_ref" "CUDA_IMAGE" CUDA_IMAGE "$cuda_id"
  add_build_arg "$node_ref" "NODE_IMAGE" NODE_IMAGE "$node_id"
}

compose_build_supports_args() {
  docker compose build --help 2>/dev/null | grep -q -- '--build-arg'
}

show_build_config() {
  local cuda_ref cuda_id node_ref node_id
  cuda_ref=$(first_set "${CUDA_IMAGE:-}" "${KATAGO_CUDA_IMAGE:-}" "$(env_get KATAGO_CUDA_IMAGE || true)" || true)
  cuda_id=$(first_set "${KATAGO_CUDA_IMAGE_ID:-}" "$(env_get KATAGO_CUDA_IMAGE_ID || true)" || true)
  node_ref=$(first_set "${NODE_IMAGE:-}" "${KATAGO_NODE_IMAGE:-}" "$(env_get KATAGO_NODE_IMAGE || true)" || true)
  node_id=$(first_set "${KATAGO_NODE_IMAGE_ID:-}" "$(env_get KATAGO_NODE_IMAGE_ID || true)" || true)
  if [[ -n $cuda_ref ]]; then
    log "构建基础镜像 CUDA_IMAGE=$cuda_ref（期望 ID：${cuda_id:-未配置，不核对）}）"
  else
    log "构建基础镜像 CUDA_IMAGE：未配置，用 Dockerfile 内固定摘要"
  fi
  if [[ -n $node_ref ]]; then
    log "构建基础镜像 NODE_IMAGE=$node_ref（期望 ID：${node_id:-未配置，不核对}）"
  fi
  log "docker compose build --build-arg 支持：$(compose_build_supports_args && printf '是' || printf '否')，版本 $(docker compose version --short 2>/dev/null || printf unknown)"
}

# ---------------------------------------------------------------- 健康门槛 ---

wait_ready() {
  local timeout=$1 deadline cid status
  deadline=$((SECONDS + timeout))
  while :; do
    cid=$(container_id)
    if [[ -z $cid ]]; then
      (( SECONDS < deadline )) || { log "超时：容器未启动"; return 1; }
      sleep 2
      continue
    fi
    status=$(health_state "$cid")
    case $status in
      healthy) return 0 ;;
      unhealthy | exited | dead)
        log "容器状态为 $status，判定启动失败"
        show_logs
        return 1
        ;;
    esac
    if (( SECONDS >= deadline )); then
      log "等待健康状态超时（${timeout}s，最后状态：${status:-unknown}）"
      show_logs
      return 1
    fi
    sleep 3
  done
}

check_port_scope() {
  local port binding
  port=$(service_port)
  binding=$(compose port "$SERVICE" 8080 2>/dev/null | head -n1 || true)
  if [[ $binding != "127.0.0.1:$port" ]]; then
    log "端口发布不符合预期：${binding:-（无）}，应为 127.0.0.1:$port（不得对局域网发布）"
    return 1
  fi
}

check_http_ready() {
  local port i body
  port=$(service_port)
  for ((i = 0; i < 10; i++)); do
    body=$(curl -fsS --max-time 5 "http://127.0.0.1:$port/api/katago/health" 2>/dev/null || true)
    body=${body//[[:space:]]/}
    [[ $body == *'"ready":true'* ]] && return 0
    sleep 3
  done
  log "健康接口未返回 ready:true（最后响应：${body:-无响应}）"
  return 1
}

check_probe() {
  local port code body tmp move
  port=$(service_port)
  tmp=$(mktemp)
  code=$(curl -sS --max-time "$PROBE_TIMEOUT" -o "$tmp" -w '%{http_code}' \
    -H 'Content-Type: application/json' \
    --data '{"moves":[],"level":"fast"}' \
    "http://127.0.0.1:$port/api/katago/move" 2>/dev/null || true)
  body=$(tr -d '[:space:]' <"$tmp")
  rm -f "$tmp"
  if [[ $code == 200 && $body == '{"move":'*'}' ]]; then
    move=${body#'{"move":'}
    move=${move%'}'}
    if [[ $move == null ]]; then
      return 0
    fi
    if [[ $move =~ ^[0-9]{1,3}$ ]] && ((10#$move <= 360)); then
      return 0
    fi
  fi
  log "真实应手探测失败：HTTP ${code:-无响应}，响应 ${body:-空}（健康接口 ready 不等于引擎可推理）"
  return 1
}

gate() {
  local probe=$1
  wait_ready "$GATE_TIMEOUT" || return 1
  check_port_scope || return 1
  check_http_ready || return 1
  if [[ $probe == 1 ]]; then
    log "探测真实应手（空盘 / fast）..."
    check_probe || { show_logs; return 1; }
  fi
}

# ---------------------------------------------------------------- 子命令 ---

usage() {
  cat <<'EOF'
KataGo 本机对局服务：版本化镜像更新、失败回滚与健康验收（WSL bash）

用法（在仓库根或部署根执行）：
  bash deploy/katago-deploy.sh status                 只读查看当前状态
  bash deploy/katago-deploy.sh verify [--no-probe]    健康门槛自检
  bash deploy/katago-deploy.sh update [--tag TAG] [--no-build] [--no-probe] [--build-arg K=V]
  bash deploy/katago-deploy.sh rollback [--tag TAG] [--no-probe]

说明：
  update    保留当前镜像为 go-influence-katago:previous，构建新版本标签，
            切换后必须通过健康门槛，否则自动回滚到上一版（退出码 1）。
  rollback  把 .env 的 KATAGO_IMAGE 指回 :previous 或 --tag 指定镜像并验收。
  健康门槛 容器 healthy + 仅发布到 127.0.0.1 + ready:true + 真实应手可用。
  只操作 project=go-influence-katago，不做全局 prune，不修改 daemon/Dockerfile。

基础镜像（离线导入 / 镜像源不可达时）：
  KATAGO_CUDA_IMAGE / KATAGO_NODE_IMAGE 指定镜像引用，做成
  compose build --build-arg CUDA_IMAGE=… / NODE_IMAGE=…；
  KATAGO_CUDA_IMAGE_ID / KATAGO_NODE_IMAGE_ID 指定期望的本地 Image ID，
  构建前核对 local docker image inspect 的 .Id，不一致就直接失败（不自动 pull、不改配置）。
  也可用 --build-arg KEY=VALUE 逐次透传（此时核对由调用方负责）。

可选环境变量（也可写进 .env）：
  KATAGO_DEPLOY_ROOT   部署根（含 compose.yaml 与 .env），默认脚本父目录
  KATAGO_GATE_TIMEOUT  等待 healthy 的秒数，默认 180
  KATAGO_PROBE_TIMEOUT 真实应手探测超时秒数，默认 90
  CUDA_IMAGE / NODE_IMAGE  与 KATAGO_*_IMAGE 等价的兼容写法（环境变量优先）

退出码：0 成功；1 失败（update 已尝试回滚）；2 用法错误。
EOF
}

cmd_status() {
  local cid image state binding port
  require_base
  port=$(service_port)
  cid=$(container_id)
  log "部署根：$ROOT"
  log ".env KATAGO_IMAGE：$(env_get KATAGO_IMAGE || printf '（未设置，回退 %s:local）' "$IMAGE_PREFIX")"
  show_build_config
  if [[ -z $cid ]]; then
    log "运行状态：未运行（compose ps 无 $SERVICE 容器）"
    log "回滚镜像：$(docker image inspect --format '{{.Id}}' "$ROLLBACK_TAG" 2>/dev/null || printf '（无）')"
    return 0
  fi
  state=$(docker inspect --format '{{.State.Status}}' "$cid")
  image=$(docker inspect --format '{{.Image}}' "$cid")
  binding=$(compose port "$SERVICE" 8080 2>/dev/null | head -n1 || true)
  log "容器：$cid  状态=$state  健康=$(health_state "$cid")"
  log "镜像 ID：$image  标签：$(image_tags "$image")"
  log "端口发布：${binding:-（无）}（期望 127.0.0.1:$port）"
  log "健康接口：$(curl -fsS --max-time 5 "http://127.0.0.1:$port/api/katago/health" 2>/dev/null || printf '不可用')"
  log "回滚镜像：$(docker image inspect --format '{{.Id}}' "$ROLLBACK_TAG" 2>/dev/null || printf '（无）')"
}

cmd_verify() {
  local probe=1 arg
  for arg in "$@"; do
    case $arg in
      --no-probe) probe=0 ;;
      *) die "verify 不接受参数：$arg" ;;
    esac
  done
  preflight
  ensure_state_dir
  gate "$probe" || die "健康门槛未通过"
  if [[ $probe == 1 ]]; then
    log "验收通过：容器 healthy、仅回环发布、ready:true、真实应手可用"
  else
    log "验收通过（已跳过应手探测）：容器 healthy、仅回环发布、ready:true"
  fi
}

default_update_tag() { printf '%s:%s\n' "$IMAGE_PREFIX" "$(date -u '+%Y%m%dT%H%M%SZ')"; }

restore_previous() {
  local probe=$1 had_previous=$2
  if [[ ! -f $STATE_DIR/env.previous ]]; then
    warn "没有上一版 .env 备份：停止本项目容器，等待人工处理"
    compose stop "$SERVICE" >/dev/null 2>&1 || true
    return 1
  fi
  cp -f "$STATE_DIR/env.previous" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  if (( ! had_previous )); then
    warn "本次是首次部署（此前无运行容器）：恢复 .env 并停止本项目容器，等待人工处理"
    compose stop "$SERVICE" >/dev/null 2>&1 || true
    return 1
  fi
  log "已恢复上一版 .env，重新启动 $SERVICE ..."
  compose up -d --no-build --pull never || return 1
  gate "$probe"
}

cmd_update() {
  local tag="" do_build=1 probe=1 prev_cid prev_image prev_env_image new_tag image_id user_args=()
  while (($#)); do
    case $1 in
      --tag) [[ $# -ge 2 ]] || die "--tag 需要参数"; tag=$2; shift 2 ;;
      --tag=*) tag=${1#*=}; shift ;;
      --build-arg)
        [[ $# -ge 2 ]] || die "--build-arg 需要 KEY=VALUE"
        [[ $2 == *=* ]] || die "--build-arg 需要 KEY=VALUE：$2"
        user_args+=(--build-arg "$2"); shift 2 ;;
      --build-arg=*)
        [[ ${1#*=} == *=* ]] || die "--build-arg 需要 KEY=VALUE：${1#*=}"
        user_args+=(--build-arg "${1#*=}"); shift ;;
      --no-build) do_build=0; shift ;;
      --no-probe) probe=0; shift ;;
      -h | --help) usage; return 0 ;;
      *) die "未知参数：$1" ;;
    esac
  done

  preflight
  local human_model
  if human_model=$(env_get KATAGO_HUMAN_MODEL_PATH); then
    [[ $human_model == /* && -f $human_model && -r $human_model ]] \
      || die "Human SL 模型须是可读的 WSL 绝对文件路径：$human_model（注意容器 UID 1000 的权限）"
  fi
  ensure_state_dir

  new_tag=${tag:-$(default_update_tag)}
  case $new_tag in *:*) ;; *) new_tag="$new_tag:latest" ;; esac
  [[ $new_tag =~ ^[A-Za-z0-9][A-Za-z0-9._-]*:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]] \
    || die "镜像标签不合法（用 名称:标签，如 $IMAGE_PREFIX:v1）：$new_tag"
  [[ ${new_tag%%:*} == "$IMAGE_PREFIX" ]] \
    || warn "标签前缀不是 $IMAGE_PREFIX：$new_tag（确认它不是其他项目的镜像）"

  prev_cid=$(container_id)
  prev_env_image=$(env_get KATAGO_IMAGE 2>/dev/null || true)
  local had_previous=0
  [[ -n $prev_cid ]] && had_previous=1

  # 1) 保留当前运行镜像，供本次失败回滚和之后的 rollback 使用。
  if (( had_previous )); then
    prev_image=$(docker inspect --format '{{.Image}}' "$prev_cid")
    docker image tag "$prev_image" "$ROLLBACK_TAG"
    log "已保留回滚镜像 $ROLLBACK_TAG（$prev_image），当前 .env KATAGO_IMAGE=${prev_env_image:-（未设置）}"
  fi
  cp -a "$ENV_FILE" "$STATE_DIR/env.previous"

  # 2) 构建版本化镜像；失败时保持旧容器与旧 .env 不变。
  if (( do_build )); then
    collect_build_args
    if ((${#BUILD_ARGS[@]} || ${#user_args[@]})); then
      compose_build_supports_args \
        || die "当前 docker compose build 不支持 --build-arg；请升级 Compose（需 ≥2.30，本机为 v2.39 已支持）"
    fi
    log "构建镜像 $new_tag ..."
    if ! ( export KATAGO_IMAGE="$new_tag"; \
      compose build ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} ${user_args[@]+"${user_args[@]}"} ); then
      log "构建失败：未切换镜像，当前服务不受影响"
      record_history "build-failed" "${prev_image:-none}" "$new_tag"
      return 1
    fi
  fi
  docker image inspect "$new_tag" >/dev/null 2>&1 \
    || die "镜像 $new_tag 不存在；--no-build 需要先构建或预载该标签"
  image_id=$(docker image inspect --format '{{.Id}}' "$new_tag") \
    || die "无法读取镜像 ID：$new_tag"
  log "新镜像 $new_tag（$image_id）"

  # 3) 切换并过关；不过关就回到上一版。
  set_env_var KATAGO_IMAGE "$new_tag"
  if ! compose up -d --no-build --pull never; then
    warn "启动失败，开始回滚"
    if restore_previous "$probe" "$had_previous"; then
      log "已回滚到上一版并验收通过"
      record_history "up-failed-rolled-back" "${prev_image:-none}" "$new_tag"
    else
      warn "回滚后仍未通过健康门槛，请人工检查"
      record_history "up-failed-rollback-failed" "${prev_image:-none}" "$new_tag"
    fi
    return 1
  fi

  if ! gate "$probe"; then
    warn "新版本健康门槛未通过，开始回滚"
    if restore_previous "$probe" "$had_previous"; then
      log "已回滚到上一版并验收通过"
      record_history "gate-failed-rolled-back" "${prev_image:-none}" "$new_tag"
    else
      warn "回滚后仍未通过健康门槛，请人工检查"
      record_history "gate-failed-rollback-failed" "${prev_image:-none}" "$new_tag"
    fi
    return 1
  fi

  log "更新完成：$new_tag（$image_id），回滚入口 $ROLLBACK_TAG"
  record_history "ok" "${prev_image:-none}" "$new_tag"
}

cmd_rollback() {
  local tag="" probe=1 target before
  while (($#)); do
    case $1 in
      --tag) [[ $# -ge 2 ]] || die "--tag 需要参数"; tag=$2; shift 2 ;;
      --tag=*) tag=${1#*=}; shift ;;
      --no-probe) probe=0; shift ;;
      -h | --help) usage; return 0 ;;
      *) die "未知参数：$1" ;;
    esac
  done

  preflight
  ensure_state_dir
  target=${tag:-$ROLLBACK_TAG}
  case $target in *:*) ;; *) target="$target:latest" ;; esac
  docker image inspect "$target" >/dev/null 2>&1 || die "回滚镜像不存在：$target（update 会自动保留 $ROLLBACK_TAG）"

  before=$(env_get KATAGO_IMAGE 2>/dev/null || true)
  cp -a "$ENV_FILE" "$STATE_DIR/env.before-rollback"
  log "回滚到 $target（当前 .env KATAGO_IMAGE=${before:-（未设置）}）"
  set_env_var KATAGO_IMAGE "$target"
  if ! compose up -d --no-build --pull never; then
    warn "回滚启动失败；.env 已指向 $target，请人工检查（上一份配置见 $STATE_DIR/env.before-rollback）"
    record_history "rollback-up-failed" "${before:-none}" "$target"
    return 1
  fi
  if ! gate "$probe"; then
    warn "回滚目标未通过健康门槛；容器与 .env 保持指向 $target，请人工检查（上一份配置见 $STATE_DIR/env.before-rollback）"
    record_history "rollback-gate-failed" "${before:-none}" "$target"
    return 1
  fi
  log "回滚完成：$target"
  record_history "rollback-ok" "${before:-none}" "$target"
}

main() {
  local cmd=${1:-}
  [[ $# -gt 0 ]] && shift || true
  case $cmd in
    status) cmd_status "$@" ;;
    verify) cmd_verify "$@" ;;
    update) cmd_update "$@" ;;
    rollback) cmd_rollback "$@" ;;
    "" | -h | --help | help) usage ;;
    *) usage; printf '\n未知子命令：%s\n' "$cmd" >&2; exit 2 ;;
  esac
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  main "$@"
fi
