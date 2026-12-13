#!/system/bin/sh
# 开机动画工作台 —— post-fs-data 阶段把自定义动画挂载到系统读取路径
#   Android 的 bootanimation 优先读 /product/media/bootanimation.zip，其次 /system/media/，
#   两处都做 bind 挂载最稳妥；系统分区是只读 erofs，所以不替换文件。
#   动画文件存在 /data/adb/bootanim_studio（模块目录之外），升级模块不会丢。

MODDIR=${0%/*}
DATA=/data/adb/bootanim_studio
SRC="$DATA/bootanimation.zip"
LOGDIR="$DATA/log"
LOG="$LOGDIR/post-fs-data.log"

mkdir -p "$LOGDIR" 2>/dev/null
: > "$LOG" 2>/dev/null || LOG=/dev/null

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG"; }

log "==== 开机动画工作台 post-fs-data ===="

# 兼容早期版本：动画文件曾放在模块目录内
if [ ! -f "$SRC" ] && [ -f "$MODDIR/media/bootanimation.zip" ]; then
  mkdir -p "$DATA"
  cp -f "$MODDIR/media/bootanimation.zip" "$SRC" 2>/dev/null && log "已迁移旧动画文件到 $DATA"
fi

if [ ! -f "$SRC" ]; then
  log "没有自定义动画（$SRC 不存在），回退原厂动画"
  # 必须清掉上一次留下的挂载：否则系统路径还指向一个已删除的 inode，
  # bootanimation 读不到有效 zip，会退化成系统内置的安卓默认动画（本机实测）。
  for TARGET in /product/media/bootanimation.zip /system/media/bootanimation.zip; do
    if grep -q " $TARGET " /proc/self/mounts 2>/dev/null; then
      if umount "$TARGET" 2>>"$LOG" || umount -l "$TARGET" 2>>"$LOG"; then
        log "已卸载旧挂载: $TARGET"
      else
        log "卸载旧挂载失败: $TARGET"
      fi
    fi
  done
  log "==== 结束 ===="
  exit 0
fi
chmod 0644 "$SRC" 2>/dev/null

# SELinux：bootanim 域默认无权读 /data/adb（adb_data_file），会导致 "No animation file"
# 并退回系统内置的安卓默认动画。改成 system_file 标签后 bootanim 就能读。
if chcon u:object_r:system_file:s0 "$SRC" 2>/dev/null; then
  log "SELinux 标签已设为 system_file（bootanim 可读）"
else
  log "警告: chcon 失败，bootanim 可能读不到动画"
fi

SRC_ID=$(stat -c '%d:%i' "$SRC" 2>/dev/null)
log "源文件: $SRC ($(stat -c %s "$SRC" 2>/dev/null) 字节, inode $SRC_ID)"

for TARGET in /product/media/bootanimation.zip /system/media/bootanimation.zip; do
  if [ ! -f "$TARGET" ]; then
    log "跳过（目标不存在）: $TARGET"
    continue
  fi

  TID=$(stat -c '%d:%i' "$TARGET" 2>/dev/null)
  if [ "$TID" = "$SRC_ID" ]; then
    log "已指向自定义动画: $TARGET ($TID)"
    continue
  fi

  # 关键：如果这里还挂着上一次的挂载（它的源文件往往已被重新生成时替换掉），
  # 必须先把旧挂载卸掉，否则新的 bind mount 会因为挂载点悬空报 ENOENT（本机实测）。
  if grep -q " $TARGET " /proc/self/mounts 2>/dev/null; then
    if umount "$TARGET" 2>>"$LOG"; then
      log "已卸载旧挂载: $TARGET"
    elif umount -l "$TARGET" 2>>"$LOG"; then
      log "已惰性卸载旧挂载: $TARGET"
    else
      log "卸载旧挂载失败: $TARGET"
    fi
    TID=$(stat -c '%d:%i' "$TARGET" 2>/dev/null)
    if [ "$TID" = "$SRC_ID" ]; then
      log "卸载后已指向自定义动画: $TARGET ($TID)"
      continue
    fi
    if [ ! -f "$TARGET" ]; then
      log "卸载后仍看不到目标文件，跳过: $TARGET"
      continue
    fi
  fi

  ERR=$(mount -o bind "$SRC" "$TARGET" 2>&1)
  if [ $? -ne 0 ]; then
    ERR2=$(mount --bind "$SRC" "$TARGET" 2>&1)
    [ $? -ne 0 ] && log "挂载失败: $TARGET | $ERR / $ERR2"
  fi

  NEWID=$(stat -c '%d:%i' "$TARGET" 2>/dev/null)
  if [ "$NEWID" = "$SRC_ID" ]; then
    log "挂载成功: $TARGET -> $NEWID"
  else
    log "挂载未生效: $TARGET (当前 inode $NEWID)"
  fi
done

log "==== 结束 ===="
exit 0
