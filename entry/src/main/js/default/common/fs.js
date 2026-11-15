import * as system_file from "@system.file";

export default class fs {
    static get(uri, callback=undefined) {
        system_file.default.get({
            uri: uri,
            recursive: false,
            success: (data) => {
                if (callback) callback(undefined, data);
                data = null;
                return;
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        });
    }

    static delete(uri, callback=undefined) {
        system_file.default.delete({
            uri: uri,
            success: () => {
                if (callback) callback(undefined, true);
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        })
    }

    static listDir(uri, callback=undefined) {
        system_file.default.list({
            uri: uri,
            success: (data) => {
                if (callback) callback(undefined, data.fileList);
                data = null;
                return;
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        });
    }

    static rmDir(uri, callback=undefined) {
        system_file.default.rmdir({
            uri: uri,
            recursive: true,
            success: () => {
                if (callback) callback(undefined, true);
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        });
    }

    static copy(srcUri, dstUri, callback=undefined) {
        system_file.default.copy({
            srcUri: srcUri,
            dstUri: dstUri,
            success: (uri) => {
                if (callback) callback(undefined, uri);
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        })
    }

    /* ★ 2026-11-15：不传 length 裸读。
     *   真机 readText 对「length > 文件实际大小」会直接 fail（模拟器不会），
     *   传死 4096 去打一个 200 B 的 json，真机就是一条空结果。*/
    static readFile(uri, callback=undefined) {
        system_file.default.readText({
            uri: uri,
            success: (data) => {
                if (callback) callback(undefined, (data && data.text !== undefined) ? data.text : (data || ''));
            },
            fail: (data, code) => {
                if (callback) callback(code || true, data);
            }
        })
    }

    /* 分块读完整个文件：首块裸读，之后每次 4096、按 UTF-8 字节推进。
     *   ⚠️ position 单位是字节，不能用 t.length（字符数）。
     *   ⚠️ 末块再请求 4096 会「越过文件尾」，真机直接 fail（模拟器不会）。
     *      fail / 空返回时降级成「只传 position、不传 length」再读一次取剩余；
     *      只有明显不足一块才认作尾块，避免真机忽略 position 时重复累加。*/
    static readTextAll(uri, callback=undefined) {
        let acc = '';
        let pos = 0;
        let guard = 0;
        const utf8Len = (t) => {
            let n = 0;
            for (let i = 0; i < t.length; i++) {
                const c = t.charCodeAt(i);
                n += (c < 0x80) ? 1 : (c < 0x800 ? 2 : ((c >= 0xD800 && c <= 0xDFFF) ? 2 : 3));
            }
            return n;
        };
        const done = (err) => { if (callback) callback(err, acc); };
        const step = (bare) => {
            if (guard++ > 64) { done(undefined); return; }
            const opt = {
                uri: uri,
                success: (data) => {
                    const t = (data && data.text !== undefined) ? data.text : (data || '');
                    const n = utf8Len(t);
                    if (bare) {
                        if (t && n < 4096) acc += t;
                        done(undefined); return;
                    }
                    if (!t) {
                        if (pos > 0) { step(true); return; }
                        done(undefined); return;
                    }
                    acc += t;
                    if (n < 4096) { done(undefined); return; }
                    pos += n;
                    step(false);
                },
                fail: (data, code) => {
                    if (pos > 0 && !bare) { step(true); return; }
                    done(pos === 0 ? (code || true) : undefined);
                }
            };
            if (pos > 0) {
                opt.position = pos;
                if (!bare) opt.length = 4096;
            }
            system_file.default.readText(opt);
        };
        step(false);
    }

    static readLargeFile(uri, callback=undefined) {
        /* 用 readTextAll 统一分块（原来靠 file.get 拿 length，真机不准且会越界）*/
        fs.readTextAll(uri, (err, text) => {
            if (callback) callback(err, text);
        });
    }

    static access(uri, callback=undefined) {
        system_file.default.access({
            uri: uri,
            success: () => {
                if (callback) callback(undefined, true);
            },
            fail: (data, code) => {
                if (callback) callback((code === 301 ? undefined : code), (code === 301 ? false : data));
            }
        })
    }

    static writeFile(uri, text, callback=undefined) {
        system_file.default.writeText({
            uri: uri,
            text: text,
            success: () => {
                if (callback) callback(undefined, true);
            },
            fail: (data, code) => {
                if (callback) callback(code, data);
            }
        });
    }

    static printGeneralError(code, data, customTag="") {
        console.error(`fs process ${customTag} error, error reason ${data}, error code ${code}`);
    }

    static rawApi = system_file.default;
}