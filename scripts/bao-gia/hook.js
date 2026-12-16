// Chạy trong world MAIN, trước khi app ERP khởi động.
// Chỉ "nghe" các phản hồi API mà chính trang ERP tải về (không tự gọi API),
// rút gọn rồi chuyển sang panel.js qua sự kiện DOM "dg:data".
(() => {
  if (window.__dgHooked) return;
  window.__dgHooked = true;
  const COLLECTOR_FRAME = window.name === 'dg-collector';

  // ---------- Đại Dương: KHÔNG gửi request nào tới máy chủ Tuấn Tú ----------
  // CRM Đại Dương có vài tài khoản nhân viên lưu ảnh đại diện trỏ về sale.tuantu.com.vn:8080/staff/… → mỗi lần mở Dashboard
  // trình duyệt tải ảnh từ máy chủ Tuấn Tú. Chặn ngay lúc trang gán src (trước khi trình duyệt gửi request), thay bằng hình người xám.
  if (/(^|\.)baobidaiduong\.com$/i.test(location.hostname)) {
    const TT_URL = /^(?:https?:)?\/\/(?:[\w-]+\.)*tuantu\.com\.vn(?::\d+)?(?:[/?#]|$)/i;
    const TT_ANY = /(?:https?:)?\/\/(?:[\w-]+\.)*tuantu\.com\.vn(?::\d+)?\//i;
    const NO_IMG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#e2e8f0"/><circle cx="20" cy="15" r="7" fill="#94a3b8"/><path d="M6 40c1-10 7-14 14-14s13 4 14 14z" fill="#94a3b8"/></svg>')}`;
    const safeSrc = (v) => (TT_URL.test(String(v ?? '').trim()) ? NO_IMG : v);
    const safeSet = (v) => (TT_ANY.test(String(v ?? '')) ? '' : v);
    try {
      for (const [prop, fix] of [['src', safeSrc], ['srcset', safeSet]]) {
        const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, prop);
        if (d?.set) Object.defineProperty(HTMLImageElement.prototype, prop, { ...d, set(v) { d.set.call(this, fix(v)); } });
      }
      const setAttr = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, value) {
        if (this instanceof HTMLImageElement) {
          const n = String(name).toLowerCase();
          if (n === 'src') value = safeSrc(value);
          else if (n === 'srcset') value = safeSet(value);
        }
        return setAttr.call(this, name, value);
      };
      // ảnh chèn bằng innerHTML (không qua 2 đường trên) → đổi ngay khi vừa vào trang
      const sweep = (root) => {
        if (root.nodeType !== 1) return;
        const list = root.matches?.('img[src*="tuantu.com.vn"], img[srcset*="tuantu.com.vn"]') ? [root] : [];
        for (const im of [...list, ...(root.querySelectorAll?.('img[src*="tuantu.com.vn"], img[srcset*="tuantu.com.vn"]') || [])]) {
          if (im.hasAttribute('srcset')) im.setAttribute('srcset', im.getAttribute('srcset'));
          if (im.hasAttribute('src')) im.setAttribute('src', im.getAttribute('src'));
        }
      };
      new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) sweep(nd); }).observe(document, { childList: true, subtree: true });
    } catch (e) {
      console.warn('[DG] chặn ảnh Tuấn Tú:', e?.message);
    }
  }

  // Khung đọc ngầm dùng chung localStorage với tab đang xem: CRM lưu số trang / bộ lọc vào quote.query… nên đọc ngầm tới trang cuối
  // thì F5 tab thật nhảy về trang cuối. → trong khung, các khoá query chỉ giữ trong bộ nhớ của khung, luôn bắt đầu từ trang 1.
  if (COLLECTOR_FRAME) {
    const isQuery = (s, k) => s === window.localStorage && /query/i.test(String(k));
    const mem = new Map();
    const { getItem, setItem, removeItem } = Storage.prototype;
    Storage.prototype.getItem = function (k) {
      if (!isQuery(this, k)) return getItem.call(this, k);
      if (mem.has(k)) return mem.get(k);
      const v = getItem.call(this, k);
      try {
        const o = JSON.parse(v);
        if (o?.page > 1) return JSON.stringify({ ...o, page: 1 });
      } catch {}
      return v;
    };
    Storage.prototype.setItem = function (k, v) {
      if (!isQuery(this, k)) return setItem.call(this, k, v);
      mem.set(k, String(v));
    };
    Storage.prototype.removeItem = function (k) {
      if (!isQuery(this, k)) return removeItem.call(this, k);
      mem.set(k, null);
    };
  }

  // CRM vừa cập nhật bản mới mà trình duyệt còn giữ trang HTML cũ trong cache → file main.*.js cũ
  // bị 404 → trang trắng. Khi gặp, làm mới cache rồi tải lại trang (tối đa 1 lần / phút).
  window.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (!t || t.tagName !== 'SCRIPT' || !/\/static\/js\/main\.[^/]+\.js/.test(t.src)) return;
      try {
        const last = Number(sessionStorage.getItem('dgStaleReload') || 0);
        if (Date.now() - last < 60000) return;
        sessionStorage.setItem('dgStaleReload', String(Date.now()));
      } catch {
        return;
      }
      fetch(location.href, { cache: 'reload' }).finally(() => location.reload());
    },
    true,
  );

  // ---- Chiết giá (Ctrl+Shift+G): CRM vẽ bảng vào iframe#printWindow rồi gọi in ----
  // Đọc "Đang bán (X%)" + giá + số lượng + quy cách và gửi cho panel.js lưu lại.
  // Trong khung thu thập ngầm: chặn lệnh in để không bật hộp thoại.
  if (COLLECTOR_FRAME) window.print = () => {};
  // Khung ẩn không được giật focus của trang chính (đang gõ bình luận thì phím chạy vào khung ẩn → mất chữ)
  if (COLLECTOR_FRAME) {
    HTMLElement.prototype.focus = function () {};
    window.focus = () => {};
    document.addEventListener('focusin', (e) => e.target?.blur?.(), true);
  }
  // In báo giá để chụp hình (panel.js phát "dg:printCapture"): chặn hộp thoại in trong 25 giây.
  // CRM vẽ báo giá vào iframe#printWindow rồi gọi iframe.contentWindow.print() → bọc getter contentWindow
  // để vá print() của khung trước khi CRM kịp gọi; window.print của trang cũng được chặn.
  let captureUntil = 0;
  const muted = () => Date.now() < captureUntil;
  const mute = (w) => {
    try {
      if (w && !w.__dgMuted) {
        const orig = w.print;
        w.print = function () {
          if (muted()) return;
          return orig.apply(this, arguments);
        };
        w.__dgMuted = true;
      }
    } catch {}
  };
  if (!COLLECTOR_FRAME) {
    mute(window);
    const cw = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    if (cw?.get) {
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true,
        enumerable: cw.enumerable,
        get() {
          const w = cw.get.call(this);
          if (muted()) mute(w);
          return w;
        },
      });
    }
    document.addEventListener('dg:printCapture', () => {
      captureUntil = Date.now() + 25000;
      const f = document.getElementById('printWindow');
      if (f) mute(f.contentWindow);
    });
  }
  let lastChiet = '';
  function readChiet(f) {
    try {
      if (COLLECTOR_FRAME && f.contentWindow) f.contentWindow.print = () => {};
      const t = f.contentDocument?.body?.innerText || '';
      // "Đang bán (57%)" hoặc – khi trùng 1 mốc – "30% (Đang bán)"
      const pct = t.match(/Đang bán\s*\((-?\d+(?:[.,]\d+)?)%\)/) || t.match(/(-?\d+(?:[.,]\d+)?)%\s*\(\s*Đang bán\s*\)/);
      const noPrice = !pct && /Đang bán\s*\(-?Infinity%\)/i.test(t); // báo giá chưa cho giá (giá 1 thùng 0đ)
      const code = t.match(/CHIẾT GIÁ\s*#?(BG\d+)/i);
      if ((!pct && !noPrice) || !code || t === lastChiet) return;
      lastChiet = t;
      // Giá ở cột "Đang bán": lấy hàng "Giá 1 thùng" theo đúng vị trí cột
      let price = null;
      const tables = [...f.contentDocument.querySelectorAll('table')];
      for (const tb of tables) {
        const rows = [...tb.rows];
        const head = rows.find((r) => /Đang bán/.test(r.innerText));
        const row = rows.find((r) => /Giá 1/.test(r.innerText));
        if (head && row) {
          const idx = [...head.cells].findIndex((c) => /Đang bán/.test(c.innerText));
          price = row.cells[idx]?.innerText.trim() || null;
          break;
        }
      }
      // Bảng "Nguyên liệu": dòng Tổng → cột "1 thùng" (NVL 1 thùng) và "Thành tiền" (tổng NVL)
      const vn = (x) => {
        const m = String(x || '').replace(/[^\d,.-]/g, '');
        return m ? Number(m.replace(/\./g, '').replace(',', '.')) || 0 : 0;
      };
      let nvlUnit = null;
      let nvlTotal = null;
      for (const tb of tables) {
        const prev = tb.previousElementSibling?.innerText || tb.parentElement?.previousElementSibling?.innerText || '';
        const rows = [...tb.rows];
        const head = rows.find((r) => /Thành tiền/.test(r.innerText) && /Hạng mục/.test(r.innerText));
        const sum = rows.find((r) => /^\s*Tổng/.test(r.cells[0]?.innerText || ''));
        if (!head || !sum) continue;
        if (!/Nguyên liệu/i.test(prev) && !rows.some((r) => /Giấy mặt|Giấy sóng/i.test(r.innerText))) continue;
        // Dòng Tổng gộp ô đầu → lấy từ cuối: [..., 1 thùng, Thành tiền, Tỷ trọng]
        const cells = [...sum.cells].map((c) => c.innerText.trim());
        const money = cells.filter((x) => /đ\s*$/.test(x));
        if (money.length >= 2) {
          nvlUnit = vn(money[money.length - 2]);
          nvlTotal = vn(money[money.length - 1]);
        }
        break;
      }
      // Bảng "Giá bán": ô cuối hàng tiêu đề (vd. "5.018đ") = giá vốn 1 đơn vị → giá bán = giá vốn ÷ (1 − % muốn bán)
      let costUnit = null;
      for (const tb of tables) {
        const prev = (tb.previousElementSibling?.innerText || tb.parentElement?.previousElementSibling?.innerText || '').trim();
        const head = tb.rows[0];
        if (!head) continue;
        const ht = head.innerText;
        if (!/Giá bán/i.test(prev) && !(/Hạng mục/.test(ht) && /Đơn giá/.test(ht) && [...tb.rows].some((r) => /Giá trước VAT/i.test(r.innerText)))) continue;
        const lastCell = head.cells[head.cells.length - 1]?.innerText.trim() || '';
        if (/\d/.test(lastCell)) costUnit = vn(lastCell);
        break;
      }
      const val = (re) => (t.match(re)?.[1] || '').trim();
      emit('margin', {
        costUnit,
        code: code[1].toUpperCase(),
        pct: pct ? Number(pct[1].replace(',', '.')) : null,
        noPrice,
        nvlUnit,
        nvlTotal,
        price,
        spec: val(/Quy cách:\s*([^\n]+)/),
        qty: val(/Số lượng đặt:\s*([^\n]+)/),
        reprint: val(/Tái bản:\s*([^\n]+)/),
        at: Math.floor(Date.now() / 1000),
      });
    } catch {}
  }
  new MutationObserver(() => {
    const f = document.getElementById('printWindow');
    if (f && !f.__dgWatch) {
      f.__dgWatch = true;
      f.addEventListener('load', () => setTimeout(() => readChiet(f), 300));
      const tick = setInterval(() => (f.isConnected ? readChiet(f) : clearInterval(tick)), 700);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  // panel.js (world tách biệt) nhờ chuyển trang trong app CRM: phải chạy ở world MAIN thì router mới nhận
  document.addEventListener('dg:navigate', (e) => {
    const path = String(e.detail || '');
    if (!path.startsWith('/')) return;
    history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  });

  // panel.js nhờ nhập chữ vào ô input của CRM (React/antd): sự kiện phát từ world tách biệt không làm CRM lọc,
  // phải đặt value + phát input ở world MAIN. Ô cần nhập được đánh dấu data-dg-setv="<mã>".
  document.addEventListener('dg:setInput', (e) => {
    let d = e.detail;
    try {
      if (typeof d === 'string') d = JSON.parse(d); // detail gửi dạng chuỗi JSON (qua được ranh giới world)
    } catch {
      d = null;
    }
    const { tok, value, blur } = d || {};
    const inp = tok && document.querySelector(`[data-dg-setv="${String(tok).replace(/[^\w-]/g, '')}"]`);
    if (!inp) return;
    inp.removeAttribute('data-dg-setv');
    const proto = inp instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
    inp.focus();
    // KHÔNG xóa ô trước: mỗi lần đổi chữ CRM gọi API tìm ngay, lượt tìm rỗng (tất cả giấy) về sau sẽ ghi đè kết quả.
    // Cùng giá trị cũ thì báo React là đã đổi (tracker) để vẫn chạy onChange → gọi lại đúng 1 lượt tìm.
    inp._valueTracker?.setValue?.('');
    set.call(inp, String(value ?? ''));
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    // ô sửa tại chỗ của bảng (Giá thực bán…) lưu khi rời ô / Enter. Cửa sổ Chrome không ở trước (đang làm app khác)
    // thì focus()/blur() không phát sự kiện → React không lưu: phát thẳng focusout/blur cho React, kèm Enter dự phòng.
    if (blur) {
      setTimeout(() => {
        if (!inp.isConnected) return;
        inp.blur();
        if (!inp.isConnected) return;
        inp.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        inp.dispatchEvent(new FocusEvent('blur'));
        setTimeout(() => {
          if (!inp.isConnected) return;
          for (const t of ['keydown', 'keypress', 'keyup']) inp.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, charCode: t === 'keypress' ? 13 : 0, bubbles: true, cancelable: true }));
        }, 300);
      }, 200);
    }
  });

  // Trang đăng nhập: Chrome giấu mật khẩu tự điền tới khi người dùng chạm trang → lấy tài khoản đã lưu qua
  // API đăng nhập của Chrome (Credential Management) rồi điền vào chính form này. Không lưu / gửi đi nơi khác.
  document.addEventListener('dg:credFill', async () => {
    if (!/^\/login\b/.test(location.pathname) || !navigator.credentials?.get || typeof PasswordCredential === 'undefined') return;
    let cred = null;
    try {
      cred = await navigator.credentials.get({ password: true, mediation: 'silent' }); // tự động, không hỏi
      if (!cred) cred = await navigator.credentials.get({ password: true, mediation: 'optional' }); // hộp chọn tài khoản – bấm 1 lần
    } catch {}
    if (!cred?.password) return;
    const user = document.querySelector('input:not([type=password]):not([type=hidden]):not([type=checkbox])');
    const pass = document.querySelector('input[type=password]');
    if (!user || !pass) return;
    // Ô do React quản lý → gán qua setter gốc + phát sự kiện để app nhận giá trị
    const setVal = (el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setVal(user, cred.id);
    setVal(pass, cred.password);
  });

  const API = /:8080\/v1\/admin\//;
  const emit = (kind, data) =>
    document.dispatchEvent(new CustomEvent('dg:data', { detail: JSON.stringify({ kind, data }) }));

  const person = (s) => (s ? { id: s.id, name: s.name, avatar: s.avatar || undefined } : undefined);
  // Cột "Sale" trên ERP là NVKD được gán cho khách hàng (không phải người tạo báo giá).
  // Tìm trường người phụ trách: ưu tiên trường tên có sale/seller/assign/charge… ở báo giá, rồi ở khách hàng; cuối cùng mới tới staff (người tạo).
  const isPerson = (v) => v && typeof v === 'object' && !Array.isArray(v) && typeof v.name === 'string' && (v.id != null || v.avatar || v.email || v.phone);
  const SALE_KEY = /sale|seller|assign|charge|incharge|manager|owner|care|follow/i;
  const peopleOf = (o) => {
    const out = {};
    for (const [k, v] of Object.entries(o || {})) if (isPerson(v)) out[k] = v.name;
    for (const [k, v] of Object.entries(o?.customer || {})) if (isPerson(v)) out[`customer.${k}`] = v.name;
    return out;
  };
  const saleOf = (o) => {
    for (const [k, v] of Object.entries(o || {})) if (k !== 'staff' && SALE_KEY.test(k) && isPerson(v)) return { v, k };
    const c = o?.customer || {};
    for (const [k, v] of Object.entries(c)) if (SALE_KEY.test(k) && isPerson(v)) return { v, k: `customer.${k}` };
    for (const k of ['staff', 'user']) if (isPerson(c[k])) return { v: c[k], k: `customer.${k}` };
    return null;
  };
  // Thành tiền 1 dòng sản phẩm: ưu tiên tổng của dòng, không có thì giá × số lượng
  const lineTotal = (p) => {
    const n = (v) => (v == null || v === '' ? NaN : Number(v));
    const t = [p.totalPrice, p.totalAmount, p.amount, p.total].map(n).find((v) => Number.isFinite(v) && v > 0);
    if (t) return t;
    const price = [p.price, p.unitPrice, p.salePrice].map(n).find((v) => Number.isFinite(v) && v > 0);
    const qty = [p.quantity, p.qty, p.amountProduct].map(n).find((v) => Number.isFinite(v) && v > 0);
    return price && qty ? price * qty : 0;
  };
  const kindOfProduct = (p) => (/OFFSET/i.test(p.productType || '') ? 'offset' : /CARTON|FLEXO/i.test(p.productType || '') ? 'flexo' : 'other');
  // Loại sản phẩm (nhãn lọc trên danh sách – chỉ Đại Dương): carton / offset / tapeprint (băng keo in) / tape (băng keo) / pe (màng PE) / bubble (xốp hơi)
  // CRM Đại Dương chỉ có productType CARTON / BANG_KEO / BANG_KEO_IN / OTHER (PE, xốp hơi, thùng nhập tay… đều là OTHER) → xét thêm tên sản phẩm
  const DD_SITE = /(^|\.)baobidaiduong\.com$/i.test(location.hostname);
  const ascii = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const prodKindOf = (p) => {
    const t = String(p?.productType || '').toUpperCase();
    const n = ascii(p?.name).trim();
    if (/^(ban in|khuon|phi |truc in|dung cu|gia cong|giay tam|giay kraft|tam lot|dat )/.test(n)) return null; // phụ phí / vật tư đi kèm
    if (/OFFSET/.test(t) || /\boffset\b/.test(n)) return 'offset';
    if (t === 'BANG_KEO_IN' || /bang keo in\b/.test(n)) return 'tapeprint';
    if (t === 'BANG_KEO' || /bang keo/.test(n)) return 'tape';
    if (/\bPE\b/.test(t) || /mang pe\b|\bmang co\b|mang quan|\bpe\b/.test(n)) return 'pe';
    if (/XOP|BUBBLE/.test(t) || /xop hoi|bubble/.test(n)) return 'bubble';
    if (/CARTON|FLEXO/.test(t) || /\bthung\b|\bhop\b|carton/.test(n)) return 'carton';
    return null;
  };
  const prodKindsOf = (products) => (DD_SITE && Array.isArray(products) ? [...new Set(products.map(prodKindOf).filter(Boolean))] : undefined);
  // Tỉ trọng thành tiền theo loại. Mẫu số gồm cả dòng "Khác" (chi phí bản in…) để phần Flexo / Offset không bị cộng lẫn.
  function kindShareOf(products) {
    if (!Array.isArray(products) || !products.length) return undefined;
    const sum = { flexo: 0, offset: 0, other: 0 };
    for (const p of products) sum[kindOfProduct(p)] += lineTotal(p);
    const all = sum.flexo + sum.offset + sum.other;
    if (!all || (!(sum.flexo && sum.offset) && !sum.other)) return undefined; // chỉ 1 loại, không có dòng khác → khỏi chia
    return { flexo: sum.flexo / all, offset: sum.offset / all, other: sum.other / all };
  }
  // % VAT phần Flexo / Offset (tiền thuế ÷ thành tiền các dòng loại đó) – để quy giá trị báo giá về trước VAT
  function kindVatOf(products) {
    if (!Array.isArray(products) || !products.length) return undefined;
    const out = {};
    for (const kind of ['flexo', 'offset']) {
      const rows = products.filter((p) => !p.isDeleted && kindOfProduct(p) === kind);
      if (!rows.length) continue;
      const base = rows.reduce((a, p) => a + (Number(p.totalPrice) || 0), 0);
      const vat = rows.reduce((a, p) => a + (Number(p.moneyVat) || 0), 0);
      out[kind] = base > 0 ? Math.round((vat / base) * 1000) / 10 : Number(rows[0].vatPercent) || 0;
    }
    return Object.keys(out).length ? out : undefined;
  }
  // NCC giấy của từng loại: mã trước "_" trong kết cấu giấy (PNTP_T140/X120… → PNTP, VS_*/X90… → VS), tìm trong mọi chuỗi của dòng
  function kindSupOf(products) {
    if (!Array.isArray(products) || !products.length) return undefined;
    const out = { flexo: [], offset: [] };
    const strings = (o, depth = 0) =>
      !o || typeof o !== 'object' || depth > 2 ? [] : Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : strings(v, depth + 1)));
    for (const p of products) {
      const k = kindOfProduct(p);
      if (k === 'other') continue;
      for (const t of strings(p)) {
        const m = t.match(/(?:^|[\s|])([A-Z][A-Z0-9]{1,7})_[A-Z*]{1,2}\d*\//);
        if (m && !out[k].includes(m[1])) out[k].push(m[1]);
      }
    }
    return out.flexo.length || out.offset.length ? out : undefined;
  }
  // Số lớp lớn nhất của các sản phẩm: chữ "5 lớp" / "5L" trong dòng sản phẩm, hoặc kết cấu giấy N lớp (T140/X120/M110/X120/T140 → 5)
  function plyOf(products) {
    if (!Array.isArray(products) || !products.length) return undefined;
    const strings = (o, depth = 0) =>
      !o || typeof o !== 'object' || depth > 2 ? [] : Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : typeof v === 'number' ? [] : strings(v, depth + 1)));
    let best = 0;
    for (const p of products) {
      if (p?.isDeleted) continue;
      for (const k of ['numberOfLayer', 'layer', 'layers', 'ply', 'soLop']) if (Number(p?.[k]) >= 2 && Number(p[k]) <= 9) best = Math.max(best, Number(p[k]));
      for (const t of strings(p)) {
        for (const m of t.matchAll(/\b([2-7])\s*(?:lớp|lop|ply)\b/gi)) best = Math.max(best, Number(m[1]));
        for (const m of t.matchAll(/(?:[A-Z][A-Z0-9]{1,7}_)?(?:\*|[A-Z*]{1,2}\d{2,3})(?:\/(?:\*|[A-Z*]{1,2}\d{2,3})){1,6}/g)) best = Math.max(best, m[0].split('/').length);
      }
    }
    return best || undefined;
  }
  // Đại Dương: [Rộng, Cao, số lớp, Dài] (mm) của từng mã hàng thùng carton – bỏ hàng Offset, dòng đã xoá, dòng không có kích thước (băng keo, phụ phí…)
  // → nhãn / bộ lọc "Đại Dương sản xuất" trên danh sách báo giá (Rộng + Cao từ 200 đến 600mm và Dài + Rộng ≤ 810mm, ngưỡng nằm ở panel.js)
  const whOf = (products) =>
    DD_SITE && Array.isArray(products)
      ? products
          .filter((p) => !p?.isDeleted && kindOfProduct(p) === 'flexo' && Number(p.width) > 0 && Number(p.height) > 0)
          .slice(0, 40)
          .map((p) => [Math.round(Number(p.width)), Math.round(Number(p.height)), Number(p.layer) >= 2 && Number(p.layer) <= 9 ? Number(p.layer) : 0, Math.round(Number(p.length)) || 0])
      : undefined;
  const slimQuote = (o) => ({
    id: o.id,
    code: o.code,
    name: o.name,
    isRead: o.isRead,
    quoteStatus: o.quoteStatus,
    status: o.status,
    amount: o.totalPrice ?? o.amount,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    // Đã lên đơn hàng Misa (tình trạng báo giá có thể vẫn để Bản thảo)
    hasOrder: !!(o.misaOrderCode || o.misaOrder || o.misaOrders?.length),
    // Đơn tái bản: sản phẩm đã có mã SP (republishType = REPUBLISH)
    isReprint: Array.isArray(o.opportunityProducts) ? o.opportunityProducts.some((p) => p.republishType === 'REPUBLISH') : undefined,
    offset: Array.isArray(o.opportunityProducts) ? o.opportunityProducts.some((p) => /OFFSET/i.test(p.productType || '')) : undefined,
    // Loại hàng: offset (CARTON_OFFSET…) / flexo (thùng carton thường, flexo)
    kinds: Array.isArray(o.opportunityProducts)
      ? [...new Set(o.opportunityProducts.map((p) => (/OFFSET/i.test(p.productType || '') ? 'offset' : /CARTON|FLEXO/i.test(p.productType || '') ? 'flexo' : null)).filter(Boolean))]
      : undefined,
    // Tỉ trọng thành tiền theo loại hàng (báo giá vừa Flexo vừa Offset): % Flexo / Offset tính trên phần tiền của loại đó
    kindShare: kindShareOf(o.opportunityProducts),
    kindVat: kindVatOf(o.opportunityProducts),
    pkinds: prodKindsOf(o.opportunityProducts),
    ply: plyOf(o.opportunityProducts),
    wh: whOf(o.opportunityProducts),
    kindSup: kindSupOf(o.opportunityProducts),
    // NVKD = người phụ trách khách (cột Sale của ERP); creator = người tạo báo giá
    staff: person(saleOf(o)?.v || o.staff),
    creator: person(o.staff),
    staffKey: saleOf(o)?.k || 'staff',
    people: peopleOf(o),
    customer: o.customer ? { id: o.customer.id, code: o.customer.code || undefined, name: o.customer.name } : undefined,
  });
  const slimComment = (f) => ({
    id: f.id,
    createdAt: f.createdAt,
    text: f.description || '',
    file: f.url ? f.name || 'file' : '',
    staff: person(f.staff),
    children: (f.children || []).map(slimComment),
  });

  // Danh sách thông báo (chuông): dò mảng thông báo trong dữ liệu (không phụ thuộc tên trường),
  // rút gọn mỗi thông báo: nội dung, thời gian, đã đọc/chưa đọc, link / mã báo giá.
  const strip = (t) => String(t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const pick = (o, keys) => {
    for (const k of keys) if (o?.[k] != null && o[k] !== '') return o[k];
    return undefined;
  };
  function slimNotif(o) {
    const strs = Object.entries(o).filter(([, v]) => typeof v === 'string');
    const text = strip(pick(o, ['content', 'description', 'body', 'message', 'text', 'msg']) ?? strs.map(([, v]) => v).sort((a, b) => b.length - a.length)[0]);
    if (!text) return null;
    // Cờ đã đọc: isRead / read / seen / isSeen / readAt / status 'READ'...
    let read;
    for (const [k, v] of Object.entries(o)) {
      if (/^(is_?)?(read|seen|viewed)$/i.test(k)) read = !!v;
      else if (/^(read|seen)_?at$/i.test(k)) read = v != null && v !== '';
      else if (/^(is_?)?unread$/i.test(k)) read = !v;
    }
    if (read === undefined && typeof o.status === 'string' && /read|seen|unread|new/i.test(o.status)) read = /^(read|seen)$/i.test(o.status);
    const data = o.data && typeof o.data === 'object' ? o.data : {};
    return {
      id: o.id ?? o._id,
      title: strip(pick(o, ['title', 'name', 'subject', 'type'])),
      text,
      read,
      at: pick(o, ['createdAt', 'created_at', 'createdDate', 'created', 'sentAt', 'time', 'date', 'updatedAt']),
      link: pick(o, ['link', 'url', 'path', 'href']) ?? pick(data, ['link', 'url', 'path']),
      oppId: pick(o, ['opportunityId', 'objectId', 'refId']) ?? o.opportunity?.id ?? pick(data, ['opportunityId', 'id']),
    };
  }
  const notifIds = new Set();
  function emitNotifs(d) {
    let best = null;
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 4) return;
      if (Array.isArray(o)) {
        const objs = o.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && (x.id ?? x._id) != null);
        if (objs.length && (!best || objs.length > best.length)) best = objs;
        return;
      }
      Object.values(o).forEach((v) => walk(v, depth + 1));
    };
    walk(d, 0);
    const list = (best || []).map(slimNotif).filter((n) => n && n.id != null);
    list.forEach((n) => notifIds.add(String(n.id)));
    if (list.length) emit('notifs', list);
  }

  // Rút gọn 1 đơn hàng Misa (dùng chung cho trang khách hàng và trang danh sách đơn hàng)
  const mapOrder = (o) => {
        const lines = (o.misaOrderDetails || []).map((x) => {
          const op = x.opportunityProduct || {};
          const price = x.price || op.price || 0;
          return {
            product: x.productionCode || x.productId || '',
            name: x.description || op.name || '',
            qty: x.quantity || 0,
            delivered: x.deliveredQuantity || 0,
            price,
            total: x.totalPrice || (price && x.quantity ? price * x.quantity : op.totalPrice || 0),
          };
        });
        // Các trường tiền của đơn (để tìm đúng "tổng sau VAT"): mọi số ở cấp đơn có tên chứa total/amount/vat/tax/pay/money
        const amounts = {};
        for (const [k, v] of Object.entries(o)) if (typeof v === 'number' && /total|amount|vat|tax|pay|money|price/i.test(k)) amounts[k] = v;
        const l0 = (o.misaOrderDetails || [])[0] || {};
        for (const [k, v] of Object.entries(l0)) if (typeof v === 'number' && /vat|tax/i.test(k)) amounts[`line.${k}`] = v;
        const lineVat = (o.misaOrderDetails || []).reduce((a, x) => a + (Number(x.vatAmount ?? x.taxAmount ?? x.amountVat ?? 0) || 0), 0);
        const preVat = lines.reduce((a, l) => a + (l.total || 0), 0);
        // Tổng sau VAT: trường tổng thanh toán của đơn nếu có, không thì tiền hàng + VAT từng dòng
        const totalVat =
          o.totalPayment ?? o.totalAmountWithVat ?? o.totalWithVat ?? o.totalAfterVat ?? (lineVat ? preVat + lineVat : undefined);
        return {
          id: o.id,
          code: o.code,
          amounts,
          totalVat: typeof totalVat === 'number' ? totalVat : undefined,
          at: o.orderedAt || o.createdAt,
          status: o.status,
          deliveryDate: (o.deliveryDate || '').slice(0, 10),
          quote: o.opportunity?.code || '',
          total: lines.reduce((a, l) => a + (l.total || 0), 0),
          lines,
        };
      };

  // Trang Công nợ (/cong-no): chưa rõ cấu trúc → lấy mảng bản ghi lớn nhất trong dữ liệu trả về, rút gọn từng bản ghi
  const slimAny = (o) => {
    const out = {};
    for (const [k, v] of Object.entries(o || {})) {
      if (v == null) continue;
      if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'string') out[k] = v.length > 200 ? v.slice(0, 200) : v;
      else if (typeof v === 'object' && !Array.isArray(v)) {
        const sub = {};
        for (const kk of ['id', 'code', 'name', 'fullName', 'shortName', 'phone']) if (v[kk] != null) sub[kk] = v[kk];
        for (const kk of ['staff', 'sale', 'user', 'customer']) if (v[kk]?.name) sub[kk] = v[kk].name;
        if (Object.keys(sub).length) out[k] = sub;
      } else if (Array.isArray(v)) out[`${k}#`] = v.length;
    }
    return out;
  };
  const biggestArray = (d) => {
    let best = null;
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 3) return;
      if (Array.isArray(o)) {
        if (o.length && typeof o[0] === 'object' && (!best || o.length > best.length)) best = o;
        return;
      }
      Object.values(o).forEach((v) => walk(v, depth + 1));
    };
    walk(d, 0);
    return best;
  };
  function handleDebt(url, json) {
    const d = json?.data ?? json;
    const arr = biggestArray(d);
    if (!arr) return;
    let path = url;
    try {
      const u = new URL(url, location.href);
      path = u.pathname + u.search;
    } catch {}
    emit('debtRows', { url: path, page: location.pathname + location.search, total: d?.total ?? d?.count ?? undefined, rows: arr.slice(0, 500).map(slimAny) });
  }

  // Trang Công nợ: bắt MỌI phản hồi JSON (không chỉ API :8080/v1/admin) + ghi lại danh sách API để chẩn đoán
  function debtAny(url, body) {
    if (!/^\/cong-no\b/.test(location.pathname) || /\.(js|css|png|jpe?g|svg|woff2?)(\?|$)/i.test(url || '')) return;
    let json = body;
    if (typeof body === 'string') {
      try {
        json = JSON.parse(body);
      } catch {
        return;
      }
    }
    if (!json || typeof json !== 'object') return;
    emit('debtUrl', { url: String(url).slice(0, 300), keys: Object.keys(json.data ?? json).slice(0, 20) });
    handleDebt(url, json);
  }

  function handle(url, text) {
    if (/^\/cong-no\b/.test(location.pathname)) debtAny(url, text);
    if (!API.test(url)) return;
    let d;
    try {
      d = JSON.parse(text)?.data;
    } catch {
      return;
    }
    if (!d) return;

    // Người đang đăng nhập (để gợi ý bình luận xưng hô cho đúng)
    // Báo cáo bảo trì (/admin/workMachineReport – trang Bảo trì → Báo cáo): lưu lên máy chủ để theo dõi / hỏi bảo trì
    if (/\/admin\/workMachineReport(\?|$)/.test(url) && Array.isArray(d?.workMachineReports)) {
      const nm = (x) => x?.name || x?.fullName || '';
      const list = d.workMachineReports.map((r) => ({
        id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, date: r.date, type: r.type, status: r.status, level: r.level,
        desc: r.description || '', reporter: r.reporterName || nm(r.createdStaff), image: r.image || '', resultImage: r.resultImage || '',
        resolvedAt: r.resolvedAt || 0, resolvedBy: nm(r.resolvedBy),
        machine: { id: r.workMachine?.id, name: r.workMachine?.name || '', code: r.workMachine?.code || '', area: r.workMachine?.area?.name || '' },
        component: nm(r.workMachineComponent),
        proposals: (r.proposals || []).length, repairTickets: (r.repairTickets || []).length,
      }));
      if (list.length) emit('maintReports', list);
      return;
    }
    // Danh sách nhân sự (/admin/staff): lấy ảnh chữ ký (signImage) của từng người → đồng bộ để chèn vào ảnh báo giá
    if (/\/admin\/staff(\?|$)/.test(url) && Array.isArray(d?.data)) {
      const list = d.data.filter((s) => s?.name && s.signImage).map((s) => ({ id: s.id, code: s.code, name: s.name, sign: s.signImage }));
      if (list.length) emit('staffSigns', list);
      return;
    }
    if (/\/auth\/profile\b/.test(url)) {
      const name = d.name || d.staff?.name;
      // Kèm thông tin quyền để phân biệt quản trị / NVKD (báo cáo tuần: NVKD chỉ xem của mình)
      const roleOf = (r) => (typeof r === 'string' ? r : r?.name || r?.code || r?.title || '');
      const role = [roleOf(d.role), d.roleName, ...(Array.isArray(d.roles) ? d.roles.map(roleOf) : []), roleOf(d.position), roleOf(d.staff?.role)]
        .filter(Boolean)
        .join(', ');
      if (name) emit('me', { id: d.id, name, username: d.username || d.userName || d.account || '', role, isAdmin: d.isAdmin ?? d.admin ?? undefined });
      return;
    }
    // Thông báo (chuông): tìm các câu "X đã bàn giao khách hàng Y cho nhân viên Z" ở bất kỳ đâu trong dữ liệu
    if (/noti/i.test(url)) {
      const found = [];
      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(walk);
        for (const v of Object.values(o)) {
          if (typeof v === 'string' && v.includes('đã bàn giao khách hàng')) {
            found.push({ text: v.replace(/<[^>]*>/g, ' '), at: o.createdAt ?? o.created_at ?? o.time });
          } else walk(v);
        }
      };
      walk(d);
      if (found.length) emit('handovers', found);
      emitNotifs(d);
      return;
    }
    // Tab "Cơ hội" của trang khách hàng: mọi báo giá của khách kèm từng dòng sản phẩm → báo lên tab ngoài cùng
    // (nút 🧾 In đơn giá theo số lượng đọc trong khung ẩn). Danh sách này không có mã TP (product = null).
    if (/\/opportunity\?/.test(url) && /[?&]customerId=\d+/.test(url) && Array.isArray(d.opportunities)) {
      const cid = Number(url.match(/[?&]customerId=(\d+)/)[1]);
      const page = Number(url.match(/[?&]page=(\d+)/)?.[1] || 1);
      const limit = Number(url.match(/[?&]limit=(\d+)/)?.[1] || 0);
      const list = d.opportunities.map((o) => ({
        id: o.id,
        code: o.code,
        name: o.name,
        createdAt: o.createdAt,
        quoteStatus: o.quoteStatus,
        hasOrder: !!(o.misaOrderCode || o.misaOrder || o.misaOrders?.length),
        staff: o.staff?.name || '',
        lines: (o.opportunityProducts || [])
          .filter((p) => !p.isDeleted)
          .map((p) => ({ name: p.name || '', subname: p.subname || '', unit: p.unit || '', qty: Number(p.quantity) || 0, price: Number(p.price) || 0, type: p.productType || '', rep: p.republishType || '', l: p.length, w: p.width, h: p.height, layer: p.layer, tp: p.product?.code || '' })),
      }));
      try {
        (window.top || window).document.dispatchEvent(new CustomEvent('dg:custOpps', { detail: JSON.stringify({ cid, page, limit, total: d.total, list }) }));
      } catch {}
      return;
    }
    // Chi tiết 1 chuyến giao (/delivery): GET /v1/admin/delivery/<id> → toạ độ từng điểm giao (lat/lng) để panel tính km đường bộ thực tế
    if (/\/v1\/admin\/delivery\/\d+(\?|$)/.test(url) && Array.isArray(d.deliveryDetails)) {
      emit('deliveryGeo', {
        id: d.id,
        distance: d.distance,
        stops: d.deliveryDetails.map((x) => ({ code: x.misaOrder?.code || '', name: x.misaOrder?.customerName || x.name || '', lat: Number(x.lat) || 0, lng: Number(x.lng) || 0, address: x.address || x.misaOrder?.opportunity?.deliveryAddress || x.inventory?.receiverAddress || x.misaOrder?.ownerCustomer?.deliveryAddress || x.misaOrder?.deliveryAddress || '', distance: x.distance })),
      });
      return;
    }
    // Danh sách khách hàng (trang /khach-hang): GET /v1/admin/customer?page=&limit= → rút gọn từng khách, gửi panel.js lưu kv customersAll (đồng bộ cloud)
    if (/\/v1\/admin\/customer\?/.test(url) && Array.isArray(d.customers)) {
      const page = Number(url.match(/[?&]page=(\d+)/)?.[1] || 1);
      const limit = Number(url.match(/[?&]limit=(\d+)/)?.[1] || d.customers.length || 100);
      const nm = (x) => (x && typeof x === 'object' ? x.name || '' : '');
      const list = d.customers.map((c) => ({
        id: c.id,
        code: c.code || '',
        name: c.name || '',
        type: c.type || '',
        address: c.address || '',
        deliveryAddress: c.deliveryAddress || '',
        phone: c.phone || '',
        deliveryPhone: c.deliveryPhone || '',
        email: c.email || c.companyEmail || '',
        taxCode: String(c.companyTaxCode || '').trim(),
        contactName: c.contactName || '',
        zalo: c.zalo || '',
        staff: c.staff ? { id: c.staff.id, name: c.staff.name || '', code: c.staff.code || '' } : null,
        city: nm(c.city),
        source: nm(c.customerSource),
        categories: (c.categories || []).map(nm).filter(Boolean),
        tags: (c.customerTags || []).map((t) => nm(t) || t?.tag?.name || '').filter(Boolean),
        lat: c.lat || null,
        lng: c.lng || null,
        distance: c.distance || 0,
        totalOrder: c.totalOrder || 0,
        totalOrderMoney: c.totalOrderMoney || 0,
        avgMoney: c.avgMoney || 0,
        lastOrderAt: c.lastOrderAt || 0,
        lastInteractAt: c.lastInteractAt || 0,
        cycleBuy: c.calcCycleBuy || c.cycleBuy || 0,
        allowDebtDay: c.allowDebtDay || 0,
        totalPendingQuote: c.totalPendingQuote || 0,
        isAgency: !!c.isAgency,
        isBlocked: !!c.isBlocked,
        createdAt: c.createdAt || 0,
        updatedAt: c.updatedAt || 0,
      }));
      emit('customersAll', { page, limit, total: Number(d.total) || 0, list });
      return;
    }
    // Danh sách báo giá (trang /bao-gia)
    if (/\/opportunity\?/.test(url) && /[?&]type=2\b/.test(url) && Array.isArray(d.opportunities)) {
      // Vị trí trên danh sách ERP (để sắp xếp y như ERP)
      const page = Number(url.match(/[?&]page=(\d+)/)?.[1] || 1);
      const limit = Number(url.match(/[?&]limit=(\d+)/)?.[1] || d.opportunities.length || 100);
      const at = Math.floor(Date.now() / 1000);
      emit('quotes', d.opportunities.map((o, i) => ({ ...slimQuote(o), erpRank: (page - 1) * limit + i, erpRankAt: at })));
      return;
    }
    // Chi tiết 1 báo giá – mở trang chi tiết thì ERP tự đánh dấu đã đọc
    if (/\/opportunity\/\d+\?isCheckPermission/.test(url) && d.id) {
      const q = slimQuote(d);
      // Người dùng mở trang chi tiết → CRM đánh dấu đã đọc (khung thu thập ngầm thì không: đã chặn lệnh /read)
      if (!COLLECTOR_FRAME) {
        q.isRead = true;
        q.readAt = Math.floor(Date.now() / 1000);
      } else delete q.isRead;
      emit('quote', q);
      return;
    }
    // Lịch sử mua hàng của khách (trang khách hàng → tab đơn hàng)
    if (/\/misaOrder\?/.test(url) && /[?&]customerId=\d+/.test(url) && Array.isArray(d.misaOrders)) {
      const customerId = Number(url.match(/[?&]customerId=(\d+)/)[1]);
      const orders = d.misaOrders.map(mapOrder);
      emit('orders', { customerId, total: d.total ?? orders.length, orders });
      return;
    }
    // Tab "Mới" của Danh sách đơn: giấy tấm (kết cấu giấy) từng dòng đơn → tab 📄 Giấy tấm phân tích có dùng giấy rẻ nhất nhóm không
    if (/\/misaOrder\?/.test(url) && /[?&]internalStatus=NEW\b/.test(url) && Array.isArray(d.misaOrders)) {
      const lines = [];
      for (const o of d.misaOrders) {
        // giá trị đơn: tổng thanh toán của đơn nếu có, không thì cộng thành tiền các dòng
        const oSum = (o.misaOrderDetails || []).reduce((t, x) => t + (Number(x.totalPrice) || (Number(x.price) || 0) * (Number(x.quantity) || 0)), 0);
        const oTotal = Number(o.totalPayment ?? o.totalAmountWithVat ?? o.totalWithVat ?? o.totalAfterVat ?? o.totalAmount ?? o.totalPrice) || oSum;
        for (const x of o.misaOrderDetails || []) {
          const op = x.opportunityProduct || {};
          if (!op.cartonStructCode) continue;
          const c = o.customer || o.opportunity?.customer || {};
          lines.push({
            // at = giờ lên đơn (như cột ID của Danh sách đơn)
            did: x.id, oid: o.id, order: o.code, at: o.createdAt || o.orderedAt, quote: o.opportunity?.code || '', qid: o.opportunity?.id || undefined,
            cust: c.shortName || c.code || c.name || c.fullName || c.companyName || c.customerName || c.misaCustomer?.name || o.customerName?.trim() || o.ownerCustomer?.name || o.misaCustomer?.name || o.misaCustomerName || '', prod: x.description || op.name || '', qty: x.quantity || 0,
            // mã khách hàng (vd. PT, HẢI ÂU, TUONG.LONG): ownerCustomer.code, customerId của đơn MISA cũng là mã chữ
            ccode: o.ownerCustomer?.code || c.code || (typeof o.customerId === 'string' ? o.customerId : '') || '',
            tp: x.productionCode || op.product?.code || '',
            oTotal, lTotal: Number(x.totalPrice) || 0,
            paper: op.cartonStructCode, cp: Number(op.cartonPrice) || 0, layer: op.layer,
            // ID giấy tấm của dòng (nếu CRM có gửi) – để vẫn khớp được khi giấy đã đổi tên trong danh mục
            csid: op.cartonStructId ?? op.cartonStruct?.id ?? op.cartonStructDetail?.cartonStructId ?? op.cartonStructDetailId ?? undefined,
            csx: Object.fromEntries(Object.entries(op).filter(([k, v]) => /carton|struct/i.test(k) && v != null && typeof v !== 'object').slice(0, 12)),
            // m² giấy của dòng = dài tấm × khổ tấm (mm) × số lượng – để tính tiền chênh khi giấy chưa rẻ nhất
            m2: op.daiTam && op.khoTam ? Math.round(((Number(op.daiTam) * Number(op.khoTam)) / 1e6) * (Number(x.quantity) || Number(op.quantity) || 0) * 100) / 100 : undefined,
          });
        }
      }
      if (lines.length) emit('orderPapers', lines);
    }
    // Trang Đơn hàng Misa (/misa-order/list): đơn của mọi khách → gom theo khách, kèm tên khách và NVKD phụ trách
    if (/\/misaOrder\?/.test(url) && Array.isArray(d.misaOrders)) {
      const byCust = {};
      for (const o of d.misaOrders) {
        const c = o.customer || o.opportunity?.customer || {};
        const cid = c.id ?? o.customerId ?? o.opportunity?.customerId;
        if (!cid) continue;
        const sale = c.staff || c.sale || o.staff || o.opportunity?.staff;
        const cname = c.name || c.fullName || c.companyName || c.customerName || c.misaCustomer?.name || o.customerName || o.misaCustomer?.name || undefined;
        (byCust[cid] ||= { customerId: cid, customer: { name: cname, code: c.code || c.shortName || undefined, staff: sale?.name || undefined }, orders: [] }).orders.push(mapOrder(o));
      }
      const list = Object.values(byCust);
      if (list.length) emit('ordersAll', list);
      // Giấy tấm đã lên đơn: tên kết cấu giấy → lúc lên đơn gần nhất (ms) – để in bảng giá chỉ các nhóm có đơn 6 tháng
      const use = {};
      let oldest = 0;
      for (const o of d.misaOrders) {
        let t = Number(o.createdAt || o.orderedAt) || Date.parse(o.createdAt || o.orderedAt) || 0;
        if (t && t < 1e11) t *= 1000;
        if (!t) continue;
        if (!oldest || t < oldest) oldest = t;
        for (const x of o.misaOrderDetails || []) {
          const code = x.opportunityProduct?.cartonStructCode;
          if (code && t > (use[code] || 0)) use[code] = t;
        }
      }
      if (Object.keys(use).length) emit('paperUse', { use, oldest });
      return;
    }
    // Bình luận: ERP lưu dưới dạng fileAttach (bình luận gốc + children là trả lời)
    if (/\/fileAttach\?/.test(url) && Array.isArray(d.fileAttaches)) {
      const byOpp = {};
      for (const f of d.fileAttaches) {
        const o = f.opportunity;
        if (!o?.id) continue;
        // Khách của báo giá (để gom bình luận mọi báo giá cùng khách)
        const cust = o.customer?.id ?? o.customerId ?? f.customer?.id ?? f.customerId ?? Number(url.match(/[?&]customerId=(\d+)/)?.[1]) ?? undefined;
        (byOpp[o.id] ||= { id: o.id, code: o.code, customerId: cust || undefined, threads: [] }).threads.push(slimComment(f));
      }
      const list = Object.values(byOpp);
      if (list.length) emit('comments', list);
    }
  }

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  // Khung thu thập ngầm (iframe name="dg-collector", do panel.js tạo): CHỈ ĐỌC.
  // Chặn mọi lệnh ghi và lệnh đánh dấu đã đọc, để báo giá chưa đọc vẫn in đậm và không có gì bị sửa.
  const COLLECTOR = COLLECTOR_FRAME;
  const blocked = (method, url) =>
    COLLECTOR && (String(method || 'GET').toUpperCase() !== 'GET' || /\/opportunity\/\d+\/read\b/.test(String(url)));

  // ---- Đồng bộ "đã đọc" thông báo lên CRM ----
  // Không đoán API: khi người dùng bấm 1 thông báo trong chuông, CRM gửi 1 lệnh (PUT/POST…) có id thông báo.
  // Ghi lại mẫu lệnh đó (id → {id}) vào localStorage; header đăng nhập lấy từ chính các request của trang
  // (chỉ giữ trong bộ nhớ). Bảng 📊 phát sự kiện "dg:notifRead" → gửi lại đúng lệnh đó với id mới.
  const TPL_KEY = 'dgNotifReadTpl';
  let lastHeaders = null;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    (this.__dgH ||= {})[k] = v;
    return setHeader.apply(this, arguments);
  };
  function learnReadTpl(method, url, body) {
    if (COLLECTOR || /^GET$/i.test(method) || !/noti/i.test(url) || !API.test(url)) return;
    const b = typeof body === 'string' ? body : '';
    const path = url.split('?');
    for (const id of notifIds) {
      // id phải là 1 đoạn đường dẫn / giá trị query (/123/, ?id=123) hoặc 1 giá trị trong JSON ([123], "id":123, "123")
      const inUrl = new RegExp(`([/=])${id}(?=[/&?#]|$)`, 'g');
      const inBody = new RegExp(`([\\[:,\\s"])${id}(?=[\\]},\\s"])`, 'g');
      if (!inUrl.test(path[0] + (path[1] ? '?' + path[1] : '')) && !(b && new RegExp(inBody.source).test(b))) continue;
      try {
        localStorage.setItem(TPL_KEY, JSON.stringify({ method: method.toUpperCase(), url: url.replace(inUrl, '$1{id}'), body: b ? b.replace(inBody, '$1{id}') : '', at: Date.now() }));
      } catch {}
      return;
    }
  }
  document.addEventListener('dg:notifRead', (e) => {
    let tpl;
    try {
      tpl = JSON.parse(localStorage.getItem(TPL_KEY) || 'null');
    } catch {}
    const id = String(e.detail || '');
    if (!tpl || !id || COLLECTOR) return;
    const x = new XMLHttpRequest();
    x.open(tpl.method, tpl.url.replaceAll('{id}', id));
    for (const [k, v] of Object.entries(lastHeaders || {})) {
      try {
        x.setRequestHeader(k, v);
      } catch {}
    }
    x.addEventListener('loadend', () => emit('notifReadDone', { id, ok: x.status >= 200 && x.status < 300, status: x.status }));
    x.send(tpl.body ? tpl.body.replaceAll('{id}', id) : null);
  });

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__dgUrl = String(url);
    this.__dgMethod = String(method || 'GET');
    this.__dgBlocked = blocked(method, url);
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__dgBlocked) return; // không gửi
    this.addEventListener('load', () => {
      try {
        authSignal(this.status, this.responseURL || this.__dgUrl);
        if (this.status >= 200 && this.status < 300 && API.test(this.__dgUrl)) {
          if (this.__dgH) lastHeaders = this.__dgH; // header đăng nhập hiện tại của trang
          learnReadTpl(this.__dgMethod, this.__dgUrl, body);
        }
        if (this.status === 200 && (this.responseType === '' || this.responseType === 'text')) {
          handle(this.responseURL || this.__dgUrl, this.responseText);
        } else if (this.status === 200 && this.responseType === 'json' && /^\/cong-no\b/.test(location.pathname)) {
          debtAny(this.responseURL || this.__dgUrl, this.response);
        }
      } catch (e) {
        console.warn('[DG hook]', e);
      }
    });
    return send.apply(this, arguments);
  };

  // Phiên đăng nhập: API trả 401 → đã bị đăng xuất; trả 2xx → đang đăng nhập. Báo cho bảng 📊 để ẩn / hiện dữ liệu.
  // Đang đăng nhập thì nhắc lại mỗi 15s (bảng 📊 có thể chưa kịp nghe lần báo đầu tiên → kẹt "Cần đăng nhập")
  let authOk = null;
  let authAt = 0;
  const authSignal = (status, url) => {
    if (!API.test(url || '')) return;
    const ok = status === 401 ? false : status >= 200 && status < 300 ? true : null;
    if (ok == null || (ok === authOk && !(ok && Date.now() - authAt > 15000))) return;
    authOk = ok;
    authAt = Date.now();
    emit('auth', { ok, at: Date.now() });
  };
  if (/^\/login\b/.test(location.pathname) && !COLLECTOR_FRAME) setTimeout(() => emit('auth', { ok: false, at: Date.now() }), 0);

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const url0 = typeof input === 'string' ? input : input?.url;
    if (blocked(init?.method || input?.method, url0)) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    const res = await origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input.url;
      authSignal(res.status, url);
      if (res.ok && API.test(url) && init?.headers) lastHeaders = Object.fromEntries(new Headers(init.headers));
      if (res.ok) learnReadTpl(init?.method || input?.method || 'GET', url, init?.body);
      if (API.test(url) && res.ok) res.clone().text().then((t) => handle(url, t)).catch(() => {});
      else if (res.ok && /^\/cong-no\b/.test(location.pathname)) res.clone().text().then((t) => debtAny(url, t)).catch(() => {});
    } catch {}
    return res;
  };

  // 📈 /dashboard/ke-hoach – biểu đồ "lũy tiến doanh số": thêm đường "Đơn hàng sau thuế" (= Đơn hàng × 1,08).
  // Chạy ở MAIN world: lấy instance ECharts qua React (echarts-for-react, getEchartsInstance) → setOption thêm 1 series nét đứt.
  // CRM vẽ lại biểu đồ (đổi ngày / tải lại số) thì kiểm tra lại mỗi 2 giây và thêm lại theo số mới. Chỉ hiển thị.
  // 🦸 siêu nhân (vẽ riêng) bay về phía trước, mặt nhìn ra ngoài – đậu trên đỉnh đường sau thuế
  // 🦸 ảnh SVG có hoạt hình (áo choàng bay, vệt tốc độ, nắm đấm, sao lấp lánh) – gắn bằng <img> phủ lên biểu đồ (canvas không chạy hoạt hình SVG)
  const VAT_HERO = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -1 140 72" width="140" height="72"> <style> .sp{animation:sp .45s linear infinite} @keyframes sp{0%{transform:translateX(6px);opacity:.2}40%{opacity:1}100%{transform:translateX(-8px);opacity:0}} .cape{transform-origin:88px 36px;animation:cape .5s ease-in-out infinite alternate} @keyframes cape{0%{transform:scaleY(1) skewX(0)}100%{transform:scaleY(.86) skewX(-6deg)}} .leg{transform-origin:58px 41px;animation:leg .5s ease-in-out infinite alternate} @keyframes leg{0%{transform:rotate(0)}100%{transform:rotate(-4deg)}} .arm{transform-origin:104px 36px;animation:arm .8s ease-in-out infinite alternate} @keyframes arm{0%{transform:rotate(-5deg)}100%{transform:rotate(6deg)}} .glow{transform-origin:125px 9px;animation:glow .8s ease-in-out infinite alternate} @keyframes glow{0%{transform:scale(.7);opacity:.5}100%{transform:scale(1.3);opacity:1}} .punch{animation:punch .8s ease-in-out infinite alternate} @keyframes punch{0%{transform:translateX(-2px)}100%{transform:translateX(2px)}} .st path{transform-box:fill-box;transform-origin:center;animation:st 1s ease-in-out infinite alternate} .st path:last-child{animation-delay:.5s} @keyframes st{0%{transform:scale(.5) rotate(0);opacity:.4}100%{transform:scale(1.25) rotate(40deg);opacity:1}} </style> <defs> <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#1e40af"/></linearGradient> <linearGradient id="t" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#1e3a8a"/></linearGradient> <linearGradient id="c" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ef4444"/><stop offset="1" stop-color="#7f1d1d"/></linearGradient> <linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe4cc"/><stop offset="1" stop-color="#f0b086"/></linearGradient> <radialGradient id="g"><stop offset="0" stop-color="#fef3c7" stop-opacity="1"/><stop offset=".5" stop-color="#fde68a" stop-opacity=".6"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient> </defs> <g class="sp"><g stroke-linecap="round" fill="none"><path d="M2 20h18M0 30h24M4 40h16M1 50h20M6 58h12" stroke="#93c5fd" stroke-width="1.6" opacity=".9"/><path d="M8 25h14M6 45h14" stroke="#fde68a" stroke-width="1.6"/></g></g> <g class="cape"><path d="M86 21 C72 10 52 8 30 14 C38 20 32 25 24 29 C36 32 32 39 26 44 C38 46 34 52 30 57 C52 57 70 56 88 52Z" fill="url(#c)"/><path d="M82 22 C66 14 50 12 36 15 M84 50 C66 52 50 52 38 55" stroke="#7f1d1d" stroke-width="1" fill="none" opacity=".5"/></g> <g class="leg"><path d="M58 34 L36 33.5 L35 39.5 L58 40Z" fill="url(#t)"/><path d="M58 41 L38 43.5 L39 49 L58 47Z" fill="#1e3a8a"/><path d="M37 33.4 L29 33.2 Q26 36.4 29 39.8 L36 39.6Z" fill="#dc2626"/><path d="M39 43.4 L31 44.4 Q28.6 47.4 31.6 50.4 L39.6 49Z" fill="#991b1b"/></g> <path d="M52 33.5 L61 32.5 L61 47.5 L52 47 Q49.5 40 52 33.5Z" fill="#dc2626"/> <path d="M59 32.5 C67 27 77 22 87 20 C102 24 106 48 92 55 C78 52 68 49 59 47.5Z" fill="url(#t)"/> <rect x="58.5" y="32.5" width="4" height="15.5" rx="1" fill="#facc15"/> <path d="M66 30 Q76 25 86 23" stroke="#93c5fd" stroke-width="1.2" fill="none" opacity=".8"/> <path d="M70 33 L81 33 L83 38.5 L75.5 45 L68 38.5Z" fill="#facc15" stroke="#fff" stroke-width="1"/> <path d="M77 34.4 L72.6 39.6 H75.8 L73.8 43.6 L79.4 37.8 H76.2Z" fill="#dc2626"/> <g class="punch"><path d="M87 47 L108 49" stroke="url(#s)" stroke-width="9" stroke-linecap="round"/><path d="M104 48.6 L109 49.1" stroke="#dc2626" stroke-width="9.6" stroke-linecap="round"/><ellipse cx="114.5" cy="49.5" rx="6.6" ry="6" fill="#ef4444"/><path d="M110.6 46.6 Q114.5 45.4 118.4 46.6 M110.2 49.4 Q114.5 48.2 118.8 49.4 M110.6 52.2 Q114.5 51 118.4 52.2" stroke="#991b1b" stroke-width=".9" fill="none"/></g> <g class="arm"><g class="glow"><ellipse cx="125" cy="9" rx="13" ry="9" fill="url(#g)"/></g><path d="M104 36 L119 15" stroke="url(#s)" stroke-width="9" stroke-linecap="round"/><path d="M117 18 L121 12.6" stroke="#dc2626" stroke-width="9.6" stroke-linecap="round"/><ellipse cx="124" cy="9" rx="7" ry="6.4" fill="#ef4444"/><path d="M119.9 5.9 Q124 4.7 128.1 5.9 M119.5 8.9 Q124 7.7 128.5 8.9 M119.9 11.9 Q124 10.7 128.1 11.9" stroke="#991b1b" stroke-width=".9" fill="none"/></g> <path d="M95 38 L104 38 L103.5 44 L95.5 44Z" fill="#e2a173"/> <path d="M87.6 25 Q87.6 13.6 99.5 13.6 Q111.4 13.6 111.4 25 L111.2 32 Q110.6 40.4 99.5 43 Q88.4 40.4 87.8 32Z" fill="url(#k)"/> <path d="M86.8 26 C85.6 18 88.6 11 96 9.4 C91.6 8.2 86.6 9.2 82.6 11.8 C86.6 7 94 5.4 101 6.4 C107.6 6.6 113.2 10.6 112.6 18 C112.4 21 111.8 23.6 111.2 25.6 C109.8 19.4 106 16.8 101.4 17.2 C97 15.8 92.4 17.4 88.6 21Z" fill="#111827"/> <path d="M87.6 16.6 C83 15.2 79.6 16 76 14.4 C80 11.6 84 11 88.6 12Z" fill="#111827"/> <path d="M96 9.8 C101.6 9 107 10.8 110 14.6" stroke="#4b5563" stroke-width=".9" fill="none" stroke-linecap="round"/> <path d="M86.6 23.4 L112.4 23.4 L114.2 21.6 L112 30.2 Q106.8 32 102.2 30.4 L99.5 28.6 L96.8 30.4 Q92.2 32 87 30.2 L84.8 21.6Z" fill="#dc2626"/> <path d="M89.4 26.8 Q92.8 24.2 96.2 26.8 Q92.8 28.6 89.4 26.8Z" fill="#fff"/> <path d="M102.8 26.8 Q106.2 24.2 109.6 26.8 Q106.2 28.6 102.8 26.8Z" fill="#fff"/> <circle cx="93" cy="26.6" r="1.3" fill="#1e3a8a"/><circle cx="106.4" cy="26.6" r="1.3" fill="#1e3a8a"/> <circle cx="91.6" cy="34" r="2.1" fill="#fb7185" opacity=".45"/><circle cx="107.4" cy="34" r="2.1" fill="#fb7185" opacity=".45"/> <path d="M100 30.6 Q101.3 32.6 99.6 33.4" stroke="#c97c4d" stroke-width=".8" fill="none" stroke-linecap="round"/> <path d="M94 35.2 Q99.5 36.6 105 35.2 Q104.2 41 99.5 41.2 Q94.8 41 94 35.2Z" fill="#7f1d1d"/> <path d="M94.6 35.4 Q99.5 36.6 104.4 35.4 L104.1 36.9 Q99.5 37.8 94.9 36.9Z" fill="#fff"/> <path d="M96.8 39.6 Q99.5 40.9 102.2 39.6 Q99.5 38.6 96.8 39.6Z" fill="#f87171"/> <g class="st" fill="#facc15"><path d="M133 22 l1.6 3.4 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5Z"/><path d="M129 58 l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3Z"/></g> </svg>');
  const VAT_NAME = 'Đơn hàng sau thuế'; // = Đơn hàng × 1,08 (VAT 8%)
  // siêu nhân bay: <img> phủ đúng chỗ ô trống bên trái nhãn số ở đỉnh; bay vào từ trái rồi lượn nhấp nhô liên tục
  const heroPlace = (inst, el) => {
    const st = inst.__dgHero;
    let h = el.querySelector(':scope > .dg-hero');
    const sel = (inst.getOption().legend || [])[0]?.selected || {};
    const px = st && st.lv != null && sel[VAT_NAME] !== false ? inst.convertToPixel({ xAxisIndex: st.xi, yAxisIndex: st.yi }, [st.li, st.lv]) : null;
    if (!px || !Number.isFinite(px[0]) || !Number.isFinite(px[1])) {
      if (h) h.style.display = 'none';
      return;
    }
    if (!document.getElementById('dg-hero-css')) {
      const cs = document.createElement('style');
      cs.id = 'dg-hero-css';
      cs.textContent = '.dg-hero{position:absolute;width:112px;height:58px;pointer-events:none;z-index:3;animation:dgHeroIn 1s cubic-bezier(.2,.9,.3,1.15) both,dgHeroBob 1.6s ease-in-out 1s infinite}@keyframes dgHeroIn{from{transform:translateX(-160px) scale(.5);opacity:0}to{transform:none;opacity:1}}@keyframes dgHeroBob{0%,100%{transform:translate(0,0) rotate(-2deg)}50%{transform:translate(4px,-6px) rotate(1.5deg)}}';
      document.head.appendChild(cs);
    }
    if (!h) {
      h = document.createElement('img');
      h.className = 'dg-hero';
      h.alt = '';
      h.src = VAT_HERO;
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.appendChild(h);
    }
    const cx = (heroPlace.cx ||= document.createElement('canvas').getContext('2d'));
    cx.font = 'bold 13px sans-serif';
    const w = cx.measureText(st.txt).width + 16; // ô số đỏ (padding 8 hai bên)
    h.style.left = `${Math.round(px[0] + 32 - w - 112)}px`;
    h.style.top = `${Math.round(px[1] - 4.5 - 8 - 58)}px`;
    h.style.display = '';
  };
  setInterval(() => {
    try {
      if (location.pathname !== '/dashboard/ke-hoach') return;
      for (const el of document.querySelectorAll('[_echarts_instance_]')) {
        let card = el;
        // khung nhỏ nhất chứa tiêu đề – và chỉ 1 biểu đồ (không lấy nhầm biểu đồ khác cùng trang)
        for (let i = 0; i < 10 && card && !/Biểu đồ lũy tiến doanh số/i.test(card.textContent || ''); i++) card = card.parentElement;
        if (!card || card.querySelectorAll('[_echarts_instance_]').length !== 1) continue;
        const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
        let f = fk && el[fk];
        let inst = null;
        for (let i = 0; i < 20 && f && !inst; i++, f = f.return) if (f.stateNode?.getEchartsInstance) inst = f.stateNode.getEchartsInstance();
        if (!inst || inst.isDisposed?.()) continue;
        // tắt "Sản xuất" ở chú thích → ẩn luôn nhãn "Còn đang sản xuất thiếu…" ở đầu khung
        const prodTag = () => {
          const off = (inst.getOption().legend || [])[0]?.selected?.['Sản xuất'] === false;
          for (const t of card.querySelectorAll('.ant-card-head .ant-tag')) if (/sản xuất/i.test(t.textContent || '')) (t.parentElement?.childElementCount === 1 ? t.parentElement : t).style.display = off ? 'none' : '';
        };
        if (!inst.__dgProdTag) {
          inst.__dgProdTag = true;
          inst.on('legendselectchanged', () => setTimeout(prodTag, 0));
          inst.on('finished', () => heroPlace(inst, el)); // đổi cỡ / bật tắt chú thích → đặt lại chỗ siêu nhân
        }
        prodTag();
        const opt = inst.getOption();
        const ss = opt.series || [];
        const base = ss.find((x) => x.name === 'Đơn hàng');
        if (!base?.data?.length) continue;
        const val = (d) => (d && typeof d === 'object' ? (Array.isArray(d) ? d[d.length - 1] : d.value) : d);
        const data = base.data.map((d) => {
          const v = Number(val(d));
          return Number.isFinite(v) ? Math.round(v * 1.08) : null;
        });
        // số tổng có VAT hiện trên đỉnh điểm cuối (vd. "20,00 tỷ")
        let li = data.length - 1;
        while (li > 0 && data[li] == null) li--;
        const lv = data[li];
        const cur = ss.find((x) => x.name === VAT_NAME);
        const sig = JSON.stringify(data);
        // 📍 mốc giữa đường: cứ ~3 ngày hiện 1 con số (đếm lùi từ đỉnh, bỏ 2 điểm sát đỉnh cho khỏi chồng nhãn)
        for (let i = li - 3; i >= 0; i -= 3) {
          const v = data[i];
          if (v == null || v <= 0) continue;
          data[i] = {
            value: v,
            symbol: 'circle',
            symbolSize: 6,
            itemStyle: { color: '#fff', borderColor: '#e3141b', borderWidth: 2 },
            label: {
              show: true,
              position: 'top',
              distance: 6,
              formatter: v >= 1e9 ? `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ` : `${Math.round(v / 1e6).toLocaleString('vi-VN')} tr`,
              color: '#b91c1c',
              fontSize: 11,
              fontWeight: 'bold',
              backgroundColor: 'rgba(255,255,255,.92)',
              borderColor: '#fecaca',
              borderWidth: 1,
              borderRadius: 4,
              padding: [2, 5],
            },
          };
        }
        if (lv != null) {
          const txt = lv >= 1e9 ? `${(lv / 1e9).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tỷ` : `${(lv / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
          inst.__dgHero = { li, lv, txt, xi: base.xAxisIndex || 0, yi: base.yAxisIndex || 0 };
          // ô trống bên trái số = chỗ cho siêu nhân (ảnh <img> có hoạt hình phủ lên)
          data[li] = {
            value: lv,
            symbol: 'circle',
            symbolSize: 9,
            label: {
              show: true,
              position: 'top',
              distance: 8,
              align: 'right',
              offset: [32, 0],
              formatter: `{hero|}{v|${txt}}`,
              rich: {
                hero: { width: 112, height: 58, verticalAlign: 'middle' },
                v: { color: '#fff', backgroundColor: '#e3141b', borderRadius: 6, padding: [4, 8], fontWeight: 'bold', fontSize: 13, shadowBlur: 8, shadowColor: 'rgba(227,20,27,.45)' },
              },
            },
          };
        }
        heroPlace(inst, el);
        if (cur && JSON.stringify((cur.data || []).map((d) => Number(val(d)))) === sig) continue;
        const series = ss.filter((x) => x.name !== VAT_NAME && x.id !== 'dgVatFx').map((x) => ({ id: x.id, name: x.name }));
        // vòng sóng "sức mạnh" toả ra liên tục ở điểm đỉnh
        series.push({
          id: 'dgVatFx',
          name: 'dgVatFx',
          type: 'effectScatter',
          data: data.map((d, i) => (i === li && lv != null ? lv : null)),
          symbolSize: 16,
          z: 6,
          silent: true,
          tooltip: { show: false },
          legendHoverLink: false,
          rippleEffect: { brushType: 'stroke', scale: 4, period: 2.2, color: '#f59e0b' },
          itemStyle: { color: '#e3141b', shadowBlur: 12, shadowColor: '#f59e0b' },
          xAxisIndex: base.xAxisIndex || 0,
          yAxisIndex: base.yAxisIndex || 0,
        });
        series.push({
          name: VAT_NAME,
          type: 'line',
          smooth: base.smooth ?? true,
          data,
          symbol: 'none',
          z: 5,
          lineStyle: { width: 2.5, type: 'dashed', color: '#e3141b' },
          itemStyle: { color: '#e3141b' },
          xAxisIndex: base.xAxisIndex || 0,
          yAxisIndex: base.yAxisIndex || 0,
        });
        const leg = opt.legend?.[0];
        const patch = { series };
        const legKeep = (n) => n && n !== 'dgVatFx' && n !== VAT_NAME;
        const legItems = leg?.data?.length ? leg.data.filter((d) => legKeep(d?.name ?? d)) : ss.map((x) => x.name).filter(legKeep);
        patch.legend = { data: [...legItems, VAT_NAME] };
        inst.setOption(patch);
      }
    } catch {}
  }, 2000);
})();
