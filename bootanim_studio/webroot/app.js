'use strict';

/* ==========================================================================
 * 开机动画工作台 · WebUI
 * MP4 → JPEG 帧序列 → bootanimation.zip（STORE 方式打包）
 * ========================================================================== */

var MODID = 'bootanim_studio';
var MODDIR = '/data/adb/modules/' + MODID;
/* 用户数据放在模块目录之外：升级/重装模块不会覆盖已生成的动画 */
var DATA_DIR = '/data/adb/' + MODID;
var MASTER = DATA_DIR + '/bootanimation.zip';
var ORIGINAL = DATA_DIR + '/original/bootanimation.zip';
var SAVED_DIR = DATA_DIR + '/animations';
var STATE_FILE = DATA_DIR + '/state.json';
var PF_LOG = DATA_DIR + '/log/post-fs-data.log';
var INSTALLED = false;

function resolvePaths() {
  var info = readModuleInfo();
  if (info && info.moduleDir) MODDIR = String(info.moduleDir);
  INSTALLED = sh("[ -d '" + MODDIR + "' ] && echo yes").stdout.trim() === 'yes';
  if (!INSTALLED) {
    var alt = '/data/adb/modules_update/' + MODID;
    if (sh("[ -d '" + alt + "' ] && echo yes").stdout.trim() === 'yes') { MODDIR = alt; INSTALLED = true; }
  }
  var mk = sh("mkdir -p '" + DATA_DIR + "' '" + SAVED_DIR + "' '" + DATA_DIR + "/original' '" + DATA_DIR + "/log'");
  if (mk.errno !== 0) logLine('无法创建数据目录 ' + DATA_DIR + '：' + (mk.stderr || '未知原因'));
}

var $ = function (sel) { return document.querySelector(sel); };
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
var pad = function (n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; };

/* ---------------- 日志 ---------------- */
var LOGQ = [];

function logLine(msg) {
  var box = $('#logBox');
  var t = new Date();
  var stamp = '[' + pad(t.getHours(), 2) + ':' + pad(t.getMinutes(), 2) + ':' + pad(t.getSeconds(), 2) + '] ';
  var line = document.createElement('div');
  line.textContent = stamp + msg;
  if (box) { box.appendChild(line); box.scrollTop = box.scrollHeight; }
  LOGQ.push(stamp + msg);
  if (LOGQ.length >= 15) { try { flushLog(); } catch (e) { /* ignore */ } }
}

/* 日志同时落到 /data/adb/bootanim_studio/log/webui.log，出问题可以直接回看 */
/* 立刻把当前状态同步到系统：在 init 的挂载命名空间里重跑模块的挂载脚本
 * （这样生成/切换/恢复后不需要等软重启，系统状态也不会和文件状态不一致） */
function syncSystemNow(reason) {
  if (!hasKsu()) return false;
  var script = MODDIR + '/post-fs-data.sh';
  var r = sh("nsenter -t 1 -m sh '" + script + "' 2>&1");
  if (r.errno === 0) {
    logLine('已同步到系统：' + reason);
    return true;
  }
  var first = (r.stdout || r.stderr || '').split('\n')[0];
  logLine('立即同步失败（' + reason + '）：' + first + '；软重启后仍会生效');
  return false;
}


window.addEventListener('error', function (e) {
  logLine('脚本错误: ' + (e.message || e.error));
  try { flushLog(); } catch (err) { /* ignore */ }
});
window.addEventListener('unhandledrejection', function (e) {
  var r = e.reason;
  logLine('异常: ' + (r && r.message ? r.message : String(r)));
  try { flushLog(); } catch (err) { /* ignore */ }
});

function setBar(p) {
  var bar = $('#bar');
  if (!bar) return;
  bar.style.width = Math.max(0, Math.min(1, p)) * 100 + '%';
}

/* ---------------- KernelSU 桥 ---------------- */
/* 实测（SukiSU Nova / com.sukisu.nova，2026-12）：
 *   - ksu.exec 只接受 1 个参数：exec(cmd) 直接返回 stdout 字符串，没有 errno/stderr
 *   - 传 (cmd, options) 得到 undefined；传 3 个参数会抛 "Java exception was raised"
 *   - 命令行安全上限约 64K 字符（128K 会被静默截断成空输出）
 * 所以统一走单参数调用，并在命令尾部自己回显退出码、把 stderr 并进 stdout。
 * 其它分支（KernelSU 官方 / Magisk）的签名保留作兜底，启动时探测一次。 */

function hasKsu() {
  return typeof ksu !== 'undefined' && ksu !== null && typeof ksu.exec === 'function';
}

var execCall = null;
var execMode = '';

function execWith(mode, cmd) {
  if (mode === 'one') return ksu.exec(cmd);
  if (mode === 'str') return ksu.exec(cmd, JSON.stringify({ cwd: '/' }));
  if (mode === 'obj') return ksu.exec(cmd, { cwd: '/' });
  if (mode === 'cb') {
    var got = null;
    ksu.exec(cmd, JSON.stringify({ cwd: '/' }), function (errno, stdout, stderr) {
      got = { errno: errno, stdout: stdout, stderr: stderr };
    });
    return got;
  }
  return null;
}

var EXEC_MODES = ['one', 'str', 'obj', 'cb'];

function pickExec() {
  if (execCall) return execCall;
  for (var i = 0; i < EXEC_MODES.length; i++) {
    var mode = EXEC_MODES[i];
    try {
      var r = execWith(mode, 'echo KSU_READY_' + i);
      var text = (typeof r === 'string') ? r : (r ? JSON.stringify(r) : '');
      if (text && text.indexOf('KSU_READY_' + i) >= 0) {
        execMode = mode;
        execCall = function (cmd) { return execWith(mode, cmd); };
        return execCall;
      }
    } catch (e) { /* 换下一种签名 */ }
  }
  return null;
}

function parseExec(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') {
    if (typeof raw.then === 'function') return null;
    return {
      stdout: (raw.stdout === undefined || raw.stdout === null) ? '' : String(raw.stdout),
      hasErrno: ('errno' in raw),
      errno: raw.errno,
      stderr: raw.stderr ? String(raw.stderr) : ''
    };
  }
  return { stdout: String(raw), hasErrno: false, errno: undefined, stderr: '' };
}

function sh(cmd) {
  if (!hasKsu()) return { errno: -1, stdout: '', stderr: '未在 KernelSU WebUI 中运行' };
  var call = pickExec();
  if (!call) return { errno: -1, stdout: '', stderr: 'WebUI 的 exec 接口不可用' };

  /* 不同分支的 exec 有的返回整段 stdout，有的只返回最后一行；
     所以先把输出压成一行（换行替换为 \x01），再在行尾追加退出码，两种语义都能取全。 */
  var wrapped = 'o=$({ ' + cmd + '\n} 2>&1); r=$?; printf "%s" "$o" | tr "\\n" "\\001"; echo " __KSU_RC=$r"';
  var parsed;
  try {
    parsed = parseExec(call(wrapped));
  } catch (e) {
    return { errno: -1, stdout: '', stderr: String(e && e.message ? e.message : e) };
  }
  if (!parsed) return { errno: -1, stdout: '', stderr: 'exec 返回无法解析' };

  var text = parsed.stdout;
  var rc = parsed.hasErrno ? parseInt(parsed.errno, 10) : 0;
  var marker = text.lastIndexOf('__KSU_RC=');
  if (marker >= 0) {
    var m = text.substring(marker + 9).match(/^\s*(-?\d+)/);
    if (m) rc = parseInt(m[1], 10);
    text = text.substring(0, marker).replace(/\s+$/, '');
  }
  if (typeof rc !== 'number' || isNaN(rc)) rc = 0;
  return { errno: rc, stdout: text.split('\x01').join('\n'), stderr: parsed.stderr || '' };
}

/* SukiSU 的 moduleInfo() 返回 JSON 字符串 */
var MODINFO = null;

function readModuleInfo() {
  if (!hasKsu() || typeof ksu.moduleInfo !== 'function') return null;
  try {
    var raw = ksu.moduleInfo();
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (e) { return null; }
    }
    if (raw && typeof raw === 'object') { MODINFO = raw; return raw; }
  } catch (e) { /* ignore */ }
  return null;
}

function toast(msg) {
  try {
    if (hasKsu() && typeof ksu.toast === 'function') { ksu.toast(msg); return; }
  } catch (e) { /* ignore */ }
  logLine(msg);
}

/* ---------------- 二进制写入 ---------------- */
/* 单次命令控制在 24KB 原始字节（base64 后约 32K 字符），落盘后校验总长度和尾部字节 */
var WRITE_CHUNK = 24 * 1024;

function toBase64(u8) {
  var s = '';
  var step = 0x8000;
  for (var i = 0; i < u8.length; i += step) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + step, u8.length)));
  }
  return btoa(s);
}

function toHex(u8) {
  var s = '';
  for (var i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return s;
}

async function writeRemoteFile(path, u8, onProgress) {
  var dir = path.substring(0, path.lastIndexOf('/'));
  var mk = sh("mkdir -p '" + dir + "'");
  if (mk.errno !== 0) throw new Error('目录不可写: ' + (mk.stderr || dir));

  var total = u8.length;
  var lastErr = '';

  for (var attempt = 0; attempt < 2; attempt++) {
    var chunk = (attempt === 0) ? WRITE_CHUNK : 8 * 1024;
    var tmp = path + '.part';
    sh("rm -f '" + tmp + "'");

    var off = 0;
    var failed = false;
    while (off < total) {
      var end = Math.min(off + chunk, total);
      var r = sh("printf '%s' '" + toBase64(u8.subarray(off, end)) + "' | base64 -d >> '" + tmp + "'");
      if (r.errno !== 0) {
        if (chunk > 2048) {
          chunk = Math.floor(chunk / 2);
          logLine('分块被拒，降到 ' + chunk + ' 字节重试');
          await sleep(0);
          continue;
        }
        failed = true;
        lastErr = r.stderr || ('errno ' + r.errno);
        break;
      }
      off = end;
      if (onProgress) onProgress(off / total);
      await sleep(0);
    }
    if (failed) continue;

    /* 就地覆盖（cat > 而不是 mv）：保持 inode 不变，已存在的 bind 挂载不会因为源文件被替换而悬空 */
    var mv = sh("cat '" + tmp + "' > '" + path + "' && rm -f '" + tmp + "' && chmod 0644 '" + path + "' && stat -c %s '" + path + "'");    var size = parseInt((mv.stdout || '').trim(), 10);
    if (size !== total) {
      lastErr = '落盘长度不符（' + size + ' / ' + total + '）';
      logLine(lastErr + '，重试');
      continue;
    }

    var n = Math.min(24, total);
    var want = toHex(u8.subarray(total - n));
    var got = sh("tail -c " + n + " '" + path + "' | od -An -v -tx1 | tr -d ' \\n'").stdout.trim().toLowerCase();
    if (got && got !== want) {
      sh("rm -f '" + path + "'");
      lastErr = '尾部校验不一致';
      logLine(lastErr + '，重试');
      continue;
    }
    /* bootanim 域读不了 adb_data_file 标签，必须改成 system_file，否则开机会退回安卓默认动画 */
    sh("chcon u:object_r:system_file:s0 '" + path + "' 2>/dev/null");
    return size;
  }
  throw new Error('写入失败: ' + lastErr);
}

/* ---------------- CRC32 + ZIP（STORE） ---------------- */
var CRC_TABLE = (function () {
  var t = new Uint32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(u8) {
  var c = 0xFFFFFFFF;
  for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function makeZip(entries) {
  var enc = new TextEncoder();
  var d = new Date();
  var dosTime = (((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) | 0)) & 0xFFFF;
  var dosDate = ((((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)) & 0xFFFF;
  var locals = [];
  var centrals = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var name = enc.encode(entries[i].name);
    var data = entries[i].data;
    var crc = crc32(data);

    var lh = new Uint8Array(30 + name.length);
    var lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    lh.set(name, 30);
    locals.push(lh, data);

    var cd = new Uint8Array(46 + name.length);
    var cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    centrals.push(cd);

    offset += lh.length + data.length;
  }

  var cdSize = 0;
  for (var j = 0; j < centrals.length; j++) cdSize += centrals[j].length;

  var eocd = new Uint8Array(22);
  var ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  var parts = locals.concat(centrals, [eocd]);
  var totalSize = offset + cdSize + 22;
  var out = new Uint8Array(totalSize);
  var p = 0;
  for (var q = 0; q < parts.length; q++) { out.set(parts[q], p); p += parts[q].length; }
  return out;
}

/* ---------------- 设备尺寸 ---------------- */
var deviceSize = { w: 1080, h: 2400, pw: 1440, ph: 3200 };

function readDeviceSize() {
  var out = sh('wm size').stdout || '';
  var m = out.match(/Override size:\s*(\d+)x(\d+)/i);
  var pm = out.match(/Physical size:\s*(\d+)x(\d+)/i);
  if (m) { deviceSize.w = parseInt(m[1], 10); deviceSize.h = parseInt(m[2], 10); }
  if (pm) { deviceSize.pw = parseInt(pm[1], 10); deviceSize.ph = parseInt(pm[2], 10); }
  if (!m && pm) { deviceSize.w = deviceSize.pw; deviceSize.h = deviceSize.ph; }
  var sel = $('#res');
  if (sel && sel.options.length >= 3) {
    sel.options[0].text = '跟随屏幕（' + deviceSize.w + '×' + deviceSize.h + '）';
    sel.options[2].text = '物理全分辨率（' + deviceSize.pw + '×' + deviceSize.ph + '）';
  }
  var cw = $('#cw'), ch = $('#ch');
  if (cw) cw.value = deviceSize.w;
  if (ch) ch.value = deviceSize.h;
}

/* ---------------- 视频载入 ---------------- */
var videoURL = null;
var videoMeta = { duration: 0, width: 0, height: 0 };
var videoReady = false;
var currentName = '';

function useVideo(blob, name, size) {
  var v = $('#video');
  if (videoURL) { try { URL.revokeObjectURL(videoURL); } catch (e) { /* ignore */ } }
  videoURL = URL.createObjectURL(blob);
  videoReady = false;
  currentName = name;
  v.src = videoURL;
  v.load();
  $('#fileHint').textContent = name + ' · ' + (size / 1048576).toFixed(1) + ' MB';
  logLine('载入视频: ' + name);

  v.onloadedmetadata = async function () {
    var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    videoMeta = { duration: dur, width: v.videoWidth, height: v.videoHeight };
    logLine('视频信息: ' + videoMeta.width + '×' + videoMeta.height + ' · ' + dur.toFixed(2) + 's');
    var maxStart = Math.max(0, dur - 0.3);
    var sRange = $('#start');
    sRange.max = maxStart > 0 ? maxStart.toFixed(2) : '0';
    sRange.value = 0;
    var dRange = $('#dur');
    var maxDur = Math.max(0.5, Math.min(30, dur > 0 ? dur : 6));
    dRange.max = maxDur.toFixed(1);
    dRange.value = Math.min(6, maxDur).toFixed(1);
    syncLabels();
    await primeVideo();
    await grabFrame(parseFloat(sRange.value) || 0);
    videoReady = true;
    $('#buildBtn').disabled = false;
  };
  v.onerror = function () {
    videoReady = false;
    logLine('视频解码失败（可能是 WebView 不支持的编码，建议 H.264 + AAC 的 MP4）');
    toast('该视频编码不被支持，请换成 H.264 的 MP4');
  };
}

async function primeVideo() {
  var v = $('#video');
  try {
    v.muted = true;
    await v.play();
    v.pause();
    v.currentTime = 0;
  } catch (e) { /* 部分 WebView 禁止自动播放，忽略 */ }
}

function seekTo(v, t) {
  return new Promise(function (resolve) {
    var done = false;
    var timer = null;
    function finish() {
      if (done) return;
      done = true;
      v.removeEventListener('seeked', finish);
      if (timer) clearTimeout(timer);
      resolve();
    }
    v.addEventListener('seeked', finish);
    timer = setTimeout(finish, 1200);
    try { v.currentTime = t; } catch (e) { finish(); }
  });
}

async function grabFrame(t) {
  var v = $('#video');
  try {
    await seekTo(v, Math.max(0, t));
  } catch (e) { /* ignore */ }
  var xf = $('#framePreview');
  if (!xf) return;
  var w = 270, h = Math.round(270 * deviceSize.h / deviceSize.w);
  xf.width = w; xf.height = h;
  var ctx = xf.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  if (v.videoWidth) {
    var s = Math.min(w / v.videoWidth, h / v.videoHeight);
    var dw = v.videoWidth * s, dh = v.videoHeight * s;
    ctx.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
}

/* ---------------- 帧采集 ---------------- */
function canvasToBlob(canvas, quality) {
  return new Promise(function (resolve, reject) {
    if (canvas.toBlob) {
      canvas.toBlob(function (b) {
        if (b) resolve(b); else reject(new Error('JPEG 编码失败'));
      }, 'image/jpeg', quality);
    } else {
      try {
        var data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        var bin = atob(data);
        var u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        resolve(new Blob([u8], { type: 'image/jpeg' }));
      } catch (e) { reject(e); }
    }
  });
}

async function extractFrames(cfg, onProgress) {
  var v = $('#video');
  var canvas = document.createElement('canvas');
  canvas.width = cfg.w;
  canvas.height = cfg.h;
  var ctx = canvas.getContext('2d', { alpha: false });
  var out = [];
  for (var i = 0; i < cfg.frames; i++) {
    var t = cfg.start + i / cfg.fps;
    if (videoMeta.duration > 0) t = Math.min(t, Math.max(0, videoMeta.duration - 0.04));
    await seekTo(v, t);
    ctx.fillStyle = cfg.bg;
    ctx.fillRect(0, 0, cfg.w, cfg.h);
    var vw = v.videoWidth || videoMeta.width;
    var vh = v.videoHeight || videoMeta.height;
    if (vw && vh) {
      var scale = cfg.fit === 'cover' ? Math.max(cfg.w / vw, cfg.h / vh) : Math.min(cfg.w / vw, cfg.h / vh);
      var dw = Math.round(vw * scale);
      var dh = Math.round(vh * scale);
      ctx.drawImage(v, Math.round((cfg.w - dw) / 2), Math.round((cfg.h - dh) / 2), dw, dh);
    }
    var blob = await canvasToBlob(canvas, cfg.quality);
    var buf = await blob.arrayBuffer();
    out.push({ name: 'part0/' + pad(i, 5) + '.jpg', data: new Uint8Array(buf) });
    if (onProgress) onProgress((i + 1) / cfg.frames);
    await sleep(0);
  }
  return out;
}

/* ---------------- 参数 ---------------- */
function currentConfig() {
  var fps = parseInt($('#fps').value, 10) || 12;
  var duration = parseFloat($('#dur').value) || 6;
  var start = parseFloat($('#start').value) || 0;
  var res = $('#res').value;
  var w, h;
  if (res === '720') { w = 720; h = 1600; }
  else if (res === 'full') { w = deviceSize.pw; h = deviceSize.ph; }
  else if (res === 'custom') { w = parseInt($('#cw').value, 10) || 1080; h = parseInt($('#ch').value, 10) || 2400; }
  else { w = deviceSize.w; h = deviceSize.h; }
  w = Math.max(128, Math.min(2160, w - (w % 2)));
  h = Math.max(128, Math.min(3840, h - (h % 2)));
  var frames = Math.max(1, Math.round(duration * fps));
  return {
    start: start,
    duration: duration,
    fps: fps,
    frames: frames,
    w: w,
    h: h,
    fit: $('#fit').value,
    quality: (parseInt($('#quality').value, 10) || 80) / 100,
    loop: $('#loop').checked,
    bg: '#000000'
  };
}

function syncLabels() {
  var cfg = currentConfig();
  $('#startVal').textContent = cfg.start.toFixed(1) + ' s';
  $('#durVal').textContent = cfg.duration.toFixed(1) + ' s';
  $('#fpsVal').textContent = cfg.fps + ' fps';
  $('#qVal').textContent = String(Math.round(cfg.quality * 100));
  var est = cfg.frames * cfg.w * cfg.h * 0.055 / 1048576;
  var text = '预计 ' + cfg.frames + ' 帧 · ' + cfg.w + '×' + cfg.h + ' · 约 ' + est.toFixed(1) + ' MB';
  if (est > 20) text += '（偏大，建议缩短时长或降低分辨率）';
  $('#estimate').textContent = text;
  $('#customResField').hidden = $('#res').value !== 'custom';
}

/* ---------------- 生成并应用 ---------------- */
async function buildAndApply() {
  if (!videoReady) { toast('先选择一个视频'); return; }
  var btn = $('#buildBtn');
  btn.disabled = true;
  setBar(0);
  var cfg = currentConfig();
  try {
    if (cfg.frames > 400) throw new Error('帧数过多（' + cfg.frames + '），请缩短时长或降低帧率');
    logLine('开始转换: ' + cfg.w + '×' + cfg.h + ' · ' + cfg.fps + 'fps · ' + cfg.frames + ' 帧');
    setBar(0.02);

    var frames = await extractFrames(cfg, function (p) { setBar(0.02 + p * 0.7); });
    logLine('帧采集完成，打包 zip…');
    setBar(0.74);

    var desc = cfg.w + ' ' + cfg.h + ' ' + cfg.fps + '\n' + 'p ' + (cfg.loop ? 0 : 1) + ' 0 part0\n';
    var entries = [{ name: 'desc.txt', data: new TextEncoder().encode(desc) }].concat(frames);
    var zip = makeZip(entries);
    logLine('zip 体积 ' + (zip.length / 1048576).toFixed(2) + ' MB，写入模块目录…');

    var size = await writeRemoteFile(MASTER, zip, function (p) { setBar(0.74 + p * 0.2); });

    var now = new Date();
    var stamp = '' + now.getFullYear() + pad(now.getMonth() + 1, 2) + pad(now.getDate(), 2) + '_' + pad(now.getHours(), 2) + pad(now.getMinutes(), 2) + pad(now.getSeconds(), 2);
    var savedName = 'ba_' + stamp + '.zip';
    sh("mkdir -p '" + SAVED_DIR + "' && cp -f '" + MASTER + "' '" + SAVED_DIR + '/' + savedName + "'");

    var state = {
      w: cfg.w, h: cfg.h, fps: cfg.fps, frames: cfg.frames,
      size: size, loop: cfg.loop, fit: cfg.fit,
      start: Number(cfg.start.toFixed(2)), duration: Number(cfg.duration.toFixed(2)),
      source: currentName,
      created: now.getFullYear() + '-' + pad(now.getMonth() + 1, 2) + '-' + pad(now.getDate(), 2) + ' ' + pad(now.getHours(), 2) + ':' + pad(now.getMinutes(), 2)
    };
    await writeRemoteFile(STATE_FILE, new TextEncoder().encode(JSON.stringify(state, null, 2)), null);

    var synced = syncSystemNow('新动画');
    setBar(1);
    logLine('完成：' + (size / 1048576).toFixed(2) + ' MB' + (synced ? '，已生效' : '，软重启后生效'));
    toast(synced ? '已生成并生效' : '已生成，软重启后生效');
  } catch (e) {
    var msg = e && e.message ? e.message : String(e);
    if (msg.indexOf('Tainted') >= 0 || msg.indexOf('tainted') >= 0) {
      msg = '浏览器阻止了画面导出（跨域画布），请用「选择 MP4 视频」重新选一次';
    }
    logLine('失败: ' + msg);
    toast('失败: ' + msg);
    throw e;
  } finally {
    btn.disabled = false;
    refreshStatus();
    refreshSaved();
    try { flushLog(); } catch (e) { /* ignore */ }
  }
}

/* ---------------- 状态 ---------------- */
function kvRow(k, v) {
  return '<div class="line"><span>' + k + '</span><span>' + v + '</span></div>';
}

function setTag(text, cls) {
  var tag = $('#stateTag');
  tag.textContent = text;
  tag.className = 'tag' + (cls ? ' ' + cls : '');
}

function refreshStatus() {
  var box = $('#statusKv');
  if (!hasKsu()) {
    box.innerHTML = '<div class="err">没有检测到 KernelSU WebUI 环境：请从 KernelSU 管理器的「模块 → 开机动画工作台 → WebUI」打开本页面。</div>';
    setTag('不可用', 'err');
    return;
  }
  var modExists = INSTALLED;
  if (!modExists) {
    box.innerHTML = '<div class="err">还没有检测到本模块：' + MODDIR + '<br>请先在 KernelSU 里安装 bootanim_studio 并软重启一次。</div>';
    setTag('待安装', 'err');
    return;
  }

  var has = sh("[ -f '" + MASTER + "' ] && echo yes || echo no").stdout.trim() === 'yes';
  var origSize = parseInt(sh("[ -f '" + ORIGINAL + "' ] && stat -c %s '" + ORIGINAL + "' || echo 0").stdout.trim(), 10) || 0;
  var freeKb = parseInt(sh("df -k /data 2>/dev/null | tail -1 | awk '{print $4}'").stdout.trim(), 10) || 0;

  var html = '';
  if (has) {
    var size = parseInt(sh("stat -c %s '" + MASTER + "'").stdout.trim(), 10) || 0;
    var raw = sh("cat '" + STATE_FILE + "' 2>/dev/null").stdout.trim();
    var st = null;
    try { st = JSON.parse(raw); } catch (e) { st = null; }
    html += kvRow('自定义动画', (size / 1048576).toFixed(2) + ' MB');
    if (st) {
      html += kvRow('规格', st.w + '×' + st.h + ' · ' + st.fps + ' fps · ' + st.frames + ' 帧');
      html += kvRow('来源', String(st.source || '—'));
      html += kvRow('生成时间', String(st.created || '—'));
    }
    var mid = sh("stat -c '%d:%i' '" + MASTER + "'").stdout.trim();
    var lid = sh("stat -c '%d:%i' /product/media/bootanimation.zip 2>/dev/null || stat -c '%d:%i' /system/media/bootanimation.zip 2>/dev/null").stdout.trim();
    if (mid && lid && mid === lid) setTag('已生效', 'ok');
    else setTag('待软重启生效', 'wait');
  } else {
    html += kvRow('自定义动画', '未设置（当前为原厂动画）');
    setTag('原厂动画', '');
  }
  html += kvRow('原厂备份', origSize ? (origSize / 1048576).toFixed(2) + ' MB' : '无');
  html += kvRow('剩余空间', freeKb ? (freeKb / 1048576).toFixed(1) + ' GB' : '未知');
  box.innerHTML = html;
}

function refreshSaved() {
  var list = $('#savedList');
  if (!hasKsu()) { list.innerHTML = '<div class="empty">—</div>'; return; }
  var out = sh("ls -1t '" + SAVED_DIR + "' 2>/dev/null | head -15").stdout.trim();
  if (!out) { list.innerHTML = '<div class="empty">还没有保存过动画</div>'; return; }
  var names = out.split('\n');
  var html = '';
  for (var i = 0; i < names.length; i++) {
    var n = names[i].trim();
    if (!n) continue;
    var sz = parseInt(sh("stat -c %s '" + SAVED_DIR + "/" + n + "' 2>/dev/null").stdout.trim(), 10) || 0;
    html += '<div class="item"><span class="name">' + n.replace(/</g, '&lt;') + '</span>' +
      '<span class="size">' + (sz / 1048576).toFixed(2) + ' MB</span>' +
      '<button class="btn ghost apply" type="button" data-name="' + n.replace(/"/g, '&quot;') + '">应用</button></div>';
  }
  list.innerHTML = html;
  var btns = list.querySelectorAll('.apply');
  for (var j = 0; j < btns.length; j++) {
    btns[j].addEventListener('click', function () {
      var name = this.getAttribute('data-name');
      var r = sh("cp -f '" + SAVED_DIR + "/" + name + "' '" + MASTER + "' && chmod 0644 '" + MASTER + "' && chcon u:object_r:system_file:s0 '" + MASTER + "' 2>/dev/null; echo ok");
      if (r.stdout.indexOf('ok') >= 0) {
        var synced = syncSystemNow('切换动画');
        logLine('已应用: ' + name + (synced ? '（已生效）' : '（软重启后生效）'));
        toast(synced ? '已应用并生效' : '已应用，软重启后生效');
        refreshStatus();
      } else {
        logLine('应用失败: ' + (r.stderr || '未知错误'));
      }
    });
  }
}

/* ---------------- 路径模式读取 ---------------- */
function basename(p) {
  var s = p.split('/');
  return s[s.length - 1] || 'video.mp4';
}

async function loadFromPath(path) {
  var clean = (path || '').trim();
  if (!clean) { toast('请输入视频路径'); return; }
  if (clean.indexOf("'") >= 0) { toast('路径里不能有单引号'); return; }
  var size = parseInt(sh("stat -c %s '" + clean + "' 2>/dev/null").stdout.trim(), 10) || 0;
  if (!size) { toast('读不到文件: ' + clean); return; }
  if (size > 40 * 1048576) { toast('路径模式仅支持 40MB 以内的视频'); return; }

  var CH = 65536;
  var parts = [];
  var read = 0;
  var i = 0;
  try {
    for (var off = 0; off < size; off += CH, i++) {
      var r = sh("dd if='" + clean + "' bs=" + CH + " skip=" + i + " count=1 2>/dev/null | base64");
      var b64 = (r.stdout || '').replace(/\s+/g, '');
      if (!b64) throw new Error('读取中断（偏移 ' + off + '）');
      var bin = atob(b64);
      var u8 = new Uint8Array(bin.length);
      for (var k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
      parts.push(u8);
      read += u8.length;
      setBar(read / size * 0.3);
      if (i % 8 === 0) { logLine('读取中 ' + (read / 1048576).toFixed(1) + ' MB'); await sleep(0); }
    }
  } catch (e) {
    logLine('路径读取失败: ' + (e.message || e));
    return;
  }
  var all = new Uint8Array(read);
  var pos = 0;
  for (var m = 0; m < parts.length; m++) { all.set(parts[m], pos); pos += parts[m].length; }
  logLine('路径读取完成: ' + (read / 1048576).toFixed(1) + ' MB');
  useVideo(new Blob([all], { type: 'video/mp4' }), basename(clean), read);
  setBar(0);
}

/* 自检：把 WebUI 侧的接口探测结果和典型命令的执行结果写到 DATA_DIR/log/webui.log，
   方便排查“页面能开但命令都不生效”这类问题（不依赖看屏幕）。 */
function runSelfCheck() {
  var lines = [];
  lines.push('time=' + new Date().toISOString());
  lines.push('exec-mode=' + (execMode || 'none'));
  var u = sh('id -u');
  lines.push('id-u=' + u.stdout.trim() + ' rc=' + u.errno);
  var d = sh("[ -d '" + MODDIR + "' ] && echo yes");
  lines.push('moddir=' + d.stdout.trim());
  var f = sh("df -k /data | tail -1 | awk '{print $4}'");
  lines.push('freekb=' + f.stdout.trim());
  lines.push('master=' + MASTER);
  var text = lines.join('\n') + '\n';
  writeRemoteFile(DATA_DIR + '/log/webui.log', new TextEncoder().encode(text), null).catch(function (e) {
    logLine('自检写入失败: ' + (e && e.message ? e.message : e));
  });
}

/* ---------------- 初始化 ---------------- */
function init() {
  try {
    if (hasKsu() && typeof ksu.moduleInfo === 'function') {
      var info = ksu.moduleInfo();
      if (typeof info === 'string') {
        try { info = JSON.parse(info); } catch (e) { info = {}; }
      }
      info = info || {};
      $('#modInfo').textContent = (info.name || '开机动画工作台') + (info.version ? ' · ' + info.version : '');
    } else {
      $('#modInfo').textContent = '开机动画工作台';
    }
  } catch (e) {
    $('#modInfo').textContent = '开机动画工作台';
  }

  if (hasKsu()) {
    if (pickExec()) logLine('已连接 KernelSU（exec 签名: ' + execMode + '）');
    else logLine('警告: 探测不到可用的 exec 接口，命令类功能不可用');
    resolvePaths();
    readDeviceSize();
  } else {
    logLine('提示：未检测到 ksu 接口，功能不可用。请在 KernelSU 管理器的 WebUI 中打开。');
  }

  refreshStatus();
  if (hasKsu() && execCall) runSelfCheck();
  if (hasKsu()) refreshSaved();

  $('#pickBtn').addEventListener('click', function () { $('#fileInput').click(); });

  $('#fileInput').addEventListener('change', function () {
    var f = this.files && this.files[0];
    if (!f) return;
    useVideo(f, f.name, f.size);
  });

  $('#pathBtn').addEventListener('click', function () {
    loadFromPath($('#pathInput').value).catch(function (e) { logLine('载入失败: ' + e); });
  });

  ['#start', '#dur', '#fps', '#res', '#fit', '#quality', '#loop', '#cw', '#ch'].forEach(function (sel) {
    var el = $(sel);
    if (!el) return;
    el.addEventListener('input', syncLabels);
    el.addEventListener('change', syncLabels);
  });

  $('#start').addEventListener('change', function () {
    grabFrame(parseFloat(this.value) || 0);
  });

  $('#buildBtn').addEventListener('click', function () {
    buildAndApply().catch(function () { /* 已记录 */ });
  });

  $('#refreshBtn').addEventListener('click', function () {
    refreshStatus();
    refreshSaved();
    logLine('已刷新状态');
  });

  $('#logBtn').addEventListener('click', function () {
    var r = sh("tail -n 40 '" + PF_LOG + "' 2>/dev/null");
    var text = (r.stdout || '').trim();
    logLine('---- 挂载日志 ----');
    if (!text) logLine('（还没有日志，软重启一次后生成）');
    else text.split('\n').forEach(function (l) { logLine('  ' + l); });
  });

  $('#restoreBtn').addEventListener('click', function () {
    var r = sh("rm -f '" + MASTER + "' '" + STATE_FILE + "' && echo ok");
    if ((r.stdout || '').indexOf('ok') >= 0) {
      var synced = syncSystemNow('回退原厂');
      logLine('已删除自定义动画，' + (synced ? '系统已切回原厂动画' : '软重启后恢复原厂'));
      toast(synced ? '已恢复原厂（已生效）' : '已恢复原厂，软重启后生效');
      refreshStatus();
    } else {
      logLine('操作失败: ' + (r.stderr || '未知错误'));
    }
  });

  syncLabels();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
