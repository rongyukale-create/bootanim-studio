#!/system/bin/sh
# 开机动画工作台 —— KernelSU 模块卡片上的「动作」按钮，输出当前状态
DATA=/data/adb/bootanim_studio
MASTER="$DATA/bootanimation.zip"

echo "开机动画工作台 状态"
echo "-------------------------------"

if [ -f "$MASTER" ]; then
  echo "自定义动画: $(stat -c %s "$MASTER") 字节"
  [ -f "$DATA/state.json" ] && { echo "参数:"; cat "$DATA/state.json"; echo; }
  MID=$(stat -c '%d:%i' "$MASTER")
  LIVE="/product/media/bootanimation.zip"
  [ -f "$LIVE" ] || LIVE="/system/media/bootanimation.zip"
  LID=$(stat -c '%d:%i' "$LIVE" 2>/dev/null)
  if [ "$MID" = "$LID" ]; then
    echo "状态: 已生效（$LIVE）"
  else
    echo "状态: 已写入，重启后生效"
  fi
else
  echo "自定义动画: 未设置（当前为原厂动画）"
fi

if [ -f "$DATA/original/bootanimation.zip" ]; then
  echo "原厂备份: $(stat -c %s "$DATA/original/bootanimation.zip") 字节"
fi

echo "已保存动画:"
ls -1t "$DATA/animations" 2>/dev/null | head -10 | sed 's/^/  - /'
[ -z "$(ls -1 "$DATA/animations" 2>/dev/null)" ] && echo "  （空）"

echo "-------------------------------"
echo "最近一次挂载日志:"
tail -n 12 "$DATA/log/post-fs-data.log" 2>/dev/null || echo "  （无）"
