/*
 * B站观看计时 — 内容脚本
 *
 * 计时条件（全部满足才计时）：
 *   1. 当前是 B 站视频/番剧/直播等播放页（首页、动态页一律不算）；
 *   2. 主播放器里的 <video> 真的在播放（没有暂停、没有缓冲/拖动、有画面数据）；
 *   3. 页面可见（或开启"后台播放也计时"）。
 *
 * 每 5 秒把一段 [from, to] 区间发给后台，由后台做并集累计。
 */

(() => {
  'use strict';

  if (window.__biliWatchTimerLoaded) return;
  window.__biliWatchTimerLoaded = true;

  const STORAGE_KEY = 'biliTracker';
  const TICK_MS = 1000;
  const CHUNK_MS = 5000;
  const MIN_RANGE_MS = 400;

  let settings = { countInBackground: false };

  // 正在累计的播放区间起点；null 表示当前没在计时
  let segStart = null;

  // 达到当日上限后置为 true：停止计时，并显示拦截弹窗
  let limitBlocked = false;

  // 待发送区间队列，失败可重试（后台按并集计算，重试不会重复）
  const queue = [];
  let sending = false;
  let retryTimer = null;

  /* ---------------------------- 页面 / 播放判断 ---------------------------- */

  const PLAYER_SELECTORS = [
    '#bilibili-player video',
    '#bilibiliPlayer video',
    '.bpx-player-video-wrap video',
    '.bpx-player-container video',
    '#live-player video',
    '.web-player video',
    '.bilibili-player video'
  ];

  function isVideoPage() {
    const host = location.hostname;
    if (!/(^|\.)bilibili\.com$/i.test(host)) return false;

    const path = location.pathname;

    // 直播间：live.bilibili.com/12345
    if (host === 'live.bilibili.com') {
      return /^\/(\d+|blanc\/\d+|blackboard\/\d+)/.test(path);
    }

    // 明确排除首页（首页有各种自动预览）
    if (path === '/' || path === '/index.html') return false;

    return /^\/(video\/|bangumi\/play\/|cheese\/play\/|list\/|festival\/|blackboard\/|medialist\/play\/|v\/story)/.test(
      path
    );
  }

  function isPlaying(v) {
    return !!v && !v.paused && !v.ended && !v.seeking && v.readyState >= 2;
  }

  /**
   * 找出真正在播放的视频。
   * 优先看主播放器：主播放器存在时只认它，避免推荐位/悬停预览被误计时。
   */
  function currentVideo() {
    for (const sel of PLAYER_SELECTORS) {
      const v = document.querySelector(sel);
      if (!v) continue;
      const r = v.getBoundingClientRect();
      if (r.width < 120 || r.height < 60) continue; // 容器被隐藏，继续找下一个
      return isPlaying(v) ? v : null;
    }

    // 兜底：没有标准播放器容器时，取画面最大的正在播放的视频
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      if (!isPlaying(v)) continue;
      const r = v.getBoundingClientRect();
      if (r.width < 320 || r.height < 180) continue;
      const area = r.width * r.height;
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  }

  function pageVisible() {
    if (document.visibilityState === 'visible') return true;
    const pip = document.pictureInPictureElement;
    return !!pip && !pip.paused;
  }

  function shouldCount() {
    if (limitBlocked) return false;
    if (!isVideoPage()) return false;
    if (!settings.countInBackground && !pageVisible()) return false;
    return !!currentVideo();
  }

  /* ------------------------------- 上报逻辑 ------------------------------- */

  function pump() {
    if (sending || !queue.length) return;

    sending = true;
    const range = queue[0];

    const done = (ok) => {
      sending = false;
      if (ok) queue.shift();
      if (queue.length) {
        if (!alive()) {
          // 扩展被重新加载 / 卸载，旧页面的上下文已失效，放弃重试
          queue.length = 0;
          return;
        }
        clearTimeout(retryTimer);
        retryTimer = setTimeout(pump, ok ? 0 : 2500);
      }
    };

    try {
      chrome.runtime.sendMessage({ type: 'BILI_ADD_RANGE', from: range[0], to: range[1] }, (res) => {
        const err = chrome.runtime.lastError;
        const ok = !err && !!res && res.ok === true;
        if (ok && res.limitReached) showLimit(res.todayMs, res.limitMs);
        done(ok);
      });
    } catch (e) {
      done(false);
    }
  }

  function alive() {
    try {
      return !!(chrome && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function enqueue(from, to) {
    if (!(to - from >= MIN_RANGE_MS)) return;
    if (!alive()) return;
    queue.push([from, to]);
    if (queue.length > 120) queue.splice(0, queue.length - 120);
    pump();
  }

  /** 结束当前区间（暂停、切走、关页面时调用） */
  function stopSegment(now) {
    if (segStart == null) return;
    const from = segStart;
    const to = now == null ? Date.now() : now;
    segStart = null;
    if (to - from >= MIN_RANGE_MS) enqueue(from, to);
  }

  function evaluate() {
    const now = Date.now();
    if (shouldCount()) {
      if (segStart == null) segStart = now;
    } else {
      stopSegment(now);
    }
  }

  /* ------------------------------- 主循环 ------------------------------- */

  setInterval(() => {
    const now = Date.now();

    if (!shouldCount()) {
      stopSegment(now);
      return;
    }

    if (segStart == null) {
      segStart = now;
      return;
    }

    if (now - segStart >= CHUNK_MS) {
      const from = segStart;
      segStart = now;
      enqueue(from, now);
    }
  }, TICK_MS);

  ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled', 'seeking', 'emptied'].forEach((name) => {
    document.addEventListener(name, evaluate, true);
  });

  document.addEventListener('visibilitychange', evaluate);
  window.addEventListener('pageshow', evaluate);
  window.addEventListener('pagehide', () => stopSegment(Date.now()));

  /* ------------------------------- 每日上限 ------------------------------- */

  function closeTab() {
    try {
      chrome.runtime.sendMessage({ type: 'BILI_CLOSE_TAB' }, () => {
        void chrome.runtime.lastError;
      });
    } catch (e) {
      /* ignore */
    }
  }

  function showLimit(todayMs, limitMs) {
    if (limitBlocked) return;
    limitBlocked = true;
    stopSegment(Date.now());

    // 先把视频暂停，避免弹窗后面还在计时
    try {
      for (const v of document.querySelectorAll('video')) {
        try {
          v.pause();
        } catch (e) {}
      }
    } catch (e) {}

    // 全屏时弹窗会被视频盖住，先退出全屏
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        document.exitFullscreen();
      } catch (e) {}
    }

    const modal = window.__biliLimitModal;
    if (modal && typeof modal.show === 'function') {
      modal.show({ todayMs, limitMs, onConfirm: closeTab });
    } else {
      closeTab();
    }
  }

  // 打开视频页时先问一次：今天已经到上限了就直接拦下来
  try {
    chrome.runtime.sendMessage({ type: 'BILI_GET_LIMIT' }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res && res.ok && res.limitReached && isVideoPage()) {
        showLimit(res.todayMs, res.limitMs);
      }
    });
  } catch (e) {
    /* ignore */
  }

  /* ------------------------------- 设置同步 ------------------------------- */

  function applySettings(value) {
    if (value && typeof value === 'object') {
      const next = Object.assign({}, settings, value);
      if (next.countInBackground !== settings.countInBackground) {
        settings = next;
        evaluate();
      } else {
        settings = next;
      }
    }
  }

  (async () => {
    try {
      const got = await chrome.storage.local.get(STORAGE_KEY);
      const raw = got ? got[STORAGE_KEY] : null;
      applySettings(raw && raw.settings);
    } catch (e) {
      /* ignore */
    }
  })();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      const next = changes[STORAGE_KEY].newValue;
      applySettings(next && next.settings);
    });
  } catch (e) {
    /* ignore */
  }

  /* ------------------------------- 弹窗查询 ------------------------------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'BILI_GET_PAGE_STATUS') return false;
    let playing = false;
    try {
      playing = !!currentVideo();
    } catch (e) {
      playing = false;
    }
    const counting = shouldCount();
    sendResponse({
      ok: true,
      videoPage: isVideoPage(),
      playing,
      counting,
      limitBlocked,
      // 当前这一段还没提交的时长，弹窗用它把秒数实时补上
      pendingMs: counting && segStart ? Math.max(0, Date.now() - segStart) : 0
    });
    return false;
  });
})();
