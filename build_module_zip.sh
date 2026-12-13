#!/system/bin/sh
# 用纯 shell 打包模块 zip（设备上没有 zip 命令时的替代方案，STORE 方式不压缩）
# 依赖：busybox（提供 crc32）或任何带 crc32 applet 的环境。在 PC 上直接 zip -r 即可。
# 用法: sh build_module_zip.sh <模块目录> <输出zip>
set -e

SRC="$1"
OUT="$2"
if [ -z "$SRC" ] || [ -z "$OUT" ]; then
  echo "用法: $0 <模块目录> <输出zip>"
  exit 1
fi

SRC=$(cd "$SRC" && pwd)
case "$OUT" in
  /*) ;;
  *) OUT="$(pwd)/$OUT" ;;
esac

WORK=$(mktemp -d 2>/dev/null || mktemp -d /data/local/tmp/mkzip.XXXXXX)
trap 'rm -rf "$WORK"' EXIT

put() { while [ $# -gt 0 ]; do printf "\\$(printf '%03o' "$1")"; shift; done; }
le16() { v=$1; put $((v & 255)) $(((v >> 8) & 255)); }
le32() { v=$1; put $((v & 255)) $(((v >> 8) & 255)) $(((v >> 16) & 255)) $(((v >> 24) & 255)); }

DOS_TIME=20480   # 10:00:00
DOS_DATE=23948   # 2026-12-12

cd "$SRC"
find . -type f -print | sed 's|^\./||' | sort > "$WORK/list"

BODY="$WORK/body"; CD="$WORK/cd"
: > "$BODY"; : > "$CD"
offset=0
count=0

while IFS= read -r f; do
  [ -n "$f" ] || continue
  size=$(stat -c %s "$f")
  crc=$((0x$(crc32 "$f" | cut -d' ' -f1)))
  nlen=${#f}

  : > "$WORK/lh"
  {
    le32 67324752          # local file header
    le16 20                # version needed
    le16 2048              # flags: UTF-8
    le16 0                 # method: store
    le16 $DOS_TIME
    le16 $DOS_DATE
    le32 $crc
    le32 $size
    le32 $size
    le16 $nlen
    le16 0
  } >> "$WORK/lh"
  printf '%s' "$f" >> "$WORK/lh"
  cat "$WORK/lh" >> "$BODY"
  cat "$f" >> "$BODY"

  : > "$WORK/cde"
  {
    le32 33639248          # central directory header
    le16 20                # version made by
    le16 20                # version needed
    le16 2048              # flags
    le16 0                 # method
    le16 $DOS_TIME
    le16 $DOS_DATE
    le32 $crc
    le32 $size
    le32 $size
    le16 $nlen
    le16 0                 # extra len
    le16 0                 # comment len
    le16 0                 # disk start
    le16 0                 # internal attrs
    le32 0                 # external attrs
    le32 $offset
  } >> "$WORK/cde"
  printf '%s' "$f" >> "$WORK/cde"
  cat "$WORK/cde" >> "$CD"

  offset=$((offset + 30 + nlen + size))
  count=$((count + 1))
done < "$WORK/list"

cd_size=$(stat -c %s "$CD")

: > "$WORK/eocd"
{
  le32 101010256
  le16 0
  le16 0
  le16 $count
  le16 $count
  le32 $cd_size
  le32 $offset
  le16 0
} >> "$WORK/eocd"

rm -f "$OUT"
cat "$BODY" "$CD" "$WORK/eocd" > "$OUT"
echo "已生成: $OUT ($(stat -c %s "$OUT") 字节, $count 个文件)"
