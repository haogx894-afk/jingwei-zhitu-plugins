#!/bin/zsh
set -eu
PACKAGE_DIR="${0:A:h}"
PACKAGE_FILE="$PACKAGE_DIR/jwzt-dsh-workbench-local-0.1.0-trial.2.tgz"
print '正在安装 经纬知图·本地体验。不会部署后端或 Docker。'
print '请先退出 DSH。安装后重新打开，在右侧标签栏选择“经纬知图·本地体验”。'
if [[ ! -f "$PACKAGE_FILE" ]]; then
  print '没有找到插件 tgz。请先完整解压收到的压缩包，再运行此脚本。'
  read -r '?按回车关闭'; exit 1
fi
if command -v dsh >/dev/null 2>&1; then
  dsh plugin --profile desktop add "$PACKAGE_FILE"
elif [[ -x '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' ]]; then
  ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
    '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js' \
    plugin --profile desktop add "$PACKAGE_FILE"
else
  print '未找到 DSH。请先安装并启动一次 DeepSeek Harness，再运行本脚本。'
  read -r '?按回车关闭'; exit 1
fi
print '安装完成。请打开 DSH，在右侧栏选择“经纬知图·本地体验”。'
read -r '?按回车关闭'
