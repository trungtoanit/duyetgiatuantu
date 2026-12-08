// 📋 Đọc danh sách công ty trong tài liệu Scribd (vd. scribd.com/document/…/Beverage) – world USER_SCRIPT.
// Nút "📋 Đọc danh sách công ty" (góc dưới phải): cuộn qua mọi trang để Scribd nạp chữ, tách từng công ty
// (tên = dòng chữ ĐỎ trong tài liệu; các dòng sau tới tên kế tiếp = ngành, địa chỉ, SĐT, email, web),
// đối chiếu khách ERP (customersAll), hiện bảng: tìm / lọc ERP, chép (dán Excel), CSV, In PDF (shared/company-pdf.js).
// Kết quả lưu cloud: kv docCompanies[<mã tài liệu>] = { title, url, at, by, rows }.
(() => {
  if (window.top !== window || window.__dgScribd) return;
  window.__dgScribd = true;
  const ERP = 'https://sale.tuantu.com.vn';
  const call = (msg) =>
    new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return reject(new Error('no runtime'));
      chrome.runtime.sendMessage(msg, (r) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else if (r?.error) reject(new Error(r.error));
        else resolve(r?.result);
      });
    });
  const kvGet = async (key) => (await call({ type: 'kv.get', key })) || {};
  const kvMerge = (key, patch) => call({ type: 'kv.merge', key, patch });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const un = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  // Khoá so tên công ty: bỏ dấu, bỏ loại hình (công ty, TNHH, cổ phần…), chỉ giữ chữ + số
  const nameKey = (t) => un(t).replace(/\b(cong\s*ty|cty|tnhh|trach\s*nhiem\s*huu\s*han|co\s*phan|cp|mtv|mot\s*thanh\s*vien|sx|tm|dv|xnk|san\s*xuat|thuong\s*mai|dich\s*vu|company|co|ltd|limited|jsc|corp(oration)?|viet\s*nam|vietnam)\b/g, '').replace(/[^a-z0-9]/g, '');
  const docId = () => (location.pathname.match(/\/(?:document|doc|presentation)\/(\d+)/) || [])[1] || '';
  if (!docId()) return;

  // ---- đọc chữ trong tài liệu ----
  const pages = () => [...document.querySelectorAll('[id^="outer_page_"]')];
  const isRed = (s) => {
    const m = (s.getAttribute('style') || '').match(/color:\s*#([0-9a-f]{6})/i);
    if (!m) return false;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    return r > 200 && g < 60 && b < 60;
  };
  async function loadAll(say) {
    const ps = pages();
    const y = window.scrollY;
    for (let round = 0; round < 2; round++) {
      const miss = ps.filter((p) => !p.querySelector('.text_layer span'));
      if (!miss.length) break;
      for (let i = 0; i < miss.length; i++) {
        miss[i].scrollIntoView({ block: 'center' });
        say(`⏳ Đang nạp trang ${ps.indexOf(miss[i]) + 1}/${ps.length}…`);
        await sleep(round ? 900 : 450);
      }
      await sleep(1200);
    }
    window.scrollTo(0, y);
    return ps.filter((p) => !p.querySelector('.text_layer span')).length;
  }
  const LABEL = /^(địa chỉ|dia chi|address|adress|trụ sở|tru so|head ?office|văn phòng|van phong|office|nhà máy|nha may|factory|chi nhánh|chi nhanh|điện thoại|dien thoai|đt|tel|phone|hotline|mobile|zalo|fax|email|e-mail|website|web|thông tin liên hệ|phòng|phong|purchasing|ext|số đkkd|mst|mã số thuế|đường dây nóng|dành cho|đc|vpgd|vpđd|vp\b)/i;
  const PEND = /^(trụ sở|văn phòng|nhà máy|chi nhánh|head ?office|office|factory|xưởng|kho|vpgd|vpđd)/i;
  const ADDR = /(địa chỉ|address|adress|trụ sở|head ?office|văn phòng|nhà máy|factory|chi nhánh|\bkcn\b|khu công nghiệp|cụm công nghiệp|industrial|phường|xã |quận|huyện|thị trấn|tỉnh|đường|street|ward|district|province|city|lô |ấp )/i;
  const PHONE = /(?:\(?\+?\s?84\)?[\s.\-]*\(?0?\)?|\b0)\d{1,3}[\s.\-]?\d{3,4}[\s.\-]?\d{3,4}\b/g;
  const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
  const HAS_MAIL = /[\w.+-]+@[\w-]+\.[\w-]+/;
  const WEB = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com\.vn|vn|com|net|org|asia)(?:\/[^\s,]*)?/gi;
  const cleanPhone = (p) => p.replace(/[^\d+]/g, '').replace(/^\+?84/, '0').replace(/^00/, '0');

  function parse() {
    // dòng theo thứ tự trang → trên xuống
    const lines = [];
    for (const p of pages()) {
      const sp = [...p.querySelectorAll('.text_layer span')].map((s) => {
        const st = s.getAttribute('style') || '';
        return { t: s.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim(), red: isRed(s), top: Number((st.match(/top:\s*(-?[\d.]+)px/) || [])[1]) || 0, left: Number((st.match(/left:\s*(-?[\d.]+)px/) || [])[1]) || 0 };
      }).filter((x) => x.t && x.t !== '');
      sp.sort((a, b) => a.top - b.top || a.left - b.left);
      // ghép các mảnh cùng 1 dòng (cùng top)
      for (const x of sp) {
        const last = lines[lines.length - 1];
        if (last && last.page === p && Math.abs(last.top - x.top) < 8 && last.red === x.red) last.t += ` ${x.t}`;
        else lines.push({ ...x, page: p });
      }
    }
    const out = [];
    let cur = null;
    let prevRed = false;
    for (const l of lines) {
      if (l.red && /\p{L}{2}/u.test(l.t)) { // dòng đỏ toàn số (SĐT tô đỏ) → không phải tên
        // tên dài xuống 2 dòng đỏ liền nhau → ghép; dòng đỏ mới bắt đầu bằng "Công ty…" → công ty mới
        if (cur && prevRed && !/^(công ty|cty|xí nghiệp|cn |chi nhánh|tập đoàn)/i.test(l.t)) cur.name += ` ${l.t}`;
        else out.push((cur = { name: l.t, lines: [] }));
        prevRed = true;
        continue;
      }
      prevRed = false;
      if (cur && !/^(Recommended|Download to read)/.test(l.t)) cur.lines.push(l.t);
    }
    return out.map(build).filter((c) => c.name.length > 2);
  }
  function build({ name, lines }) {
    name = name.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
    let ind = '';
    const addrs = [];
    const phones = [];
    const emails = [];
    const webs = [];
    let pend = ''; // nhãn đứng riêng 1 dòng ("Trụ sở chính", "Nhà máy", "Chi nhánh Hà Nội:") → gắn cho địa chỉ ngay sau
    lines = lines.map((x) => x.replace(/^[-•–*·+\s]+/, '').trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i];
      if (PEND.test(t) && !/\d|,|@/.test(t) && t.replace(/:\s*$/, '').length < 35 && !/:\s*\S/.test(t)) {
        pend = t.replace(/:\s*$/, '').trim();
        continue;
      }
      for (const e of t.match(EMAIL) || []) if (!emails.includes(e.toLowerCase())) emails.push(e.toLowerCase());
      const noMail = t.replace(EMAIL, ' ');
      for (const w of noMail.match(WEB) || []) {
        const v = w.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase();
        if (!webs.includes(v) && !/scribd/.test(v)) webs.push(v);
      }
      const isAddr = ADDR.test(t) && !/^(điện thoại|đt|tel|phone|hotline|email|e-mail|fax|zalo|mobile|đường dây nóng|whatsapp|website|web\b)/i.test(t);
      if (isAddr) {
        let a = t.replace(/^[^:]{0,40}:\s*/, (m) => (LABEL.test(m) || ADDR.test(m) ? '' : m)).trim();
        // địa chỉ xuống dòng: dòng sau ngắn / dòng trước kết thúc bằng dấu phẩy → nối
        if (i + 1 < lines.length) {
          const n = lines[i + 1];
          if (!LABEL.test(n) && !PEND.test(n) && !HAS_MAIL.test(n) && !(n.match(PHONE) || []).length && n.length <= 90 && !/\.\s*$/.test(a) && (/(,|huyện|tỉnh|quận|phường|xã|thành phố|tp\.?|thị xã|thị trấn|đường|province|district)\s*$/i.test(a) || /^[^\s,]{1,15}(\s[^\s,]{1,15})?,/.test(n) || n.length < 28)) {
            a += ` ${n}`;
            i++;
          }
        }
        a = a.slice(0, 220);
        if (a && !addrs.some((x) => x.a === a)) addrs.push({ label: [pend, (t.match(/^([^:]{2,30}):/) || [])[1] || ''].filter((x) => x && !/^(địa chỉ|address|adress)$/i.test(x.trim())).join(' · '), a });
        pend = '';
        continue;
      }
      if (/^(số đkkd|mst|mã số thuế|số đăng ký)/i.test(t)) continue;
      for (const p of noMail.match(PHONE) || []) {
        const d = cleanPhone(p);
        if (d.replace(/\D/g, '').length >= 9 && !phones.includes(d)) phones.push(d);
      }
      // dòng mô tả ngành: dòng đầu tiên không phải nhãn / số / email
      if (!ind && i < 3 && !LABEL.test(t) && !(t.match(PHONE) || []).length && !HAS_MAIL.test(t) && !(t.match(WEB) || []).length && t.length > 4) ind = t;
    }
    // ưu tiên địa chỉ nhà máy (in thùng giao nhà máy) → trụ sở → cái đầu tiên
    const fac = addrs.find((x) => /nhà máy|factory|xưởng/i.test(x.label) || /^(lô|kcn|khu công nghiệp|main factory|factory|nhà máy)/i.test(x.a));
    return { name, ind, addr: (fac || addrs[0])?.a || '', addrs: addrs.map((x) => (x.label ? `${x.label}: ${x.a}` : x.a)), phones: phones.slice(0, 6), emails: emails.slice(0, 4), webs: webs.slice(0, 2), raw: lines.join('\n').slice(0, 1500) };
  }

  // ---- giao diện ----
  let host = null;
  let root = null;
  let rows = [];
  let erpIdx = null;
  const ui = { q: '', erp: '' };
  const btn = document.createElement('button');
  btn.textContent = '📋 Đọc danh sách công ty';
  btn.setAttribute('style', 'position:fixed;right:18px;bottom:18px;z-index:2147483000;padding:10px 16px;border-radius:999px;border:0;background:linear-gradient(135deg,#1d4ed8,#7c3aed);color:#fff;font:800 14px/1.2 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 10px 26px rgba(30,64,175,.4);cursor:pointer');
  const mountBtn = () => { if (document.body && !btn.isConnected) document.body.append(btn); };
  mountBtn();
  setInterval(mountBtn, 3000);
  btn.addEventListener('click', () => run().catch((e) => { btn.disabled = false; btn.textContent = `⚠ ${e.message || e} – bấm thử lại`; }));

  async function loadErp() {
    if (erpIdx) return erpIdx;
    const all = await kvGet('customersAll').catch(() => ({}));
    erpIdx = new Map();
    for (const c of Object.values(all || {})) {
      const k = c?.id && nameKey(c.name);
      if (k && k.length >= 3 && !erpIdx.has(k)) erpIdx.set(k, c);
    }
    return erpIdx;
  }
  const erpOf = (r) => (erpIdx && erpIdx.get(nameKey(r.name))) || null;

  async function run() {
    btn.disabled = true;
    const say = (t) => (btn.textContent = t);
    const miss = await loadAll(say);
    say('⏳ Đang tách công ty…');
    const got = parse();
    // bỏ trùng (cùng tên) – gộp thông tin
    const by = new Map();
    for (const r of got) {
      const k = nameKey(r.name) || r.name;
      const o = by.get(k);
      if (!o) by.set(k, r);
      else for (const f of ['phones', 'emails', 'webs', 'addrs']) for (const v of r[f]) if (!o[f].includes(v)) o[f].push(v);
    }
    rows = [...by.values()];
    await loadErp().catch(() => null);
    btn.disabled = false;
    btn.textContent = `📋 Danh sách công ty (${rows.length})`;
    open(miss, got.length - rows.length);
    // lưu cloud để xem lại / dùng sau
    const me = (await kvGet('me').catch(() => ({})))?.name || '';
    kvMerge('docCompanies', { [`scribd:${docId()}`]: { title: document.title.replace(/\s*\|\s*PDF\s*$/i, '').trim(), url: location.href.split('?')[0], at: Date.now(), by: me, rows: rows.map(({ raw, ...r }) => r) } }).catch(() => {});
  }

  const CSS = `:host{all:initial}*{box-sizing:border-box}
.ov{position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);display:flex;justify-content:center;padding:2vh 1.5vw;font:13px/1.45 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a}
.card{background:#fff;border-radius:14px;box-shadow:0 20px 50px rgba(15,23,42,.35);width:100%;max-width:1500px;display:flex;flex-direction:column;overflow:hidden}
.top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid #e2e8f0;background:#eff6ff}
.ttl{font-weight:900;color:#1e3a8a;font-size:15px}
.x{margin-left:auto;cursor:pointer;border:0;background:none;font-size:20px;color:#64748b;font-weight:900}
.b{border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:5px 10px;font:700 12.5px/1.2 inherit;cursor:pointer;color:#0f172a}
.b.on{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
input{border:1px solid #cbd5e1;border-radius:8px;padding:5px 10px;font:inherit;min-width:220px}
.body{overflow:auto;flex:1}
table{border-collapse:collapse;width:100%}
th{position:sticky;top:0;background:#f8fafc;text-align:left;font-size:12px;color:#475569;padding:6px 8px;border-bottom:1px solid #e2e8f0;z-index:1}
td{padding:6px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top;font-size:12.5px}
tr.erp td{background:#f0fdf4}
.n{color:#94a3b8;font-weight:800;font-size:11px}
.nm{font-weight:900}
.ind{color:#7c3aed;font-size:11.5px}
.mut{color:#64748b;font-size:11.5px}
.erp{display:inline-block;padding:0 6px;border-radius:6px;background:#dcfce7;border:1px solid #86efac;color:#166534;font-size:10.5px;font-weight:900;text-decoration:none;white-space:nowrap}
.ph{display:block;white-space:nowrap;color:#0f172a;text-decoration:none;font-weight:700}
.ph.mob{color:#1d4ed8}
details summary{cursor:pointer;color:#94a3b8;font-size:11px}
pre{white-space:pre-wrap;font:11px/1.4 inherit;color:#475569;margin:4px 0 0}
a{color:#1d4ed8}`;
  const isMob = (p) => /^0[35789]\d{8}$/.test(p);
  function filtered() {
    const q = un(ui.q).trim();
    return rows.filter((r) => {
      const e = erpOf(r);
      if (ui.erp === 'in' && !e) return false;
      if (ui.erp === 'out' && e) return false;
      if (q && !un(`${r.name} ${r.ind} ${r.addrs.join(' ')} ${r.phones.join(' ')} ${r.emails.join(' ')}`).includes(q)) return false;
      return true;
    });
  }
  function draw(note = '') {
    if (!root) return;
    const list = filtered();
    const nErp = rows.filter(erpOf).length;
    const body = list.map((r, i) => {
      const e = erpOf(r);
      return `<tr class="${e ? 'erp' : ''}"><td class="n">${i + 1}</td>
<td><div class="nm">${esc(r.name)}</div>${r.ind ? `<div class="ind">${esc(r.ind)}</div>` : ''}${e ? `<a class="erp" href="${ERP}/khach-hang/view/${e.id}?dgNoPanel=1" target="_blank" rel="noopener" title="Khách ERP: ${esc(e.name)}${e.staff?.name ? ` · NVKD ${esc(e.staff.name)}` : ''}">✅ ERP${e.code ? ` · ${esc(e.code)}` : ''}${e.staff?.name ? ` · ${esc(e.staff.name)}` : ''}</a>` : ''}</td>
<td>${r.addrs.map((a) => `<div>${esc(a)}</div>`).join('') || '<span class="mut">—</span>'}</td>
<td>${r.phones.map((p) => `<a class="ph${isMob(p) ? ' mob' : ''}" href="tel:${esc(p)}" title="${isMob(p) ? 'Di động' : 'Số bàn'}">${isMob(p) ? '📱' : '☎️'} ${esc(p)}</a>`).join('') || '<span class="mut">—</span>'}</td>
<td>${r.emails.map((m) => `<div><a href="mailto:${esc(m)}">${esc(m)}</a></div>`).join('')}${r.webs.map((w) => `<div><a href="https://${esc(w)}" target="_blank" rel="noopener">${esc(w)}</a></div>`).join('')}</td>
<td><details><summary>chữ gốc</summary><pre>${esc(r.raw)}</pre></details></td></tr>`;
    }).join('');
    root.innerHTML = `<style>${CSS}</style><div class="ov" data-k="bg"><div class="card">
<div class="top"><span class="ttl">📋 ${esc(document.title.replace(/\s*\|\s*PDF\s*$/i, ''))} · ${rows.length} công ty</span>
<input data-k="q" placeholder="🔎 Tìm tên, ngành, địa chỉ, SĐT…" value="${esc(ui.q)}">
<button class="b ${ui.erp === '' ? 'on' : ''}" data-k="erp" data-v="">Tất cả</button><button class="b ${ui.erp === 'out' ? 'on' : ''}" data-k="erp" data-v="out">Chưa có ERP (${rows.length - nErp})</button><button class="b ${ui.erp === 'in' ? 'on' : ''}" data-k="erp" data-v="in">✅ Đã có ERP (${nErp})</button>
<button class="b" data-k="copy" title="Chép bảng đang lọc – dán thẳng vào Excel / Google Sheets">📋 Chép</button><button class="b" data-k="csv">📄 CSV</button><button class="b" data-k="pdf">🖨 In PDF</button>
<button class="x" data-k="x" title="Đóng">✕</button></div>
${note ? `<div class="mut" style="padding:6px 14px;background:#fffbeb;color:#92400e">${note}</div>` : ''}
<div class="body"><table><thead><tr><th>#</th><th>Công ty</th><th>Địa chỉ</th><th>SĐT</th><th>Email / Web</th><th></th></tr></thead><tbody>${body || '<tr><td colspan="6" class="mut">Không có công ty nào.</td></tr>'}</tbody></table></div></div></div>`;
  }
  function table() {
    const head = ['STT', 'Công ty', 'Ngành', 'Địa chỉ', 'SĐT', 'Email', 'Website', 'ERP', 'NVKD'];
    return [head, ...filtered().map((r, i) => {
      const e = erpOf(r);
      return [i + 1, r.name, r.ind, r.addrs.join(' | '), r.phones.join(' / '), r.emails.join(' / '), r.webs.join(' / '), e ? e.code || 'Có' : '', e?.staff?.name || ''];
    })];
  }
  function open(miss, dup) {
    if (!host) {
      host = document.createElement('div');
      root = host.attachShadow({ mode: 'open' });
      root.addEventListener('click', onClick);
      root.addEventListener('input', (e) => {
        if (e.target.dataset.k !== 'q') return;
        ui.q = e.target.value;
        const pos = e.target.selectionStart;
        draw();
        const inp = root.querySelector('input[data-k="q"]');
        inp.focus();
        inp.setSelectionRange(pos, pos);
      });
    }
    document.body.append(host);
    const notes = [];
    if (miss) notes.push(`⚠ ${miss} trang chưa nạp được chữ – cuộn tài liệu rồi bấm đọc lại.`);
    if (dup) notes.push(`Đã gộp ${dup} công ty bị lặp tên.`);
    notes.push('Tên công ty lấy theo dòng chữ đỏ trong tài liệu; bấm “chữ gốc” để xem nguyên văn nếu thiếu thông tin. Đã lưu lên cloud.');
    draw(notes.join(' '));
  }
  async function onClick(e) {
    const t = e.target.closest('[data-k]');
    if (!t) return;
    const k = t.dataset.k;
    if (k === 'bg' && e.target !== t) return;
    if (k === 'x' || k === 'bg') return host.remove();
    if (k === 'erp') { ui.erp = t.dataset.v; return draw(); }
    if (k === 'copy') {
      const tsv = table().map((r) => r.map((c) => String(c ?? '').replace(/[\t\n]+/g, ' ')).join('\t')).join('\n');
      await navigator.clipboard.writeText(tsv).then(() => { t.textContent = '✅ Đã chép'; }, () => { t.textContent = '⚠ Không chép được'; });
      return setTimeout(() => (t.textContent = '📋 Chép'), 1800);
    }
    if (k === 'csv') {
      const csv = table().map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `${document.title.replace(/\s*\|\s*PDF\s*$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'cong-ty'}.csv`;
      a.click();
      return setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    if (k === 'pdf') {
      if (typeof dgCompanyPdf !== 'function') return alert('Chưa nạp được bộ in PDF – F5 rồi thử lại.');
      dgCompanyPdf({
        title: `Danh sách công ty – ${document.title.replace(/\s*\|\s*PDF\s*$/i, '')}`,
        rows: filtered().map((r) => {
          const e = erpOf(r);
          return { name: e?.name || r.name, ind: r.ind, addr: r.addr, phone: r.phones.join(' / '), kcn: '', erp: e ? { id: e.id, code: e.code, staffName: e.staff?.name || '' } : null };
        }),
        erpHost: ERP,
        group: false,
      });
    }
  }
})();
