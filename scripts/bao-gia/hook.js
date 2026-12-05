// Chạy trong world MAIN, trước khi app ERP khởi động.
// Chỉ "nghe" các phản hồi API mà chính trang ERP tải về (không tự gọi API),
// rút gọn rồi chuyển sang panel.js qua sự kiện DOM "dg:data".
(() => {
  if (window.__dgHooked) return;
  window.__dgHooked = true;
  const COLLECTOR_FRAME = window.name === 'dg-collector';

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
  const VAT_HERO = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -4 140 72" width="140" height="72"> <defs> <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#1e40af"/></linearGradient> <linearGradient id="c" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ef4444"/><stop offset="1" stop-color="#991b1b"/></linearGradient> <linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe4cc"/><stop offset="1" stop-color="#f2b68a"/></linearGradient> <radialGradient id="g"><stop offset="0" stop-color="#fde68a" stop-opacity=".95"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient> </defs> <ellipse cx="125" cy="25" rx="12" ry="10" fill="url(#g)"/> <g stroke-linecap="round" fill="none" stroke-width="2.2"><path d="M1 34h14M3 46h12M0 40h8" stroke="#f59e0b"/></g> <path d="M93 31 C80 22 60 19 34 22 C40 27 34 31 24 33 C36 36 32 41 22 45 C36 47 46 45 56 42 L80 40Z" fill="url(#c)"/> <path d="M88 30 C72 25 56 24 40 26" stroke="#7f1d1d" stroke-width="1" fill="none" opacity=".5"/> <path d="M55 43 L39 45 L27 48.5" stroke="#1e3a8a" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/> <path d="M28 48.3 L19 50" stroke="#b91c1c" stroke-width="7" stroke-linecap="round"/> <path d="M56 38 L38 37.5 L23 39.5" stroke="url(#s)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/> <path d="M24 39.4 L15 40.4" stroke="#dc2626" stroke-width="7" stroke-linecap="round"/> <path d="M50 35 L64 34.5 L64 46 L50 45.5 Q47 40 50 35Z" fill="#dc2626"/> <path d="M95 31 C86 29.5 74 31 63 34.5 L62.5 46 C74 47.5 86 48 95 46.5 C99.5 42.5 99.5 35 95 31Z" fill="url(#s)"/> <rect x="61" y="34.3" width="4" height="12" rx="1" fill="#facc15"/> <path d="M70 37 Q80 34 92 34" stroke="#93c5fd" stroke-width="1.2" fill="none" opacity=".8"/> <path d="M78 35.5 L87 35.5 L88.5 40 L82.5 45.5 L76.5 40Z" fill="#facc15" stroke="#fff" stroke-width=".9"/> <path d="M83.6 36.8 L80 41 H82.6 L81 44.3 L85.4 39.6 H82.8Z" fill="#dc2626"/> <path d="M91 43.5 L77 48.5" stroke="#1e40af" stroke-width="6" stroke-linecap="round"/> <circle cx="75.5" cy="49" r="3.8" fill="#dc2626"/> <path d="M95 34.5 L116 27.5" stroke="url(#s)" stroke-width="7" stroke-linecap="round"/> <path d="M112 28.8 L117 27.2" stroke="#dc2626" stroke-width="7.4" stroke-linecap="round"/> <circle cx="121.5" cy="25.8" r="5" fill="#dc2626"/> <path d="M119.5 23.6 h4 M119.5 26 h4.5" stroke="#991b1b" stroke-width=".8"/> <path d="M96 28 L104 28 L103.5 33 L96.5 33Z" fill="#e9a77a"/> <path d="M89.5 13 Q89.5 3 100 3 Q110.5 3 110.5 13 L110.4 21 Q110 28.5 100 31 Q90 28.5 89.6 21Z" fill="url(#k)"/> <path d="M88.8 14.5 C87.4 8 90 2 97 .4 C93 -.6 88.5 .4 85 2.6 C88.5 -1.4 95 -2.6 101.5 -1.6 C107.5 -1.4 112.6 2.4 111.8 9 C111.6 11.4 111.2 13 110.6 14.5 C109 9.5 105.5 7.6 101 8 C97 6.6 93 8 89.8 11 Z" fill="#111827"/> <path d="M89 7.5 C85 6.5 82 7.4 79 6 C82.5 3.6 86 3.2 90 4Z" fill="#111827"/> <path d="M97 .8 C102 .2 107 1.8 109.6 5.4" stroke="#4b5563" stroke-width=".9" fill="none" stroke-linecap="round"/> <path d="M88 12.6 L112 12.6 L113.6 11 L111.6 18.6 Q106.6 20.2 102.4 18.8 L100 17.2 L97.6 18.8 Q93.4 20.2 88.4 18.6 L86.4 11Z" fill="#dc2626"/> <path d="M90.6 15.8 Q93.6 13.4 96.6 15.8 Q93.6 17.4 90.6 15.8Z" fill="#fff"/> <path d="M103.4 15.8 Q106.4 13.4 109.4 15.8 Q106.4 17.4 103.4 15.8Z" fill="#fff"/> <circle cx="94" cy="15.5" r="1.2" fill="#111"/><circle cx="106.8" cy="15.5" r="1.2" fill="#111"/> <circle cx="92.4" cy="22.3" r="2" fill="#fb7185" opacity=".45"/><circle cx="107.6" cy="22.3" r="2" fill="#fb7185" opacity=".45"/> <path d="M100.4 18.8 Q101.6 20.8 100 21.6" stroke="#c97c4d" stroke-width=".8" fill="none" stroke-linecap="round"/> <path d="M94.6 23.4 Q100 24.6 105.4 23.4 Q104.6 29 100 29.2 Q95.4 29 94.6 23.4Z" fill="#7f1d1d"/> <path d="M95.2 23.6 Q100 24.6 104.8 23.6 L104.5 25 Q100 25.8 95.5 25Z" fill="#fff"/> <path d="M97.2 27.6 Q100 28.9 102.8 27.6 Q100 26.6 97.2 27.6Z" fill="#f87171"/> <g fill="#facc15"><path d="M130 8 l1.6 3.4 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5Z"/><path d="M134 34 l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3Z"/></g> </svg>');
  const VAT_NAME = 'Đơn hàng sau thuế'; // = Đơn hàng × 1,08 (VAT 8%)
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
        if (lv != null) {
          const txt = lv >= 1e9 ? `${(lv / 1e9).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tỷ` : `${(lv / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
          // 🦸 siêu nhân mừng rỡ + 💪 sức mạnh trên đỉnh, số tổng ngay dưới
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
                hero: { width: 112, height: 58, verticalAlign: 'middle', backgroundColor: { image: VAT_HERO } },
                v: { color: '#fff', backgroundColor: '#e3141b', borderRadius: 6, padding: [4, 8], fontWeight: 'bold', fontSize: 13, shadowBlur: 8, shadowColor: 'rgba(227,20,27,.45)' },
              },
            },
          };
        }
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
