import File from '@system.file';

const _this = {
  lookupDict: lookupDict,
};

const SEP_ENTRY = "\u001e";
const SEP_OFFLEN = "\u001f";

function from94(str) {
  const CHAR_START = 33;
  const BASE = 94;
  let result = 0;
  for (let i = 0; i < str.length; i++) {
    result = result * BASE + (str.charCodeAt(i) - CHAR_START);
  }
  return result;
}

/**
 * @param baseDir 字典目录
 * @param key 查找的字符串
 * @param then 回调 (match, key, result)
 */
function lookupDict(baseDir, key, then) {
  const searchKey = key.toLowerCase();
  let depth = 0;

  // 记录最长前缀匹配
  let bestMatch = { key: "", off: -1, len: -1, depth: -1 };

  /* ★★★ 首次分块读全（对键盘完全兼容 ✓ 大 key0 也能用 ✓）
   *   官方 step(0,1024) 首次只读 1024 B ⇒
   *     键盘拼音词典 key0 = 160 B ✓ 行为不变 ✓
   *     中文词库 key0 = 18 KB ✗ 读不全 ⇒ 中文查询全 miss ✗
   *   ⇒ 首次按 4096 分块读到不满一屏 ✓ 两边都受益 ✓*/
  function readWhole(uri, cb) {
    var acc = '', pos = 0, guard = 0, settled = false;
    var utf8Len = function (t) {
      var n = 0;
      for (var i = 0; i < t.length; i++) {
        var c = t.charCodeAt(i);
        n += (c < 0x80) ? 1 : (c < 0x800 ? 2 : ((c >= 0xD800 && c <= 0xDFFF) ? 2 : 3));
      }
      return n;
    };
    var finish = function () { if (settled) return; settled = true; cb(acc); };
    /* ★ 2026-11-15：首次**不传 position/length** 裸读。
     *   真机 readText 对「length > 文件长度」直接 fail（key0 只有 160 B），
     *   传 4096 会把整个拼音词库读成空的 ⇒ 打了拼音没有任何候选。
     *   后续按 4096 分块、按 **UTF-8 字节数**推进；末块越界 fail 时
     *   降级「只传 position 不传 length」再读一次取剩余。*/
    var one = function (bare) {
      if (guard > 64) { finish(); return; }
      guard++;
      var opt = {
        uri: uri,
        fail: function () {
          if (pos > 0 && !bare) { one(true); return; }
          finish();
        },
        success: function (d) {
          var t = (d && d.text) || '';
          var n = utf8Len(t);
          if (bare) {
            if (t && n < 4096) acc += t;
            finish(); return;
          }
          if (!t) {
            if (pos > 0) { one(true); return; }
            finish(); return;
          }
          acc += t;
          pos += n;
          if (n < 4096) { finish(); return; }
          setTimeout(function () { one(false); }, 0);
        }
      };
      if (pos > 0) {
        opt.position = pos;
        if (!bare) opt.length = 4096;
      }
      File.readText(opt);
    };
    one(false);
  }

  function handleEntries(text) {
    const entries = text.split(SEP_ENTRY);
    const targetChar = searchKey[depth];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;

      const char = entry[0];
      const parts = entry.substring(1).split(SEP_OFFLEN);
      const vOff = from94(parts[0]);
      const vLen = from94(parts[1]);

      if (char === "_") {
        bestMatch.key = searchKey.substring(0, depth);
        bestMatch.off = vOff;
        bestMatch.len = vLen;
        bestMatch.depth = depth;
      }

      if (char === targetChar) {
        if (depth === searchKey.length) {
          break;
        }
        depth++;
        return setTimeout(() => step(vOff, vLen), 0);
      }
    }

    if (bestMatch.off !== -1) {
      readValue(bestMatch.off, bestMatch.len, bestMatch.depth, function (v) {
        then(depth === searchKey.length, bestMatch.key, v);
      });
    } else {
      then(false, "", null);
    }
  }

  function step(readOff, readLen) {
    /* 首次（depth=0）⇒ 分块读全 key0.dat ✓ 其余层仍按父条目给的精确区间 ✓ */
    if (depth === 0 && readOff === 0 && readLen === 1024) {
      readWhole(baseDir + "/key0.dat", function (full) {
        handleEntries(full || "");
      });
      return;
    }
    File.readText({
      uri: baseDir + "/key" + depth + ".dat",
      position: readOff,
      length: readLen,

      fail: (data, code) => {
        if (bestMatch.off !== -1) {
          readValue(bestMatch.off, bestMatch.len, bestMatch.depth, function (v) {
            then(bestMatch.key, v);
          });
        } else {
          then("", null);
        }
      },

      success: d => {
        const text = d.text;
        const entries = text.split(SEP_ENTRY);
        const targetChar = searchKey[depth];

        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry) continue;

          const char = entry[0];
          const parts = entry.substring(1).split(SEP_OFFLEN);
          const vOff = from94(parts[0]);
          const vLen = from94(parts[1]);

          // 处理当前节点的叶子数据 (前缀匹配)
          if (char === "_") {
            bestMatch.key = searchKey.substring(0, depth);
            bestMatch.off = vOff;
            bestMatch.len = vLen;
            bestMatch.depth = depth;
          }

          // 处理通往下一层的路径
          if (char === targetChar) {
            if (depth === searchKey.length) {
              // 精确匹配结束
              break;
            }
            depth++;
            return setTimeout(() => step(vOff, vLen), 0);
          }
        }

        // 没有找到下一层，返回最长匹配
        if (bestMatch.off !== -1) {
          readValue(bestMatch.off, bestMatch.len, bestMatch.depth, function (v) {
            then(bestMatch.key, v);
          });
        } else {
          then("", null);
        }
      }
    });
  }

  function readValue(vPos, vLen, vDepth, callback) {
    File.readText({
      uri: baseDir + "/value" + vDepth + ".dat",
      position: vPos,
      length: vLen,
      fail: function () { callback(null); },
      success: function (data) { callback(data.text); }
    });
  }

  step(0, 1024);
}

export default _this;