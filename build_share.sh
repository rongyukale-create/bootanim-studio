#!/system/bin/sh
# 生成对外分发版：
#   - 模块名、署名、简介按分发信息替换（源码不受影响）
#   - WebUI 核心 JS 打包（base64 + 运行时还原）、CSS 去注释压缩
#   - 附版权/免责声明
#
# 用法: sh build_share.sh
# 目录约定: 本脚本放在项目根目录，模块源码在 ./bootanim_studio，分发素材在 ./share
set -e

ROOT=$(cd "$(dirname "$0")" && pwd)
SRC="$ROOT/bootanim_studio"
SHARE="$ROOT/share"
VER=$(grep -m1 '^version=' "$SRC/module.prop" | cut -d= -f2)

# ==== 分发信息（只影响分发包）====
NAME="仨任改动画"
AUTHOR="仨任"
DISCLAIMER="（注意：本模块仅在视频中那台设备上实测过，其他机型/系统版本不保证可用，刷入或使用导致的变砖、设备损坏等后果自负）"
ORIG_NAME="开机动画工作台"
ORIG_AUTHOR="Maple Code"

DIST="$ROOT/dist"
OUT="$DIST/bootanim_studio"
TMP="$DIST/tmp"
ZIP="$DIST/bootanim_studio-${VER}-share.zip"

rm -rf "$DIST"
mkdir -p "$OUT/webroot" "$TMP"

# 1) 基础文件
cp "$SRC/module.prop" "$SRC/customize.sh" "$SRC/post-fs-data.sh" "$SRC/action.sh" "$OUT/"
cp -r "$SRC/META-INF" "$OUT/"
cp "$SHARE/README.md" "$SHARE/LICENSE.txt" "$OUT/"
cp "$SRC/webroot/index.html" "$SRC/webroot/style.css" "$OUT/webroot/"

# 2) 模块名 / 署名 / 免责声明
sed -i "s#^name=.*#name=${NAME}#" "$OUT/module.prop"
sed -i "s#^author=.*#author=${AUTHOR}#" "$OUT/module.prop"
sed -i "s#^description=\(.*\)#description=\1${DISCLAIMER}#" "$OUT/module.prop"
for f in "$OUT/customize.sh" "$OUT/post-fs-data.sh" "$OUT/action.sh" \
         "$OUT/README.md" "$OUT/LICENSE.txt" "$OUT/webroot/index.html"; do
  sed -i "s#${ORIG_NAME}#${NAME}#g" "$f"
done
sed -i "s#作者：${ORIG_AUTHOR}#作者：${AUTHOR}#" "$OUT/LICENSE.txt"

# 3) WebUI 脚本打包（先替换名称再打包）
sed "s#${ORIG_NAME}#${NAME}#g" "$SRC/webroot/app.js" > "$TMP/app.js"
B64=$(/system/bin/base64 "$TMP/app.js" | tr -d '\n')
{
  printf '%s\n' "/* ${NAME} WebUI —— 已打包发布，请勿反编译后去署名分发 | 作者: ${AUTHOR} */"
  printf '(function(){var b,s;try{b=atob("%s");}catch(e){fail(e);return;}' "$B64"
  printf '%s\n' 'try{var u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);s=new TextDecoder("utf-8").decode(u);}catch(e2){try{s=decodeURIComponent(escape(b));}catch(e3){s=b;}}'
  printf '%s\n' 'try{(0,eval)(s);}catch(e){fail(e);}'
  printf '%s\n' 'function fail(e){var d=document.createElement("div");d.style.cssText="color:#f85149;padding:14px;font:13px monospace;line-height:1.6";d.textContent="WebUI 加载失败（WebView 可能禁止了 eval）："+e;document.body.appendChild(d);}})();'
} > "$OUT/webroot/bundle.js"
sed -i 's#<script src="app.js"></script>#<script src="bundle.js"></script>#' "$OUT/webroot/index.html"

# 4) CSS：注释、空行、行首缩进（不改变语义）
awk 'BEGIN{c=0}
{
  line=$0; out=""; i=1; n=length(line)
  while (i<=n) {
    t=substr(line,i,2)
    if (!c && t=="/*") { c=1; i+=2; continue }
    if (c && t=="*/")  { c=0; i+=2; continue }
    if (!c) out = out substr(line,i,1)
    i++
  }
  if (!c && out ~ /[^ \t]/) print out
}' "$SRC/webroot/style.css" | sed 's/^[ \t]*//; s/[ \t]*$//' > "$OUT/webroot/style.css"

# 5) 打包
sh "$ROOT/build_module_zip.sh" "$OUT" "$ZIP" >/dev/null
rm -rf "$TMP"

echo "== 分发信息 =="
grep -E '^(name|author|version)=' "$OUT/module.prop"
echo "简介里的免责句: $(grep -c '后果自负' "$OUT/module.prop") 处"
echo "界面标题: $(grep -o '<title>[^<]*</title>' "$OUT/webroot/index.html")"
echo "打包载荷内出现新名字: $(sed -n '2p' "$OUT/webroot/bundle.js" | sed 's/.*atob("//; s/".*//' | /system/bin/base64 -d | grep -c "$NAME") 处"
echo
echo "== 输出 =="
ls -l "$ZIP"
