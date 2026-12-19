// ⚡ Bảng đếm request AJAX trên CRM (MAIN world, mọi khung):
// - Khung trên cùng: đếm request của trang (XHR / fetch): gọi → +1, xong (thành công / lỗi / huỷ) → -1.
//   Kèm 🧩 request của extension (đang chạy / tối đa 3, ⏳ đang chờ) do req-limit.js và các khung ẩn báo về.
// - Khung ẩn dg-collector (extension mở để đọc báo giá): giới hạn tối đa 3 request cùng lúc, cái sau xếp hàng.
// Bảng nhỏ ở mép trái, ngay trên nút 📦 Leads.
// Đại Dương (quanly.baobidaiduong.com): KHÔNG vẽ bảng đếm này (theo yêu cầu) – việc giới hạn 3 request của extension vẫn chạy như cũ.
(() => {
  if (window.__dgAjaxCount) return;
  window.__dgAjaxCount = true;
  const TOP = window.top === window;
  const COLLECTOR = window.name === 'dg-collector';
  if (!TOP && !COLLECTOR) return;

  const XP = XMLHttpRequest.prototype;
  const xSend = XP.send;
  const xOpen = XP.open;
  const origFetch = window.fetch;

  // ---------- khung ẩn của extension: xin chỗ ở bộ điều phối khung trên cùng (tối đa 3 request của extension) ----------
  if (COLLECTOR) {
    let D;
    try {
      D = window.top.document;
    } catch {
      return;
    }
    const src = 'col' + Math.random().toString(36).slice(2, 8);
    let k = 0;
    const wait = new Map(); // rid → hàm chạy khi được cấp chỗ
    const live = new Set();
    const fire = (type, rid) => D.dispatchEvent(new CustomEvent(type, { detail: rid, cancelable: true }));
    const onGrant = (e) => {
      const go = wait.get(e.detail);
      if (!go) return;
      e.preventDefault();
      wait.delete(e.detail);
      live.add(e.detail);
      go(e.detail);
    };
    D.addEventListener('dg:extGrant', onGrant);
    window.addEventListener('pagehide', () => {
      for (const rid of [...wait.keys(), ...live]) fire('dg:extRel', rid);
      wait.clear();
      live.clear();
      D.removeEventListener('dg:extGrant', onGrant);
    });
    // chạy fn(free) khi có chỗ; free() nhả chỗ cho request kế tiếp
    const slot = (fn) => {
      if (!D.documentElement?.dataset.dgBroker) return fn(() => {});
      const rid = `${src}:${++k}`;
      wait.set(rid, () => {
        let done = false;
        fn(() => {
          if (done) return;
          done = true;
          if (live.delete(rid)) fire('dg:extRel', rid);
        });
      });
      fire('dg:extAcq', rid);
    };

    XP.open = function (method, url, async) {
      this.__dgSync = async === false;
      return xOpen.apply(this, arguments);
    };
    XP.send = function () {
      // hook.js chặn (không gửi) hoặc request đồng bộ → gửi thẳng, không xếp hàng
      if (this.__dgBlocked || this.__dgSync) return xSend.apply(this, arguments);
      const args = arguments;
      slot((free) => {
        this.addEventListener('loadend', free, { once: true });
        try {
          xSend.apply(this, args);
        } catch {
          free(); // vd. trang đã huỷ (abort) trong lúc chờ
        }
      });
    };
    if (origFetch) {
      window.fetch = function (...args) {
        return new Promise((res, rej) =>
          slot((free) => {
            let p;
            try {
              p = origFetch.apply(window, args);
            } catch (e) {
              free();
              return rej(e);
            }
            Promise.resolve(p).finally(free).then(res, rej);
          })
        );
      };
    }
    return;
  }

  // ---------- khung trên cùng: bộ điều phối request của extension (tối đa 3 cùng lúc, còn lại xếp hàng) ----------
  const MAX = 3;
  const HOLD_MS = 60000; // giữ chỗ quá 60s thì nhả cho cái kế tiếp (request vẫn chạy tiếp)
  const running = new Map(); // rid → timer
  const queue = [];
  const pump = () => {
    while (running.size < MAX && queue.length) {
      const rid = queue.shift();
      const ok = !document.dispatchEvent(new CustomEvent('dg:extGrant', { detail: rid, cancelable: true }));
      // ok: bên xin đã nhận chỗ (preventDefault) – trừ khi nó nhả ngay trong lúc nhận
      if (ok && !released.delete(rid)) running.set(rid, setTimeout(() => rel(rid), HOLD_MS));
    }
    paintExt();
  };
  const released = new Set(); // nhả trong lúc đang cấp chỗ (request đồng bộ / lỗi ngay)
  const rel = (rid) => {
    if (running.has(rid)) {
      clearTimeout(running.get(rid));
      running.delete(rid);
    } else {
      const i = queue.indexOf(rid);
      if (i >= 0) queue.splice(i, 1);
      else released.add(rid);
    }
    pump();
  };
  document.addEventListener('dg:extAcq', (e) => {
    queue.push(String(e.detail));
    pump();
  });
  document.addEventListener('dg:extRel', (e) => rel(String(e.detail)));
  document.documentElement.dataset.dgBroker = '1';

  // ---------- khung trên cùng: bảng đếm ----------
  let n = 0;
  let total = 0;
  let el = null;
  let extRun = -1;

  const css = `
#dg-ajax{position:fixed;left:0;bottom:calc(58% + 8px);z-index:2147481998;display:flex;align-items:center;gap:6px;
  padding:6px 10px 6px 8px;border-radius:0 10px 10px 0;font:800 12px/1.1 system-ui,-apple-system,sans-serif;color:#fff;
  background:linear-gradient(135deg,#475569,#334155);box-shadow:3px 4px 14px rgba(15,23,42,.25);cursor:default;
  transition:background .3s,opacity .3s;opacity:.75;user-select:none}
#dg-ajax.busy{background:linear-gradient(135deg,#f59e0b,#ea580c);opacity:1}
#dg-ajax.ext{opacity:1}
#dg-ajax .dg-ic{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff}
#dg-ajax.busy .dg-ic{animation:dgAjSpin .7s linear infinite}
#dg-ajax .dg-n,#dg-ajax .dg-xn{display:inline-block;min-width:14px;text-align:center;font-size:15px}
#dg-ajax .up{animation:dgAjUp .35s ease-out}
#dg-ajax .down{animation:dgAjDown .35s ease-out}
#dg-ajax .dg-t{font-weight:600;font-size:10px;opacity:.8}
#dg-ajax .dg-x{display:none;align-items:center;gap:3px;margin-left:2px;padding:2px 7px;border-radius:8px;background:rgba(124,58,237,.9)}
#dg-ajax.ext .dg-x{display:inline-flex}
#dg-ajax .dg-x small{font-weight:600;font-size:10px;opacity:.9}
@keyframes dgAjSpin{to{transform:rotate(360deg)}}
@keyframes dgAjUp{0%{transform:translateY(8px) scale(1.6);color:#fef08a}100%{transform:none}}
@keyframes dgAjDown{0%{transform:translateY(-8px) scale(1.6);color:#bbf7d0}100%{transform:none}}`;

  const flash = (node, dir) => {
    node.classList.remove('up', 'down');
    void node.offsetWidth; // chạy lại animation
    node.classList.add(dir > 0 ? 'up' : 'down');
  };

  const NO_BADGE = location.hostname === 'quanly.baobidaiduong.com';
  const mount = () => {
    if (NO_BADGE || el || !document.body) return;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    el = document.createElement('div');
    el.id = 'dg-ajax';
    el.innerHTML =
      '<span class="dg-ic"></span><span class="dg-n">0</span><span class="dg-t">req</span>' +
      `<span class="dg-x">🧩 <span class="dg-xn">0</span><small>/${MAX}</small> <small class="dg-xw"></small></span>`;
    document.body.appendChild(el);
    paint(0);
    paintExt();
  };

  const paint = (dir) => {
    if (!el) return;
    const num = el.querySelector('.dg-n');
    num.textContent = n;
    el.querySelector('.dg-t').textContent = `req · Σ${total}`;
    el.classList.toggle('busy', n > 0);
    if (dir) flash(num, dir);
    title();
  };

  let extWait = 0;
  const paintExt = () => {
    const r = running.size;
    const w = queue.length;
    extWait = w;
    if (!el) return;
    const xn = el.querySelector('.dg-xn');
    if (r !== extRun && extRun >= 0) flash(xn, r - extRun);
    extRun = r;
    xn.textContent = r;
    el.querySelector('.dg-xw').textContent = w ? `⏳${w}` : '';
    el.classList.toggle('ext', r + w > 0);
    title();
  };

  const title = () => {
    if (el) el.title = `Request AJAX của trang đang chạy: ${n}\nĐã gọi từ khi mở trang: ${total}\n🧩 Request của extension đang chạy: ${Math.max(0, extRun)} / tối đa ${MAX} · đang chờ: ${extWait}`;
  };

  const bump = (d) => {
    n = Math.max(0, n + d);
    if (d > 0) total++;
    paint(d);
  };

  XP.send = function () {
    // hook.js chặn một số request (không gửi) → không đếm
    if (this.__dgBlocked || this.__dgCounted) return xSend.apply(this, arguments);
    this.__dgCounted = true;
    bump(1);
    this.addEventListener('loadend', () => { this.__dgCounted = false; bump(-1); }, { once: true });
    try {
      return xSend.apply(this, arguments);
    } catch (e) {
      this.__dgCounted = false;
      bump(-1);
      throw e;
    }
  };

  if (origFetch) {
    window.fetch = function () {
      bump(1);
      let p;
      try {
        p = origFetch.apply(this, arguments);
      } catch (e) {
        bump(-1);
        throw e;
      }
      return Promise.resolve(p).finally(() => bump(-1));
    };
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
