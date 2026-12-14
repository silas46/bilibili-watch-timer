/*
 * 每日上限弹窗测试：打开 dev/preview-limit.html，验证弹窗渲染与按钮回调。
 * 运行：node dev/test-limit-modal.mjs <调试端口>
 */

import { setTimeout as sleep } from 'node:timers/promises';

const PORT = process.argv[2] || '9476';
const BASE = `http://127.0.0.1:${PORT}`;
const PAGE = 'file:///D:/Deepseek%20Workspace/bilibili-watch-timer/dev/preview-limit.html';

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('websocket error')));
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return p;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails.exception));
  return r.result.value;
}

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log('  PASS  ' + name);
  } catch (e) {
    console.log('  FAIL  ' + name + ' -> ' + e.message);
    failures++;
  }
}

const created = await (await fetch(`${BASE}/json/new?${PAGE}`, { method: 'PUT' })).json();
const cdp = new CDP(created.webSocketDebuggerUrl);
await cdp.send('Runtime.enable');
await sleep(800);

const HOST = "document.getElementById('__bili_timer_limit_host')";

const exists = await evaluate(cdp, `!!${HOST}`);
check('弹窗已插入页面', () => {
  if (!exists) throw new Error('没有找到弹窗节点');
});

const text = await evaluate(cdp, `${HOST}.shadowRoot.textContent`);
check('文案包含上限提示', () => {
  if (!text.includes('上限')) throw new Error('缺少“上限”');
  if (!text.includes('40')) throw new Error('缺少 40 分钟');
  if (!text.includes('关闭当前页面')) throw new Error('缺少关闭说明');
});

const btnText = await evaluate(cdp, `${HOST}.shadowRoot.querySelector('button').textContent`);
check('按钮文案正确', () => {
  if (btnText !== '确定并关闭页面') throw new Error('实际: ' + btnText);
});

const covered = await evaluate(cdp, `(() => {
  const s = getComputedStyle(${HOST});
  return s.position === 'fixed' && s.zIndex === '2147483647';
})()`);
check('遮罩覆盖全屏且层级最高', () => {
  if (!covered) throw new Error('样式不对');
});

await evaluate(cdp, `${HOST}.shadowRoot.querySelector('button').click()`);
await sleep(200);

const confirmed = await evaluate(cdp, 'window.__confirmed');
check('点击确定触发关闭回调', () => {
  if (!confirmed) throw new Error('回调没有执行');
});

const afterClick = await evaluate(cdp, `${HOST}.shadowRoot.querySelector('button').textContent`);
check('按钮切换为关闭中状态', () => {
  if (afterClick !== '正在关闭…') throw new Error('实际: ' + afterClick);
});

cdp.close();
console.log(failures ? '\n有失败用例' : '\n全部通过');
process.exit(failures ? 1 : 0);
