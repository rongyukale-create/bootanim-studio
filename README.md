# 开机动画工作台 (Boot Animation Studio)

一个 **KernelSU / SukiSU 模块**：把手机里任意 **MP4 视频**变成 **Android 开机动画**，并带一个 WebUI —— 直接在管理器的模块页面里选视频、截取片段、调帧率/分辨率/画质，一键生成并应用。

不修改任何只读分区，卸载模块即完全还原原厂动画。

## 特性

- **MP4 → 开机动画**：在手机上逐帧解码、编码、打包，不依赖 ffmpeg、不联网、不需要电脑
- **WebUI 调参**：起始位置 / 片段时长 / 帧率 / 分辨率 / 画质 / 填充方式 / 循环
- **历史版本**：每次生成自动留档，可随时切回
- **一键恢复原厂**：删除自定义文件并即时卸载挂载
- **自诊断**：内置环境自检与挂载日志，出问题能直接定位

## 安装

```sh
# KernelSU / SukiSU 管理器 → 模块 → 从存储安装，选择 zip
# 或命令行：
su -c "ksud module install /sdcard/Download/bootanim_studio.zip"
```

安装后重启一次（或软重启）激活模块。

## 使用

1. 管理器 → 模块 → 开机动画工作台 → **WebUI**
2. 「选择 MP4 视频」（只在本机解码，不上传）
3. 调参数：默认跟随屏幕分辨率、12 fps、6 秒；横屏视频建议「完整显示（留黑边）」
4. 「生成并应用」→ 立即同步到系统
5. 想还原：点「恢复原厂动画」

模块卡片上的「动作」按钮会打印当前动画状态、是否生效以及最近一次挂载日志。

## 原理

Android 的 `bootanimation` 只认 `bootanimation.zip`：`desc.txt` + 一串图片帧（本机原厂就是 5 张 1440×3200 的 PNG、5 fps 无限循环）。所以 WebUI 在手机本地做：

```
MP4 ──WebView <video> 解码──▶ canvas 逐帧绘制 ──▶ JPEG ──▶ 自写 STORE zip ──▶ bootanimation.zip
```

`desc.txt` 由界面参数生成：`<宽> <高> <帧率>` + `p 1 0 part0`（循环时为 `p 0 0 part0`）。

生成的文件放在 `/data/adb/bootanim_studio/bootanimation.zip`（模块目录之外，升级不丢），开机时由 `post-fs-data.sh` bind 挂载到 `/product/media/bootanimation.zip` 与 `/system/media/bootanimation.zip`。

### 踩过的坑（都已在代码里处理）

| 问题 | 现象 | 处理 |
|---|---|---|
| **SELinux 标签** | `bootanim` 域无权读 `/data/adb`（`adb_data_file`），日志 `avc: denied { read }` + `No animation file`，开机退回系统内置的安卓默认动画 | 挂载前和写盘后都 `chcon u:object_r:system_file:s0` |
| **旧挂载悬空** | 重新生成后再开机，`mount` 报 `No such file or directory` | 挂载前先 `umount` 旧挂载；写盘用 `cat >` 就地覆盖，保持 inode 不变 |
| **删除文件后仍显默认动画** | 恢复原厂后开机是安卓机器人动画 | 文件不存在时也先卸载旧挂载，正常回退原厂 |
| **SukiSU 的 exec 接口** | 传 `(cmd, options)` 得到 `undefined`，三参数直接抛 Java 异常；返回值只有最后一行输出 | 只传单参数；命令内把输出压成一行并回显退出码；分块写入 + 落盘校验 |

## 目录

```
.
├── bootanim_studio/          # 模块源码
│   ├── module.prop
│   ├── customize.sh          # 安装脚本（备份原厂动画）
│   ├── post-fs-data.sh       # 开机挂载自定义动画（含 SELinux 标签修复）
│   ├── action.sh             # 「动作」按钮：打印状态
│   ├── webroot/              # WebUI（index.html / app.js / style.css）
│   └── META-INF/             # 兼容 Magisk/Recovery 刷入
├── share/                    # 分发包用的 README / LICENSE 模板
├── build_module_zip.sh       # 用纯 shell 打模块 zip（设备上没有 zip 命令）
└── build_share.sh            # 生成对外分发版（WebUI JS 打包、署名替换）
```

## 构建

两个脚本都是给 **Android 设备上的 busybox 环境**写的（因为设备上通常没有 `zip`、`node`）：

```sh
# 模块包
sh build_module_zip.sh bootanim_studio bootanim_studio.zip

# 对外分发版（需先安装 /system/bin/base64；会输出到 dist/）
sh build_share.sh
```

在 PC 上则可以直接 `zip -r module.zip bootanim_studio`，并在 `build_share.sh` 里把入口脚本里的打包命令换掉。

## 已知限制

- **只在作者自己的机型上实测过**（Xiaomi / Android 17 / KernelSU 3.0），其他 ROM 的 `bootanimation` 实现可能不同
- 部分 ROM 的开机动画解码库只支持 PNG，视频帧质量/体积需要权衡
- 动画建议控制在 20MB 以内（`bootanimation` 会整包读入内存）

## 许可

见 [LICENSE](LICENSE)。请勿去除署名后二次分发。
