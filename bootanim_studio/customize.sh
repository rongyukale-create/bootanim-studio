#!/system/bin/sh
# 开机动画工作台 —— 安装脚本（KernelSU / Magisk 通用）
SKIPUNZIP=0

ui_print "- 安装 开机动画工作台 (Boot Animation Studio)"

DATA=/data/adb/bootanim_studio

# 模块自带目录
mkdir -p "$MODPATH/webroot" "$MODPATH/media"

# 用户数据目录（放在模块目录外，升级/重装不覆盖）
mkdir -p "$DATA/animations" "$DATA/log" "$DATA/original"

# 备份原厂开机动画（此刻模块还没挂载，读到的是系统真实文件）
if [ ! -f "$DATA/original/bootanimation.zip" ]; then
  SRC=""
  for p in /product/media/bootanimation.zip /system/media/bootanimation.zip; do
    if [ -f "$p" ]; then SRC="$p"; break; fi
  done
  if [ -n "$SRC" ]; then
    if cp -f "$SRC" "$DATA/original/bootanimation.zip" 2>/dev/null; then
      ui_print "- 已备份原厂动画: $SRC"
    else
      ui_print "! 原厂动画备份失败（不影响使用）"
    fi
  fi
else
  ui_print "- 原厂动画备份已存在，跳过"
fi

# 早期版本把动画放在模块目录内，迁移到新位置
if [ -f "$MODPATH/media/bootanimation.zip" ] && [ ! -f "$DATA/bootanimation.zip" ]; then
  cp -f "$MODPATH/media/bootanimation.zip" "$DATA/bootanimation.zip" 2>/dev/null
  ui_print "- 已迁移已生成的动画到 $DATA"
fi

# 权限
fix_perm() {
  if command -v set_perm >/dev/null 2>&1; then
    set_perm "$1" 0 0 "$2"
  else
    chmod "$2" "$1" 2>/dev/null
  fi
}
if command -v set_perm_recursive >/dev/null 2>&1; then
  set_perm_recursive "$MODPATH" 0 0 0755 0644
else
  chmod -R 0755 "$MODPATH" 2>/dev/null
fi
for f in post-fs-data.sh action.sh customize.sh; do
  [ -f "$MODPATH/$f" ] && fix_perm "$MODPATH/$f" 0755
done
chmod -R 0755 "$DATA/log" 2>/dev/null

ui_print "- 安装完成：打开 KernelSU → 模块 → 开机动画工作台 → WebUI"
