# KataGo 本机镜像构建暂存目录

可选。在 WSL 将已校验的官方文件复制到这里（不纳入 Git）：

- `katago-linux.zip`：KataGo v1.18.2 Linux x64 CUDA 13.2 / cuDNN 9.24.0 发布包。
- `nvidia-cudnn_cu13-9.24.0.43.whl`：NVIDIA 官方 PyPI 的 Linux x86-64 wheel。
- `katago-v1.18.2-LICENSE`：可选，上游 v1.18.2 的 LICENSE 原件。

Dockerfile 无论使用暂存文件或官方在线下载，均校验固定 SHA-256；暂存文件不符时直接失败。不将包文件放入最终镜像。**不要把模型、凭据或宿主 CUDA 库放到这里。**
