// ⚡ Bảng đếm request AJAX đang chạy trên CRM: gọi request (XHR / fetch) → +1, xong (thành công / lỗi / huỷ) → -1.
// Chạy ở MAIN world để bắt được XHR / fetch của trang. Bảng nhỏ ở mép trái, ngay trên nút 📦 Leads.
(() => {
  if (window.__dgAjaxCount || window.top !== window) return;
  window.__dgAjaxCount = true;

  let n = 0;
  let total = 0;
  let el = null;
  let numEl = null;
  let totEl = null;
  let last = 0;

  const css = `
#dg-ajax{position:fixed;left:0;bottom:calc(58% + 8px);z-index:2147481998;display:flex;align-items:center;gap:6px;
  padding:6px 10px 6px 8px;border-radius:0 10px 10px 0;font:800 12px/1.1 system-ui,-apple-system,sans-serif;color:#fff;
  background:linear-gradient(135deg,#475569,#334155);box-shadow:3px 4px 14px rgba(15,23,42,.25);cursor:default;
  transition:background .3s,opacity .3s;opacity:.75;user-select:none}
#dg-ajax.busy{background:linear-gradient(135deg,#f59e0b,#ea580c);opacity:1}
#dg-ajax .dg-ic{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff}
#dg-ajax.busy .dg-ic{animation:dgAjSpin .7s linear infinite}
#dg-ajax .dg-n{display:inline-block;min-width:14px;text-align:center;font-size:15px}
#dg-ajax .dg-n.up{animation:dgAjUp .35s ease-out}
#dg-ajax .dg-n.down{animation:dgAjDown .35s ease-out}
#dg-ajax .dg-t{font-weight:600;font-size:10px;opacity:.8}
@keyframes dgAjSpin{to{transform:rotate(360deg)}}
@keyframes dgAjUp{0%{transform:translateY(8px) scale(1.6);color:#fef08a}100%{transform:none}}
@keyframes dgAjDown{0%{transform:translateY(-8px) scale(1.6);color:#bbf7d0}100%{transform:none}}`;

  const mount = () => {
    if (el || !document.body) return;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    el = document.createElement('div');
    el.id = 'dg-ajax';
    el.innerHTML = '<span class="dg-ic"></span><span class="dg-n">0</span><span class="dg-t">req</span>';
    numEl = el.querySelector('.dg-n');
    totEl = el.querySelector('.dg-t');
    document.body.appendChild(el);
    paint(0);
  };

  const paint = (dir) => {
    if (!el) return;
    numEl.textContent = n;
    totEl.textContent = `req · Σ${total}`;
    el.title = `Request AJAX đang chạy: ${n}\nĐã gọi từ khi mở trang: ${total}`;
    el.classList.toggle('busy', n > 0);
    if (dir) {
      numEl.classList.remove('up', 'down');
      void numEl.offsetWidth; // chạy lại animation
      numEl.classList.add(dir > 0 ? 'up' : 'down');
    }
  };

  const bump = (d) => {
    n = Math.max(0, n + d);
    if (d > 0) total++;
    const now = Date.now();
    // dồn nhiều thay đổi trong cùng 1 khung hình
    if (now - last < 16) return requestAnimationFrame(() => paint(d));
    last = now;
    paint(d);
  };

  // XHR
  const P = XMLHttpRequest.prototype;
  const send = P.send;
  P.send = function () {
    // hook.js chặn một số request (không gửi) → không đếm
    if (this.__dgBlocked || this.__dgCounted) return send.apply(this, arguments);
    this.__dgCounted = true;
    bump(1);
    this.addEventListener('loadend', () => { this.__dgCounted = false; bump(-1); }, { once: true });
    try {
      return send.apply(this, arguments);
    } catch (e) {
      this.__dgCounted = false;
      bump(-1);
      throw e;
    }
  };

  // fetch
  const origFetch = window.fetch;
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
