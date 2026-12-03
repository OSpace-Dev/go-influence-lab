# Both defaults are official Docker Hub image index digests. If an approved
# mirror is needed, override the repository, retaining the identical digest.
ARG NODE_IMAGE=node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
ARG CUDA_IMAGE=nvidia/cuda:13.2.0-runtime-ubuntu22.04@sha256:d29f3a32a4f50348615400efed8dc780ff46fb2a16ce532613d0b612cb4fece0

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY code/package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=bind,source=deploy/katago-artifacts,target=/staged \
    if [ -d /staged/npm-cache/_cacache ]; then cp -a /staged/npm-cache/_cacache /root/.npm/; fi; \
    npm ci --include=dev --prefer-offline --fetch-retries=1
COPY code/ ./
RUN npm test && npm run test:server && npm run build && npm run build:server
RUN npm prune --omit=dev

FROM ${NODE_IMAGE} AS artifacts
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp/downloads
# BuildKit mounts only the explicitly allowed staging files. When present, use
# them instead of downloading; a checksum mismatch never falls back online.
RUN --mount=type=bind,source=deploy/katago-artifacts,target=/staged \
    set -eux; \
    if [ -f /staged/katago-linux.zip ]; then cp /staged/katago-linux.zip katago.zip; \
    else curl -fsSL --retry 3 -o katago.zip https://github.com/lightvector/KataGo/releases/download/v1.18.2/katago-v1.18.2-cuda13.2-cudnn9.24.0-linux-x64.zip; fi; \
    echo 'f75ad848543014c3ff8df6e9d378efc078c07d458c5e6def06bbb5df8accb169  katago.zip' | sha256sum -c -; \
    unzip -q katago.zip katago README.txt; \
    chmod 0755 katago; \
    ./katago --appimage-extract; \
    install -D -m 0755 squashfs-root/usr/bin/katago /opt/katago/katago; \
    cp -a squashfs-root/usr/lib /opt/katago/lib; \
    install -m 0644 README.txt /opt/katago/README.txt; \
    if [ -f /staged/katago-v1.18.2-LICENSE ]; then cp /staged/katago-v1.18.2-LICENSE /opt/katago/LICENSE; \
    else curl -fsSL --retry 3 -o /opt/katago/LICENSE https://raw.githubusercontent.com/lightvector/KataGo/v1.18.2/LICENSE; fi; \
    echo 'ead22455d923920cd152546d89e4f415c94d6b580aa109fda3b57a69c57c32e0  /opt/katago/LICENSE' | sha256sum -c -; \
    rm -rf katago katago.zip squashfs-root
# NVIDIA's official manylinux x86_64 wheel for cuDNN 9.24.0 + CUDA 13.x.
# Extract only the library and license files; Python/pip is not needed.
RUN --mount=type=bind,source=deploy/katago-artifacts,target=/staged \
    set -eux; \
    if [ -f /staged/nvidia-cudnn_cu13-9.24.0.43.whl ]; then cp /staged/nvidia-cudnn_cu13-9.24.0.43.whl cudnn.whl; \
    else curl -fsSL --retry 3 -o cudnn.whl https://files.pythonhosted.org/packages/5c/ba/791cffd048fe5b044e620df55267e3e95c0e6e07d50b41e377c03dfc910f/nvidia_cudnn_cu13-9.24.0.43-py3-none-manylinux_2_27_x86_64.whl; fi; \
    echo '71f181cd810e90f9b6023b01186fe82d13d65f0ec098581ee201d39fad769e4b  cudnn.whl' | sha256sum -c -; \
    mkdir -p /opt/cudnn/lib; \
    unzip -jq cudnn.whl 'nvidia/cudnn/lib/libcudnn*.so.9' -d /opt/cudnn/lib; \
    unzip -jq cudnn.whl 'nvidia_cudnn_cu13-9.24.0.43.dist-info/licenses/License.txt' -d /opt/cudnn; \
    test -e /opt/cudnn/lib/libcudnn.so.9; \
    rm cudnn.whl

FROM ${CUDA_IMAGE}
ENV NODE_ENV=production \
    LISTEN_HOST=0.0.0.0 \
    PORT=8080 \
    PUBLIC_PORT=18765 \
    GAME_DB_PATH=/data/go.sqlite \
    HOME=/tmp \
    LD_LIBRARY_PATH=/opt/katago/lib:/opt/cudnn/lib:/usr/local/cuda/lib64:/usr/local/nvidia/lib:/usr/local/nvidia/lib64
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 libssl3 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist
COPY --from=build /app/server/analysis.cfg ./server/analysis.cfg
COPY --from=artifacts /opt/katago /opt/katago
COPY --from=artifacts /opt/cudnn /opt/cudnn
# New named volumes inherit the non-root ownership from the image. Also
# usable without a mount on a writable root filesystem (not persistent).
RUN install -d -m 0700 -o 1000 -g 1000 /data
USER 1000:1000
# No GPU requested during build. Verify SQLite access and KataGo linking.
RUN node --version \
    && node -e "const db = new (require('node:sqlite').DatabaseSync)('/data/build-check.sqlite'); db.close();" \
    && rm /data/build-check.sqlite \
    && /opt/katago/katago version
EXPOSE 8080
ENTRYPOINT ["node", "/app/server-dist/main.mjs"]
