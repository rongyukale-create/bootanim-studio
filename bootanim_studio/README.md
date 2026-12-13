# 开机动画工作台 (Boot Animation Studio)

KernelSU / SukiSU 模块：把手机里任意 **MP4 视频**变成 **Android 开机动画**，带 WebUI，直接在管理器里选视频、调参数、一键应用。

> ⚠️ **本机是越狱模式，绝对不要硬重启手机（会丢 root）。**
> 改完动画后，用 SukiSU 管理器里的 **软重启（soft reboot）** 生效，或执行 `su -c "ksud soft-reboot"`。

- 模块 ID：`bootanim_studio`
- 动画文件：`/data/adb/bootanim_studio/bootanimation.zip`（**在模块目录之外**，升级/重装模块不会丢）
- 生效方式：`post-fs-data.sh` 把它 bind 挂载到 `/product/media/bootanimation.zip` 与 `/system/media/bootanimation.zip`，**不修改任何只读分区**；删除模块或删掉该文件即回原厂。

## 安装

```sh
su -c "ksud module install /storage/emulated/0/纯绿/ai/bootanim_studio-v1.2.0.zip"
```

安装后需一次 **软重启** 才会出现 WebUI 与开机挂载（模块脚本在 post-fs-data 阶段才跑）。

## 使用

1. SukiSU → 模块 → 开机动画工作台 → **WebUI**
2. 「选择 MP4 视频」挑视频（只在本机解码，不上传）；选择器打不开时可用「路径载入」填 `/sdcard/...`
3. 调「起始位置 / 片段时长 / 帧率 / 分辨率 / 画质」
   - 默认：跟随屏幕分辨率、12 fps、6 秒，约 70 帧、8 MB 上下
   - 横屏视频用「完整显示（留黑边）」最稳；「铺满屏幕」会裁切
4. 「生成并应用」→ 进度走完 → **软重启** 生效
5. 想还原：点「恢复原厂动画」再软重启；每次生成都留档在 `animations/`，点「应用」可随时切回

模块卡片上的「动作」按钮（`action.sh`）会打印当前动画状态、是否生效以及挂载日志。

## 原理

Android 的 `bootanimation` 只认 `bootanimation.zip`：`desc.txt` + 一串 **PNG/JPG/WebP 帧**（本机原厂就是 5 张 1440×3200 的 PNG、5 fps 无限循环）。

所以 WebUI 在手机本地做：

```
MP4 ──WebView <video> 解码──▶ canvas 逐帧绘制 ──▶ JPEG ──▶ 自写 STORE zip ──▶ bootanimation.zip
```

不依赖 ffmpeg、不联网、不需要电脑。`desc.txt` 由界面参数生成：`<宽> <高> <帧率>` + `p 1 0 part0`（循环时 `p 0 0 part0`）。

### 最大的坑：SELinux 标签

`bootanim` 运行在 `u:r:bootanim:s0` 域，**默认无权读取 `/data/adb`（`adb_data_file` 标签）上的文件**。文件放在 /data 里 bind 挂载过去后，开机时会出现：

```
avc: denied { read } for name="bootanimation.zip" tcontext=u:object_r:adb_data_file:s0 tclass=file
BootAnimation: No animation file          ← 然后退回系统内置的安卓默认动画
```

注意：以 root shell（`ksu` 域）手动跑 `bootanimation` 是**看不出这个问题的**，只有真正由 init 拉起的 `bootanim` 域才会被拒。

所以模块在**每次开机挂载前**、以及 **WebUI 每次写盘后**都会执行：

```sh
chcon u:object_r:system_file:s0 /data/adb/bootanim_studio/bootanimation.zip
```

验证方法（不需要真重启）：

```sh
setprop service.bootanim.exit 0
setprop ctl.start bootanim        # 由 init 以 bootanim 域启动
logcat -d | grep BootAnimation    # 应看到 "... is loaded successfully" + "Playing files"
setprop service.bootanim.exit 1
```


## WebUI 与 SukiSU 的接口适配（踩过的坑）

SukiSU Nova 注入的 `ksu` 对象和 KernelSU 官方的 JS SDK 语义不同，实测结果：

| 事项 | 实测行为 |
| --- | --- |
| 调用形式 | **只支持单参数** `ksu.exec(cmd)`；传 `(cmd, options)` 得到 `undefined`，传三个参数直接抛 `Java exception was raised` |
| 返回值 | 只有 stdout，**没有 errno/stderr**，而且**只保留输出的最后一行** |
| 命令长度 | ≤65536 字符稳定；131072 会被静默截断（返回空） |
| `moduleInfo()` | 返回 JSON 字符串，含 `moduleDir` / `version` / `enabled` |

因此 `app.js` 里：

- 所有命令统一封装成 `sh(cmd)`：内部用 `o=$({ cmd } 2>&1); r=$?; printf '%s' "$o" | tr '\n' '\001'; echo " __KSU_RC=$r"`，**把输出压成一行**再回传，两种语义都能拿到完整内容 + 退出码
- 二进制写入按 24KB 分块（base64 后约 32K 字符），失败自动减半；落盘后校验**总长度**和**尾部 24 字节**
- 日志同时写 `log/webui.log`，出问题可直接查看

## 目录结构

```
模块 /data/adb/modules/bootanim_studio/
├── module.prop
├── customize.sh        # 安装：备份原厂动画、建数据目录
├── post-fs-data.sh     # 开机挂载自定义动画并写日志
├── action.sh           # 「动作」按钮：打印状态
└── webroot/            # WebUI（index.html / app.js / style.css）

数据 /data/adb/bootanim_studio/
├── bootanimation.zip   # 当前生效的自定义动画
├── original/           # 原厂动画备份
├── animations/         # 每次生成的历史副本
└── log/                # post-fs-data.log、webui.log
```

## 常见问题

**生成完没变化？** 需要一次软重启。重启后 WebUI 状态卡应显示「已生效」（靠比对 inode 判断）。

**显示「待软重启生效」但软重启后还是旧动画？** 点「查看挂载日志」，确认 `post-fs-data.sh` 是否执行、`mount` 是否成功。
如果日志里是 `mounting ... failed: No such file or directory`，那是**旧挂载的源文件被替换后挂载点悬空**导致的（v1.2.0 及更早的版本会这样）：旧脚本直接 `mount`，而 WebUI 当时用 `mv` 换文件、inode 变了。
v1.2.1 已两头修好：脚本先 `umount` 旧挂载再挂；WebUI 改成 `cat >` 就地覆盖，inode 不变，挂载不会失效。升级后重新生成一次即可。

**视频解码失败 / 导出被阻止？** 建议 H.264 编码的 MP4；若提示跨域画布，用「选择 MP4 视频」重新选一次。

**动画别做太大？** bootanimation 要整包读入内存，20MB 以内比较稳妥。

**删掉自定义动画/点「恢复原厂」后，开机变成“安卓机器人”默认动画？** 那是系统路径上还残留着指向**已删除文件**的挂载：bootanimation 打不开有效 zip，就退回内置的 `images/android-logo-mask.png` 动画（不是原厂 Redmi 动画）。v1.2.2 已修：脚本发现自定义文件不存在时也会先把旧挂载卸掉，正常回退原厂。

## 验证记录（本机：zorn / Android 17 / SukiSU Nova / ksud 3.0.0）

- 原厂动画：`/product/media/bootanimation.zip`，`desc.txt = 1440 3200 5`、`p 0 5 part0`
- JS 生成的 zip 经 `unzip -t` 校验，`desc.txt` 与帧数据正确
- 真实 720×1280 视频实测：逐帧解码 → JPEG（270×600 每帧约 7KB）→ 打包成功
- `post-fs-data.sh` 实跑：`/product` 与 `/system` 两个路径的 inode 均指向自定义文件，日志正常
- `ksu.exec` 语义：单参数、只回最后一行（见上表）
