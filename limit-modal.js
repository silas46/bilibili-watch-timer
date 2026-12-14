/*
 * B站观看计时 — 每日上限弹窗
 *
 * 由 content.js 调用：
 *   window.__biliLimitModal.show({ todayMs, limitMs, onConfirm })
 * 弹窗盖在页面上，只有一个「确定并关闭页面」按钮，点击后调用 onConfirm。
 */

(() => {
  'use strict';

  if (window.__biliLimitModal) return;

  const HOST_ID = '__bili_timer_limit_host';

  function fmt(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    if (h > 0) return h + ' 小时 ' + (m > 0 ? m + ' 分' : '');
    if (m > 0) return m + ' 分钟';
    return total + ' 秒';
  }

  function clockSvg(color) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', color);
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9');

    const hands = document.createElementNS(NS, 'path');
    hands.setAttribute('d', 'M12 7v5l3 2');

    svg.appendChild(circle);
    svg.appendChild(hands);
    return svg;
  }

  function show(opts) {
    if (document.getElementById(HOST_ID)) return false;

    const options = opts || {};
    const limitMs = typeof options.limitMs === 'number' ? options.limitMs : 40 * 60 * 1000;
    const todayMs = typeof options.todayMs === 'number' ? options.todayMs : limitMs;
    const limitMin = Math.round(limitMs / 60000);

    const dark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const theme = dark
      ? { card: '#1f2127', border: '#2c303a', text: '#f2f4f8', body: '#b9bfcc', muted: '#7d8494' }
      : { card: '#ffffff', border: '#e9ecf2', text: '#16181d', body: '#4b5563', muted: '#9aa1b0' };

    const font =
      '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText =
      'all:initial;position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;' +
      'display:flex;align-items:center;justify-content:center;' +
      'background:rgba(8,10,14,.62);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);';

    const shadow = host.attachShadow({ mode: 'open' });

    const card = document.createElement('div');
    card.style.cssText =
      'all:initial;box-sizing:border-box;display:block;' +
      'width:min(380px,calc(100vw - 48px));padding:26px 24px 20px;border-radius:18px;' +
      'background:' + theme.card + ';border:1px solid ' + theme.border + ';' +
      'box-shadow:0 24px 64px rgba(0,0,0,.45);text-align:center;' +
      'font-family:' + font + ';color:' + theme.text + ';';

    const icon = document.createElement('div');
    icon.style.cssText =
      'all:initial;display:flex;align-items:center;justify-content:center;' +
      'width:46px;height:46px;margin:0 auto 14px;border-radius:50%;background:rgba(251,114,153,.14);';
    icon.appendChild(clockSvg('#fb7299'));

    const title = document.createElement('div');
    title.style.cssText =
      'all:initial;display:block;font-family:inherit;font-size:18px;font-weight:700;' +
      'line-height:1.45;color:' + theme.text + ';';
    title.textContent = '今天的 B 站时间到上限了';

    const body = document.createElement('div');
    body.style.cssText =
      'all:initial;display:block;font-family:inherit;margin-top:10px;font-size:13px;' +
      'line-height:1.75;color:' + theme.body + ';';
    body.textContent =
      '今天已累计观看 ' + fmt(todayMs) + '，达到每日 ' + limitMin + ' 分钟上限。';

    const tip = document.createElement('div');
    tip.style.cssText =
      'all:initial;display:block;font-family:inherit;margin-top:8px;font-size:11.5px;' +
      'line-height:1.7;color:' + theme.muted + ';';
    tip.textContent = '点击下面的按钮会关闭当前页面，明天 0 点自动重置。';

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '确定并关闭页面';
    button.style.cssText =
      'all:initial;display:block;box-sizing:border-box;width:100%;margin-top:18px;' +
      'padding:11px 16px;border:0;border-radius:10px;background:#fb7299;color:#ffffff;' +
      'font-family:inherit;font-size:14px;font-weight:600;line-height:1.4;cursor:pointer;' +
      'transition:background-color .15s ease;';
    button.addEventListener('mouseenter', () => {
      if (!button.disabled) button.style.background = '#f25c88';
    });
    button.addEventListener('mouseleave', () => {
      if (!button.disabled) button.style.background = '#fb7299';
    });
    button.addEventListener('click', () => {
      if (button.disabled) return;
      button.disabled = true;
      button.style.cursor = 'default';
      button.style.opacity = '0.75';
      button.textContent = '正在关闭…';
      if (typeof options.onConfirm === 'function') {
        try {
          options.onConfirm();
        } catch (e) {
          /* ignore */
        }
      }
    });

    card.appendChild(icon);
    card.appendChild(title);
    card.appendChild(body);
    card.appendChild(tip);
    card.appendChild(button);
    shadow.appendChild(card);

    // 全屏时挂到全屏元素里，保证能盖在视频上
    const mount = document.fullscreenElement || document.body || document.documentElement;
    mount.appendChild(host);

    setTimeout(() => {
      try {
        button.focus();
      } catch (e) {
        /* ignore */
      }
    }, 30);

    return true;
  }

  window.__biliLimitModal = {
    show,
    isOpen: () => !!document.getElementById(HOST_ID)
  };
})();
