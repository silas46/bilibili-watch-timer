/*
 * content.js 逻辑自测：用假的 window/document/location 模拟 B 站页面。
 * 运行：node dev/test-content.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, '..', 'content.js'), 'utf8');

const T0 = Date.parse('2026-11-23T10:00:00+08:00');
let now = T0;

class FakeDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(now);
    else super(...args);
  }
  static now() {
    return now;
  }
}

const page = {
  host: 'www.bilibili.com',
  path: '/video/BV1xx411c7mD',
  visible: 'visible',
  playing: true,
  playerPresent: true
};

const sent = [];
const ranges = () => sent.filter((m) => m.type === 'BILI_ADD_RANGE');
const listeners = new Map();
const intervals = [];
let statusHandler = null;
let limitReached = false;

const video = {
  ended: false,
  seeking: false,
  readyState: 3,
  getBoundingClientRect: () => ({ width: 960, height: 540 })
};
Object.defineProperty(video, 'paused', { get: () => !page.playing });

const documentMock = {
  get visibilityState() {
    return page.visible;
  },
  pictureInPictureElement: null,
  querySelector(sel) {
    if (!page.playerPresent) return null;
    return sel.includes('video') ? video : null;
  },
  querySelectorAll(sel) {
    if (sel !== 'video') return [];
    return page.playerPresent ? [video] : [];
  },
  addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  }
};

const windowMock = {
  addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  }
};

const chrome = {
  storage: {
    local: {
      async get() {
        return { biliTracker: { settings: { countInBackground: false } } };
      }
    },
    onChanged: { addListener: () => {} }
  },
  runtime: {
    id: 'test-extension-id',
    lastError: undefined,
    sendMessage(msg, cb) {
      sent.push(msg);
      if (!cb) return;
      if (msg.type === 'BILI_GET_LIMIT' || msg.type === 'BILI_ADD_RANGE') {
        cb({
          ok: true,
          todayMs: limitReached ? 2_400_000 : 0,
          limitMs: 2_400_000,
          limitReached
        });
        return;
      }
      cb({ ok: true });
    },
    onMessage: {
      addListener: (fn) => {
        statusHandler = fn;
      }
    }
  }
};

vm.runInNewContext(code, {
  window: windowMock,
  document: documentMock,
  location: {
    get hostname() {
      return page.host;
    },
    get pathname() {
      return page.path;
    }
  },
  chrome,
  Date: FakeDate,
  setInterval: (fn) => {
    intervals.push(fn);
    return intervals.length;
  },
  setTimeout: (fn) => {
    fn();
    return 0;
  },
  clearTimeout: () => {},
  console
});

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push('  PASS  ' + name);
  } catch (e) {
    results.push('  FAIL  ' + name + ' -> ' + e.message);
    process.exitCode = 1;
  }
}

/** 推进 1 秒并触发主循环 */
function tick(seconds = 1) {
  now += seconds * 1000;
  for (const fn of intervals) fn();
}

function fire(name) {
  for (const fn of listeners.get(name) || []) fn({ type: name });
}

function askStatus() {
  let out = null;
  statusHandler({ type: 'BILI_GET_PAGE_STATUS' }, {}, (res) => (out = res));
  return out;
}

await new Promise((r) => setImmediate(r)); // 等设置异步加载完成

/* 1. 首页不计时 */
page.path = '/';
page.playing = true;
for (let i = 0; i < 8; i++) tick();
check('首页不计时', () => assert.equal(ranges().length, 0));

/* 2. 视频页播放中开始计时 */
page.path = '/video/BV1xx411c7mD';
for (let i = 0; i < 7; i++) tick();
check('视频页播放会切出区间', () => assert.ok(sent.length >= 1));
check('区间长度为 5 秒', () => {
  const r = ranges()[0];
  assert.equal(r.type, 'BILI_ADD_RANGE');
  assert.equal(r.to - r.from, 5000);
});
check('状态显示正在计时', () => {
  const s = askStatus();
  assert.equal(s.counting, true);
  assert.equal(s.videoPage, true);
  assert.equal(s.playing, true);
  assert.ok(s.pendingMs > 0, '待提交时长应大于 0');
});

/* 3. 暂停立即结算 */
const beforePause = ranges().length;
page.playing = false;
fire('pause');
check('暂停后补发剩余区间', () => assert.ok(ranges().length > beforePause));
check('暂停后不再计时', () => {
  const s = askStatus();
  assert.equal(s.counting, false);
  assert.equal(s.playing, false);
});

/* 4. 暂停期间不产生新区间 */
const afterPause = ranges().length;
for (let i = 0; i < 5; i++) tick();
check('暂停期间零上报', () => assert.equal(ranges().length, afterPause));

/* 5. 无播放器容器（如首页预览）不误计时 */
page.playing = true;
page.playerPresent = false;
fire('play');
for (let i = 0; i < 4; i++) tick();
check('找不到播放器时不计时', () => assert.equal(askStatus().counting, false));

page.playerPresent = true;
fire('play');
tick();
check('恢复播放后重新计时', () => assert.equal(askStatus().counting, true));

/* 6. 切到后台：默认不计时 */
page.visible = 'hidden';
fire('visibilitychange');
const afterHide = ranges().length;
for (let i = 0; i < 4; i++) tick();
check('后台默认不计时', () => assert.equal(askStatus().counting, false));
check('切走后不再新增区间', () => assert.equal(ranges().length, afterHide));

/* 7. 非 B 站域名不计时 */
page.visible = 'visible';
page.host = 'www.example.com';
check('其它网站不计时', () => assert.equal(askStatus().videoPage, false));

/* 8. 每日上限：接口返回已达上限时拦截并请求关闭标签页 */
page.host = 'www.bilibili.com';
page.path = '/video/BV1xx411c7mD';
page.visible = 'visible';
page.playing = true;
limitReached = true;
fire('play');
for (let i = 0; i < 7; i++) tick();
check('到上限后请求关闭标签页', () => {
  assert.ok(sent.some((m) => m.type === 'BILI_CLOSE_TAB'), '没有发送关闭指令');
});
check('到上限后不再计时', () => {
  const s = askStatus();
  assert.equal(s.counting, false);
  assert.equal(s.limitBlocked, true);
});

console.log(results.join('\n'));
console.log(process.exitCode ? '\n有失败用例' : '\n全部通过');
