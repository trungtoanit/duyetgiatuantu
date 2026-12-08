// 🌐 Trang web "Danh sách công ty" (GitHub Pages /web/) – chạy NGUYÊN bảng 📋 Danh sách công ty của extension
// (scripts/maps/maps-tab.js) ngoài Google Maps: trang này giả lập phần "extension" (chrome.runtime.sendMessage)
// → đọc / ghi dữ liệu Supabase (dg_items) bằng tài khoản admin cấp. Bảng bên Google Maps thêm tính năng gì thì web có ngay.
// Đăng nhập + 👥 Tài khoản (admin) ở thanh trên cùng. Quyền: viewer chỉ xem · editor xem + sửa · admin + quản lý tài khoản.
(() => {
  const CFG = window.DG_WEB || {};
  const app = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const loginToEmail = (s) => {
    const v = String(s || '').trim().toLowerCase();
    return v.includes('@') ? v : `${v}@tuantu.local`;
  };
  const showLogin = (e) => String(e || '').replace(/@tuantu\.local$/, '');
  const ROLE_TXT = { viewer: '👁 Chỉ xem', editor: '✏️ Xem + sửa', admin: '🛡 Admin' };

  if (!CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase) {
    app.innerHTML = `<div class="wrap"><div class="card login"><h1>⚙️ Chưa cấu hình</h1><div class="muted">${!window.supabase ? 'Không tải được thư viện Supabase (kiểm tra mạng).' : 'Điền supabaseUrl + supabaseKey trong file <code>web/config.js</code> trên GitHub.'}</div></div></div>`;
    return;
  }
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'dgWebAuth' } });
  const S = { user: null, role: null, tab: 'list', view: 'all' };
  try { S.view = localStorage.getItem('dgWeb:view') || 'all'; } catch {}
  const canEdit = () => S.role === 'admin' || S.role === 'editor';
  const who = () => S.name || S.user?.user_metadata?.name || showLogin(S.user?.email);
  // 🕘 ghi nhật ký thao tác trình duyệt (thay đổi dữ liệu thì máy chủ tự ghi)
  const logAdd = (action, id = null, name = null, detail = null) => sb.rpc('dg_web_log_add', { p_action: action, p_target_id: id, p_target_name: name, p_detail: detail }).then(() => {}, () => {});
  const isPage = (v) => v === 'history' || v === 'log' || v === 'dash'; // trang riêng (ẩn bảng công ty)

  // ---------- đăng nhập ----------
  function loginView(msg = '') {
    document.getElementById('dg-maps-tab')?.style.setProperty('display', 'none');
    app.innerHTML = `<div class="wrap"><form class="card login" id="lf">
<h1>📍 Danh sách công ty</h1><div class="muted">Công ty Cổ phần Bao bì Giấy Tuấn Tú – tài khoản do admin cấp.</div>
<label>Tên đăng nhập / email<input name="u" autocomplete="username" required autofocus></label>
<label>Mật khẩu<input name="p" type="password" autocomplete="current-password" required></label>
<div style="margin-top:14px"><button class="btn pri" style="width:100%;padding:8px">Đăng nhập</button></div>
<div class="err" id="le">${esc(msg)}</div></form></div>`;
    document.getElementById('lf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = f.querySelector('button');
      btn.disabled = true;
      btn.textContent = '⏳ Đang đăng nhập…';
      const { error } = await sb.auth.signInWithPassword({ email: loginToEmail(f.u.value), password: f.p.value });
      if (error) {
        btn.disabled = false;
        btn.textContent = 'Đăng nhập';
        document.getElementById('le').textContent = /invalid/i.test(error.message) ? 'Sai tên đăng nhập hoặc mật khẩu.' : error.message;
        return;
      }
      await start();
      logAdd('đăng nhập');
    });
  }
  async function start() {
    const { data } = await sb.auth.getSession();
    if (!data.session) return loginView();
    S.user = data.session.user;
    const { data: role, error } = await sb.rpc('dg_web_role');
    if (error) return loginView(`Lỗi kiểm tra quyền: ${error.message}`);
    if (!role) {
      await sb.auth.signOut();
      return loginView('Tài khoản này chưa được cấp quyền xem. Liên hệ admin.');
    }
    S.role = role;
    if (role === 'admin') count60();
    else if (S.view === 'log' || S.view === 'dash') S.view = 'all';
    if (role === 'admin') sb.rpc('dg_web_list').then(({ data }) => { users = data || users; render(); }, () => {});
    const meInfo = (await sb.rpc('dg_web_me')).data || {};
    S.tenant = meInfo.tenant || (await sb.rpc('dg_web_tenant')).data || 'tuantu';
    S.name = meInfo.name || '';
    render();
    mountMapsTab();
    pull('docCompanies').then(render, () => {}); // 🥤 tab danh sách công ty từ tài liệu (Scribd…)
  }

  // ---------- dữ liệu Supabase: lưu IndexedDB trên máy, mỗi lần chỉ kéo phần thay đổi (updated_at) ----------
  const idb = () => new Promise((ok, bad) => {
    const r = indexedDB.open('dgWeb', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  const idbGet = async (k) => {
    const db = await idb();
    return new Promise((ok) => {
      const q = db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => ok(q.result || null);
      q.onerror = () => ok(null);
    });
  };
  const idbSet = async (k, v) => {
    const db = await idb();
    return new Promise((ok) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = ok;
      tx.onerror = ok;
    });
  };
  const store = {}; // ns → { items, cursor }
  const pulling = {};
  function pull(ns) {
    if (!pulling[ns]) pulling[ns] = doPull(ns).finally(() => delete pulling[ns]);
    return pulling[ns];
  }
  async function doPull(ns) {
    const k = `${ns}:${S.user.email}`;
    if (!store[ns]) store[ns] = (await idbGet(k).catch(() => null)) || { items: {}, cursor: '1970-01-01T00:00:00Z' };
    const st = store[ns];
    for (let page = 0; page < 200; page++) {
      const { data, error } = await sb.from('dg_items').select('id,data,updated_at').eq('ns', ns).gt('updated_at', st.cursor).order('updated_at', { ascending: true }).limit(1000);
      if (error) throw new Error(error.message);
      for (const r of data) st.items[r.id] = r.data;
      if (data.length) st.cursor = data[data.length - 1].updated_at;
      status(`⏳ Đang tải ${ns === 'mapsPlaces' ? 'công ty' : ns === 'docCompanies' ? 'danh sách tài liệu' : 'khách ERP'}… ${Object.keys(st.items).length.toLocaleString('vi-VN')}`);
      if (data.length < 1000) break;
    }
    status('');
    if (ns === 'mapsPlaces' && S.tab === 'list') {
      const side = document.querySelector('nav.side');
      if (side) side.outerHTML = sideHtml();
      setTimeout(decorate, 50);
    }
    idbSet(k, st).catch(() => {});
    return st.items;
  }
  let saveT = 0;
  async function savePlaces(patch) {
    if (!canEdit()) throw new Error('Tài khoản của bạn chỉ có quyền xem – không sửa được.');
    const rows = Object.entries(patch).filter(([, v]) => v != null).map(([id, data]) => ({ tenant: S.tenant, ns: 'mapsPlaces', id: String(id), data }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await sb.from('dg_items').upsert(rows.slice(i, i + 200), { onConflict: 'tenant,ns,id' }); // khoá chính (tenant, ns, id)
      if (error) throw new Error(`Không lưu được: ${error.message}`);
    }
    if (store.mapsPlaces) {
      Object.assign(store.mapsPlaces.items, patch);
      clearTimeout(saveT);
      saveT = setTimeout(() => idbSet(`mapsPlaces:${S.user.email}`, store.mapsPlaces).catch(() => {}), 1000);
    }
  }
  const lsGet = (k) => {
    try { return JSON.parse(localStorage.getItem(`dgWeb:${k}`) || 'null'); } catch { return null; }
  };
  const lsSet = (k, v) => {
    try { localStorage.setItem(`dgWeb:${k}`, JSON.stringify(v)); } catch {}
  };

  // ---------- giả lập extension cho maps-tab.js ----------
  // 🧾 Chuẩn hoá MST: trên web không có script chọn kết quả Google / tab masothue của extension
  // → mở Google như cũ rồi hỏi MST (+ tên chuẩn) bằng ô nhập, trả về đúng dạng extension trả.
  const mst = { pick: null, jobs: {} };
  function mstAsk(v) {
    setTimeout(() => {
      const m = (prompt(`🧾 MST của “${v.name}”\n(xem trên trang Google vừa mở – 10 số, chi nhánh: 10 số-3 số):`) || '').replace(/[^\d-]/g, '');
      if (!m) {
        mst.pick = { ...v, status: 'cancel', at: -1 };
        return;
      }
      const nm = prompt('Tên chuẩn của công ty (theo masothue / kết quả Google) – để trống nếu chưa biết:') || '';
      mst.pick = { ...v, status: 'done', mst: m, pickName: nm.trim() };
    }, 600);
  }
  const services = {
    'kv.get': async ({ key }) => {
      if (key === 'mapsPlaces') return viewOf(await pull(key));
      if (key === 'customersAll') return pull(key);
      if (key === 'me') return { name: who() };
      if (key === 'mstPick') return mst.pick;
      if (key === 'mstJobs') return mst.jobs;
      if (key === 'mstAlive') return { at: Date.now() };
      const v = lsGet(key) || {};
      // 📍 trang web: bảng mặc định sắp Gần → xa (1 lần cho mỗi người; đổi lại trong ô sắp xếp thì giữ lựa chọn đó)
      if (key === 'mapsTabUi') {
        const k = who().normalize('NFC').trim().toLowerCase() || 'me';
        if (!lsGet(`nearDefault:${k}`)) {
          v[k] = { ...(v[k] || {}), sort: 'near', page: 0 };
          lsSet(key, v);
          lsSet(`nearDefault:${k}`, 1);
        }
      }
      return v;
    },
    'kv.merge': async ({ key, patch }) => {
      if (key === 'mapsPlaces') return savePlaces(patch);
      if (key === 'customersAll') throw new Error('Trang web không sửa khách ERP.');
      lsSet(key, { ...(lsGet(key) || {}), ...patch });
    },
    'kv.set': async ({ key, value }) => {
      if (key === 'mstPick') {
        mst.pick = value;
        if (value?.status === 'pending') mstAsk(value);
        return;
      }
      if (key === 'mstJobs') {
        // không có tab masothue → trả ngay kết quả theo tên vừa nhập (nếu có)
        for (const [jid, j] of Object.entries(value || {})) {
          if (j?.status !== 'pending') continue;
          const nm = mst.pick?.status === 'done' && String(mst.pick.mst).replace(/\D/g, '') === String(j.q).replace(/\D/g, '') ? mst.pick.pickName : '';
          value[jid] = { ...j, status: 'done', list: nm ? [{ mst: j.q, name: nm.toUpperCase(), addr: '' }] : [] };
        }
        mst.jobs = value;
        return;
      }
      lsSet(key, value);
    },
    'sync.all': async () => {
      await Promise.all([pull('mapsPlaces'), pull('customersAll')]);
      return true;
    },
    // gọi HTTP (quét SĐT trên website công ty): trình duyệt chặn CORS phần lớn trang → coi như không đọc được
    http: async ({ url, method = 'GET', headers = {}, body }) => {
      try {
        const r = await fetch(url, { method, headers, body });
        return { status: r.status, ok: r.ok, text: await r.text() };
      } catch {
        return { status: 0, ok: false, text: '' };
      }
    },
  };
  window.chrome = window.chrome || {};
  window.chrome.runtime = {
    lastError: null,
    sendMessage(msg, cb) {
      const f = services[msg?.type];
      Promise.resolve(f ? f(msg) : Promise.reject(new Error(`Trang web chưa hỗ trợ: ${msg?.type}`)))
        .then((result) => cb?.({ result }))
        .catch((e) => cb?.({ error: String(e.message || e) }));
    },
  };

  // ---------- 📞 Telesale: mỗi người nhận khách để gọi (c.tele = { by, byName, at, calls: [{ at, by, byName, note }] }) ----------
  // Thanh trái: Tất cả / Khách của tôi / Khách chưa gọi → trang web đưa cho bảng đúng phần công ty đó (bảng vẫn lọc / tìm như thường).
  const me = () => S.user?.email || '';
  const endToday = () => new Date(new Date().setHours(23, 59, 59, 999)).getTime();
  const VIEWS = [
    ['all', '📋 Tất cả', () => true],
    ['mine', '👤 Khách của tôi', (c) => c?.tele?.by === me()],
    ['uncalled', '📞 Khách chưa gọi', (c) => !c?.tele?.calls?.length && (!c?.tele?.by || c.tele.by === me())],
    ['callback', '⏰ Cần gọi lại', (c) => c?.tele?.by === me() && c.tele.next && c.tele.next <= endToday()],
  ];
  // Kết quả mỗi lần gọi
  const RESULTS = [
    ['noans', '📵 Không nghe máy', '#64748b'],
    ['busy', '⛔ Thuê bao / sai số', '#94a3b8'],
    ['callback', '⏰ Hẹn gọi lại', '#b45309'],
    ['interest', '👍 Quan tâm', '#15803d'],
    ['quote', '📄 Gửi báo giá', '#1d4ed8'],
    ['sample', '📦 Gửi mẫu / khảo sát', '#7c3aed'],
    ['win', '🎉 Chốt đơn', '#16a34a'],
    ['noneed', '👎 Không có nhu cầu', '#b91c1c'],
    ['hassup', '🏭 Đã có nhà cung cấp', '#9a3412'],
    ['other', '📝 Khác', '#475569'],
  ];
  const resOf = (k) => RESULTS.find((x) => x[0] === k) || null;
  const resTag = (k) => {
    const x = resOf(k);
    return x ? `<span style="display:inline-block;padding:0 6px;border-radius:6px;border:1px solid ${x[2]}55;background:${x[2]}14;color:${x[2]};font-weight:800;white-space:nowrap">${x[1]}</span>` : '';
  };
  function viewOf(items) {
    if (S.view.startsWith('by:')) {
      const em = S.view.slice(3);
      return Object.fromEntries(Object.entries(items).filter(([, c]) => c?.tele?.by === em));
    }
    const f = VIEWS.find((v) => v[0] === S.view)?.[2];
    if (!f || S.view === 'all') return items;
    return Object.fromEntries(Object.entries(items).filter(([, c]) => f(c)));
  }
  const fmtT = (t) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');
  // ⏱ thời gian đã qua: vừa xong · 5 phút trước · 2 giờ trước · hôm qua 14:30 · 3 ngày trước · 12/11 (rê chuột xem giờ đầy đủ; tự cập nhật mỗi phút)
  function agoText(t) {
    const ms = typeof t === 'number' ? t : Date.parse(t);
    if (!ms) return '';
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return 'vừa xong';
    if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
    const d0 = new Date().setHours(0, 0, 0, 0);
    const hm = new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    if (ms >= d0) return `${Math.floor(s / 3600)} giờ trước`;
    if (ms >= d0 - 864e5) return `hôm qua ${hm}`;
    const days = Math.ceil((d0 - ms) / 864e5);
    if (days <= 7) return `${days} ngày trước`;
    return new Date(ms).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) + ` ${hm}`;
  }
  const ago = (t) => {
    const ms = typeof t === 'number' ? t : Date.parse(t);
    return ms ? `<span data-ago="${ms}" title="${esc(new Date(ms).toLocaleString('vi-VN'))}">${agoText(ms)}</span>` : '';
  };
  setInterval(() => {
    const roots = [document, document.getElementById('dg-maps-tab')?.shadowRoot].filter(Boolean);
    for (const rt of roots) for (const el of rt.querySelectorAll('[data-ago]')) el.textContent = agoText(Number(el.dataset.ago));
  }, 60e3);
  function teleHtml(c) {
    const t = c?.tele || {};
    const mine = t.by && t.by === me();
    const ed = !!S.role; // telesale: mọi tài khoản
    const b = 'cursor:pointer;border:1px solid #cbd5e1;background:#fff;border-radius:7px;padding:1px 7px;font:inherit;font-size:11.5px;font-weight:800;margin:2px 4px 0 0';
    const calls = t.calls || [];
    const last = calls[calls.length - 1];
    let h = '';
    if (!t.by) h += ed ? `<button data-tele="claim" data-id="${esc(c.id)}" style="${b};border-color:#93c5fd;background:#eff6ff;color:#1d4ed8">📞 Nhận gọi</button>` : '<span style="color:#94a3b8">chưa ai nhận</span>';
    else if (mine) h += `<span style="display:inline-block;padding:0 6px;border-radius:6px;background:#dbeafe;color:#1e40af;font-weight:900">👤 Khách của tôi</span> ${ed ? `<button data-tele="call" data-id="${esc(c.id)}" style="${b};border-color:#86efac;background:#f0fdf4;color:#166534">☎ Ghi cuộc gọi</button><button data-tele="drop" data-id="${esc(c.id)}" style="${b};color:#64748b">↩ Trả khách</button>` : ''}`;
    else h += `<span style="display:inline-block;padding:0 6px;border-radius:6px;background:#f1f5f9;color:#475569;font-weight:800">👤 ${esc(t.byName || showLogin(t.by))} đang gọi</span>${S.role === 'admin' ? ` <button data-tele="drop" data-id="${esc(c.id)}" style="${b};color:#b91c1c;border-color:#fecaca">↩ Thu hồi</button>` : ''}`;
    if (last) h += `<div data-tele="call" data-id="${esc(c.id)}" style="cursor:pointer;color:#475569;margin-top:2px" title="Xem lịch sử cuộc gọi">📜 ${calls.length} lần gọi · ${ago(last.at)} ${resTag(last.res)}${last.note ? ` <span style="color:#64748b">${esc(last.note.slice(0, 60))}</span>` : ''}${t.next && t.by ? ` <b style="color:${t.next <= endToday() ? '#b91c1c' : '#b45309'}">⏰ ${esc(fmtT(t.next))}</b>` : ''}</div>`;
    return `<div data-tele-box="${esc(c.id)}" style="margin-top:3px;font-size:11.5px;line-height:1.5">${h}</div>`;
  }
  // gắn ô telesale vào cột tên mỗi dòng của bảng (bảng vẽ lại thì gắn lại)
  let decoT = 0;
  function decorate(force = false) {
    const root = document.getElementById('dg-maps-tab')?.shadowRoot;
    const items = store.mapsPlaces?.items;
    if (!root || !items) return;
    // 📞 mục Telesale trong khung chi tiết công ty (cột trái, trước mục Hình ảnh)
    const dm = root.querySelector('[data-mp-modal] [data-mp="reviews"][data-id]');
    if (dm) {
      const id = dm.dataset.id;
      const old = root.querySelector('[data-cb-scope]');
      if (force || !old || old.dataset.cbScope !== id) {
        if (CB.id !== id) {
          CB.id = id;
          CB.res = '';
          CB.form = {};
          CB.msg = '';
        }
        const html = callPanelHtml(id);
        if (old) old.outerHTML = html;
        else {
          const ph = root.querySelector('[data-mp-modal] [data-mp-photos]')?.parentElement;
          if (ph) ph.insertAdjacentHTML('beforebegin', html);
        }
      }
    }
    for (const el of root.querySelectorAll('tr b[data-mp="detail"][data-id]')) {
      const td = el.closest('td');
      const c = items[el.dataset.id];
      if (!td || !c) continue;
      const html = teleHtml(c);
      const old = td.querySelector('[data-tele-box]');
      if (old?.outerHTML === html) continue;
      if (old) old.outerHTML = html;
      else td.insertAdjacentHTML('beforeend', html);
    }
  }
  function watchTable() {
    const host = document.getElementById('dg-maps-tab');
    const root = host?.shadowRoot;
    if (!root || root.__tele) return;
    root.__tele = 1;
    new MutationObserver(() => {
      clearTimeout(decoT);
      decoT = setTimeout(decorate, 30);
    }).observe(root, { childList: true, subtree: true });
    root.addEventListener('click', teleClick, true);
    root.addEventListener('input', cbInput, true);
    decorate();
  }
  // 📞 nhận / trả / ghi cuộc gọi: qua hàm dg_web_tele trên máy chủ (mọi tài khoản dùng được, kiểm tra người nhận trước)
  async function teleRpc(id, action, call = null) {
    const { data, error } = await sb.rpc('dg_web_tele', { p_id: String(id), p_action: action, p_name: who(), p_call: call });
    if (error) throw new Error(error.message);
    const items = store.mapsPlaces.items;
    // bảng đang giữ đúng object trong kho → cập nhật tại chỗ (bảng lưu lần sau không ghi đè mất phần telesale)
    if (items[id]) Object.assign(items[id], { tele: data?.tele });
    else items[id] = data;
    return data;
  }
  async function teleAct(k, id) {
    if (k === 'call') return openCall(id);
    const t = store.mapsPlaces.items[id]?.tele || {};
    if (k === 'drop' && !confirm(t.by === me() ? 'Trả khách này (người khác nhận gọi được)?' : `Thu hồi khách của ${t.byName || showLogin(t.by)}?`)) return;
    try {
      await teleRpc(id, k);
    } finally {
      if (CB.id === id) redrawCall();
      decorate();
      render();
    }
  }
  function setView(v) {
    const was = S.view;
    S.view = v;
    try { localStorage.setItem('dgWeb:view', v); } catch {}
    render();
    if (isPage(v)) {
      if (v === 'log') loadLog();
      return hideMaps();
    }
    mountMapsTab();
    // bảo bảng tải lại (đọc lại phần công ty của mục vừa chọn)
    if (was !== v) document.getElementById('dg-maps-tab')?.shadowRoot?.querySelector('[data-mp="reload"]')?.click();
  }

  // ---------- ☎ Telesale trong khung chi tiết công ty (bấm tên / ☎ Ghi cuộc gọi): nhận khách, ghi kết quả từng lần gọi, lịch sử ----------
  // Trang 📜 Lịch sử cuộc gọi (bảng công ty đang ẩn) thì mở cùng nội dung trong 1 khung riêng.
  const CB = { id: null, res: '', form: {}, box: false };
  function phonesOf(c) {
    const out = [];
    const add = (p) => {
      let d = String(p || '').replace(/\D/g, '');
      if (d.startsWith('84')) d = `0${d.slice(2)}`;
      if (d && !out.includes(d)) out.push(d);
    };
    add(c.phone);
    (c.webPhones || []).forEach((x) => add(x.p));
    return out;
  }
  const phoneLink = (d) => /^0[35789]\d{8}$/.test(d)
    ? `<a href="tel:${d}" style="font-weight:900;color:#15803d;text-decoration:none">📱 ${d}</a> <a href="${/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? `https://zalo.me/${d}" target="_blank` : `zalo://conversation?phone=84${d.slice(1)}`}" style="font-size:11px;color:#0068ff;font-weight:800">Zalo ↗</a>`
    : `<a href="tel:${d}" style="font-weight:800;color:#475569;text-decoration:none">☎ ${d}</a>`;
  // mở khung chi tiết của bảng (có mục 📞 Telesale) – bảng đang ẩn thì mở khung riêng
  function openCall(id, fresh) {
    const items = store.mapsPlaces.items;
    if (fresh && items[id]) Object.assign(items[id], { tele: fresh.tele });
    if (CB.id !== id) {
      CB.res = '';
      CB.form = {};
    }
    CB.id = id;
    const root = document.getElementById('dg-maps-tab')?.shadowRoot;
    const nameEl = !isPage(S.view) && root?.querySelector(`b[data-mp="detail"][data-id="${CSS.escape(id)}"]`);
    if (nameEl) {
      CB.box = false;
      nameEl.click();
      setTimeout(() => decorate(true), 80);
      return;
    }
    CB.box = true;
    drawBox();
  }
  const fieldStyle = 'font:inherit;font-size:12.5px;padding:5px 7px;border-radius:7px;border:1px solid #cbd5e1;background:#fff;width:100%;box-sizing:border-box';
  function callPanelHtml(id) {
    const c = store.mapsPlaces?.items[id];
    if (!c) return '';
    const t = c.tele || {};
    const calls = [...(t.calls || [])].reverse();
    const other = t.by && t.by !== me();
    const can = !!S.role && (!other || S.role === 'admin');
    const btn = 'cursor:pointer;border:1px solid #cbd5e1;background:#fff;border-radius:7px;padding:2px 8px;font:inherit;font-size:12px;font-weight:800';
    const f = CB.id === id ? CB.form : {};
    const res = CB.id === id ? CB.res : '';
    return `<div data-cb-scope="${esc(id)}" style="margin-top:12px;padding:10px;border:2px solid #bfdbfe;border-radius:10px;background:#f8fbff">
<div style="font-size:11px;font-weight:900;letter-spacing:.06em;color:#1d4ed8;text-transform:uppercase;margin-bottom:4px">📞 Telesale</div>
<div style="font-size:12.5px;margin-bottom:6px">${t.by ? `👤 ${other ? `<b>${esc(t.byName || showLogin(t.by))}</b> đang gọi khách này` : '<b style="color:#1e40af">Khách của tôi</b>'} <span style="color:#64748b">(nhận ${ago(t.at)})</span>` : '<span style="color:#64748b">Chưa ai nhận</span>'}
${!t.by && S.role ? ` <button data-tele="claim" data-id="${esc(id)}" style="${btn};border-color:#93c5fd;background:#eff6ff;color:#1d4ed8">📞 Nhận gọi</button>` : ''}${t.by && (t.by === me() || S.role === 'admin') ? ` <button data-tele="drop" data-id="${esc(id)}" style="${btn};color:#64748b">↩ ${t.by === me() ? 'Trả khách' : 'Thu hồi'}</button>` : ''}
${t.next && t.by ? `<div style="margin-top:3px;font-weight:800;color:${t.next <= endToday() ? '#b91c1c' : '#b45309'}">⏰ Hẹn gọi lại: ${esc(fmtT(t.next))}</div>` : ''}</div>
${can ? `<div style="font-weight:800;font-size:12.5px;margin-bottom:4px">Kết quả lần gọi này</div>
<div style="display:flex;flex-wrap:wrap;gap:5px">${RESULTS.map(([k, l, col]) => `<button data-cb="res" data-r="${k}" style="${btn};${res === k ? `background:${col};border-color:${col};color:#fff` : `color:${col};border-color:${col}66`}">${l}</button>`).join('')}</div>
<label style="display:block;margin-top:6px;font-size:12px;color:#64748b">Người nghe máy<input data-cbf="who" value="${esc(f.who || '')}" placeholder="vd. chị Lan – thu mua" style="${fieldStyle}"></label>
<label style="display:block;margin-top:6px;font-size:12px;color:#64748b">⏰ Hẹn gọi lại lúc${res === 'callback' ? ' <b style="color:#b91c1c">*</b>' : ''}<input data-cbf="next" type="datetime-local" value="${esc(f.next || '')}" style="${fieldStyle}"></label>
<label style="display:block;margin-top:6px;font-size:12px;color:#64748b">Ghi chú<textarea data-cbf="note" rows="3" placeholder="Nội dung trao đổi: nhu cầu thùng, số lượng, giá, hẹn gửi mẫu…" style="${fieldStyle}">${esc(f.note || '')}</textarea></label>
<div style="margin-top:6px;display:flex;gap:8px;align-items:center"><button data-cb="save" style="${btn};background:#2563eb;border-color:#2563eb;color:#fff;padding:5px 14px">💾 Lưu cuộc gọi</button><span data-cb-msg style="font-size:12px;color:#b91c1c">${esc(CB.id === id ? CB.msg || '' : '')}</span></div>
${!t.by ? '<div style="font-size:11px;color:#94a3b8;margin-top:3px">Lưu cuộc gọi là tự nhận khách này.</div>' : ''}` : `<div style="font-size:12px;color:#94a3b8">${other ? 'Khách của người khác – chỉ xem lịch sử.' : 'Tài khoản chỉ xem – không ghi cuộc gọi được.'}</div>`}
<div style="font-weight:900;font-size:12.5px;margin:10px 0 4px">📜 Lịch sử cuộc gọi (${calls.length})</div>
${calls.length ? calls.map((x) => `<div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:12px"><div><b>${ago(x.at)}</b> · ${esc(x.byName || showLogin(x.by))} ${resTag(x.res)}</div>${x.contact ? `<div style="color:#475569">👤 ${esc(x.contact)}</div>` : ''}${x.note ? `<div style="white-space:pre-wrap">${esc(x.note)}</div>` : ''}${x.next ? `<div style="color:#b45309">⏰ hẹn ${esc(fmtT(x.next))}</div>` : ''}</div>`).join('') : '<div style="font-size:12px;color:#94a3b8">Chưa gọi lần nào.</div>'}
</div>`;
  }
  // khung riêng (trang 📜 Lịch sử cuộc gọi)
  function drawBox() {
    let box = document.getElementById('dg-call');
    if (!CB.box || !CB.id) return box?.remove();
    const c = store.mapsPlaces.items[CB.id];
    if (!c) return;
    if (!box) {
      box = document.createElement('div');
      box.id = 'dg-call';
      document.body.append(box);
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-cbclose]')) {
          e.preventDefault();
          CB.box = false;
          CB.id = null;
          return drawBox();
        }
        teleClick(e);
      });
      box.addEventListener('input', cbInput);
    }
    box.innerHTML = `<div class="cb-bg" data-cbclose></div><div class="cb card">
<div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1"><b style="font-size:16px;color:#1e3a8a">${esc((c.legalName || c.name || '').toLocaleUpperCase('vi'))}</b>
<div class="muted">${esc(c.legalAddr || c.addr || '')}${c.kcn ? ` · 🏭 ${esc(c.kcn)}` : ''}${c.ind ? ` · ${esc(c.ind)}` : ''}</div>
<div style="margin-top:6px;display:flex;gap:12px;flex-wrap:wrap">${phonesOf(c).map(phoneLink).join('') || '<span class="muted">Chưa có SĐT</span>'}</div></div>
<a href="#" data-cbclose style="font-size:20px;text-decoration:none;color:#64748b;font-weight:900">✕</a></div>${callPanelHtml(CB.id)}</div>`;
  }
  // vẽ lại mục Telesale ở nơi đang mở (khung chi tiết của bảng hoặc khung riêng)
  function redrawCall() {
    if (CB.box) return drawBox();
    decorate(true);
  }
  function cbInput(e) {
    const k = e.target.dataset?.cbf;
    if (!k) return;
    const id = e.target.closest('[data-cb-scope]')?.dataset.cbScope;
    if (CB.id !== id) {
      CB.id = id;
      CB.res = '';
      CB.form = {};
    }
    CB.form[k] = e.target.value;
  }
  // bấm trong mục Telesale / ô telesale ở dòng bảng
  const seen = {};
  function teleClick(e) {
    // 🕘 nhật ký: xem chi tiết công ty (1 lần / 10 phút / công ty), in PDF, tải lại dữ liệu
    const mp = e.target.closest?.('[data-mp]');
    if (mp) {
      const k = mp.dataset.mp;
      const c = mp.dataset.id && store.mapsPlaces?.items[mp.dataset.id];
      if (k === 'detail' && c && Date.now() - (seen[c.id] || 0) > 6e5) {
        seen[c.id] = Date.now();
        logAdd('xem công ty', String(c.id), c.legalName || c.name);
      } else if (k === 'pdf') logAdd('in PDF', null, null, { title: (mp.textContent || '').trim() });
      else if (k === 'reload' && e.isTrusted) logAdd('tải lại dữ liệu');
    }
    const t = e.target.closest?.('[data-tele],[data-cb]');
    if (!t) return false;
    e.preventDefault();
    e.stopPropagation();
    if (t.dataset.tele) {
      teleAct(t.dataset.tele, t.dataset.id).catch((err) => alert(err.message || err));
      return true;
    }
    const id = t.closest('[data-cb-scope]')?.dataset.cbScope;
    if (!id) return true;
    if (CB.id !== id) {
      CB.id = id;
      CB.form = {};
    }
    if (t.dataset.cb === 'res') {
      CB.res = t.dataset.r;
      CB.msg = '';
      redrawCall();
    } else if (t.dataset.cb === 'save') saveCall(id, t);
    return true;
  }
  async function saveCall(id, btn) {
    const f = CB.form;
    const next = f.next ? new Date(f.next).getTime() : null;
    CB.msg = !CB.res ? '⚠️ Chọn kết quả cuộc gọi.' : CB.res === 'callback' && !next ? '⚠️ Chọn ngày giờ hẹn gọi lại.' : '';
    if (CB.msg) return redrawCall();
    btn.disabled = true;
    btn.textContent = '⏳ Đang lưu…';
    try {
      await teleRpc(id, 'call', { res: CB.res, contact: (f.who || '').trim(), note: (f.note || '').trim(), next });
      CB.res = '';
      CB.form = {};
      CB.msg = '';
      redrawCall();
      decorate();
      render();
    } catch (err) {
      CB.msg = `⚠️ ${err.message || err}`;
      redrawCall();
    }
  }

  // ---------- 📜 trang Lịch sử cuộc gọi (tất cả công ty) ----------
  const HS = { who: '', res: '', days: '7', q: '' };
  function historyHtml() {
    if (!store.mapsPlaces) return '<div class="card muted">⏳ Đang tải dữ liệu…</div>';
    const all = [];
    for (const c of Object.values(store.mapsPlaces.items)) for (const x of c?.tele?.calls || []) all.push({ c, x });
    const names = [...new Set(all.map((r) => r.x.byName || showLogin(r.x.by)))].sort((a, b) => a.localeCompare(b, 'vi'));
    const from = HS.days ? Date.now() - Number(HS.days) * 864e5 : 0;
    const un = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
    const q = un(HS.q);
    const rows = all.filter((r) => r.x.at >= from && (!HS.who || (HS.who === '__me' ? r.x.by === me() : (r.x.byName || showLogin(r.x.by)) === HS.who)) && (!HS.res || r.x.res === HS.res) && (!q || un(`${r.c.legalName || ''} ${r.c.name} ${r.x.note || ''} ${r.x.contact || ''}`).includes(q))).sort((a, b) => b.x.at - a.x.at);
    const cnt = {};
    for (const r of rows) cnt[r.x.res || ''] = (cnt[r.x.res || ''] || 0) + 1;
    return `<div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px"><b style="font-size:15px">📜 Lịch sử cuộc gọi</b><span class="muted">${rows.length.toLocaleString('vi-VN')} cuộc gọi</span><span style="flex:1"></span>
<input class="f" data-h="q" placeholder="🔍 Tìm công ty, ghi chú…" value="${esc(HS.q)}" style="min-width:200px">
<select class="f" data-h="days"><option value="1" ${HS.days === '1' ? 'selected' : ''}>Hôm nay</option><option value="7" ${HS.days === '7' ? 'selected' : ''}>7 ngày</option><option value="30" ${HS.days === '30' ? 'selected' : ''}>30 ngày</option><option value="" ${!HS.days ? 'selected' : ''}>Tất cả</option></select>
<select class="f" data-h="who"><option value="">Người gọi: tất cả</option><option value="__me" ${HS.who === '__me' ? 'selected' : ''}>Tôi</option>${names.map((n) => `<option ${HS.who === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
<select class="f" data-h="res"><option value="">Kết quả: tất cả</option>${RESULTS.map(([k, l]) => `<option value="${k}" ${HS.res === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${RESULTS.filter(([k]) => cnt[k]).map(([k]) => `${resTag(k)} <b>${cnt[k]}</b>`).join(' &nbsp; ')}</div>
<div class="tbl"><table><thead><tr><th>Thời gian</th><th>Người gọi</th><th>Công ty</th><th>Kết quả</th><th>Người nghe</th><th>Ghi chú</th><th>Hẹn lại</th></tr></thead><tbody>
${rows.slice(0, 500).map(({ c, x }) => `<tr><td style="white-space:nowrap">${ago(x.at)}</td><td>${esc(x.byName || showLogin(x.by))}</td><td><a href="#" data-a="hopen" data-id="${esc(c.id)}" style="font-weight:800">${esc((c.legalName || c.name).toLocaleUpperCase('vi'))}</a></td><td>${resTag(x.res)}</td><td>${esc(x.contact || '')}</td><td style="white-space:pre-wrap;max-width:420px">${esc(x.note || '')}</td><td style="white-space:nowrap">${x.next ? `⏰ ${esc(fmtT(x.next))}` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted" style="text-align:center;padding:14px">Chưa có cuộc gọi nào.</td></tr>'}
</tbody></table></div>${rows.length > 500 ? '<div class="muted">Hiện 500 cuộc gọi mới nhất – lọc thêm để xem cũ hơn.</div>' : ''}</div>`;
  }

  // hiện bảng thành trang danh sách (không phải popup): bỏ nền mờ, viền thẻ, thanh tiêu đề ✕ của bảng.
  // Gắn ngay lúc bảng tạo shadow DOM (adoptedStyleSheets không bị innerHTML của bảng xoá) → không chớp popup.
  const pageCss = new CSSStyleSheet();
  pageCss.replaceSync('.ov{position:absolute!important;inset:0!important;background:#f1f5f9!important;padding:0!important}.card{max-width:none!important;border-radius:0!important;box-shadow:none!important}.card>.top{display:none!important}');
  const attach0 = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (o) {
    const r = attach0.call(this, o);
    if (this.id === 'dg-maps-tab') r.adoptedStyleSheets = [...r.adoptedStyleSheets, pageCss];
    return r;
  };

  // nạp bảng của extension (đúng phiên bản scripts trên GitHub) rồi mở luôn
  let mapsLoaded = false;
  async function mountMapsTab() {
    if (S.tab !== 'list') return;
    if (isPage(S.view)) {
      pull('mapsPlaces').then(render).catch(() => {});
      if (S.view === 'log') loadLog();
      return hideMaps();
    }
    if (mapsLoaded) return showMaps();
    mapsLoaded = true;
    try { indexedDB.deleteDatabase('dgMapsTab'); } catch {} // bản lưu riêng của bảng → luôn đọc qua kho Supabase ở trên (có kéo phần mới)
    let v = Date.now();
    try { v = (await (await fetch('../scripts/manifest.json', { cache: 'no-store' })).json()).version || v; } catch {}
    await new Promise((ok) => {
      const s = document.createElement('script');
      s.src = `../scripts/maps/maps-tab.js?v=${encodeURIComponent(v)}`;
      s.onload = ok;
      s.onerror = () => {
        status('⚠️ Không tải được bảng công ty – tải lại trang.');
        ok();
      };
      document.body.append(s);
    });
    showMaps();
  }
  function showMaps(tries = 0) {
    const host = document.getElementById('dg-maps-tab');
    if (host) {
      host.style.display = '';
      watchTable();
      return;
    }
    // bảng chưa mở lần nào → bấm nút mở của bảng (nút này ẩn trên web; script gắn nút sau ≤ 1,5 giây)
    const b = document.getElementById('dg-maps-tab-btn');
    if (b) {
      b.click();
      return setTimeout(watchTable, 300);
    }
    if (tries < 30) setTimeout(() => showMaps(tries + 1), 200);
  }
  function hideMaps() {
    document.getElementById('dg-maps-tab')?.style.setProperty('display', 'none');
  }
  function status(t) {
    const el = document.getElementById('dg-status');
    if (el) el.textContent = t;
  }

  // ---------- 🥤 tab danh sách công ty đọc từ tài liệu (extension: scripts/scribd/scribd.js → kv docCompanies) ----------
  // Mỗi tài liệu 1 tab (tên tab = tên tài liệu, vd. Beverage). Đối chiếu khách ERP theo tên (bỏ dấu, bỏ loại hình công ty).
  const DC = { q: '', erp: '', prov: '', tel: '', page: 0, t: 0, idx: null, idxN: -1 };
  const dUn = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const dKey = (t) => dUn(t).replace(/\b(cong\s*ty|cty|tnhh|trach\s*nhiem\s*huu\s*han|co\s*phan|cp|mtv|mot\s*thanh\s*vien|sx|tm|dv|xnk|san\s*xuat|thuong\s*mai|dich\s*vu|company|co|ltd|limited|jsc|corp(oration)?|viet\s*nam|vietnam)\b/g, '').replace(/[^a-z0-9]/g, '');
  const docList = () => Object.entries(store.docCompanies?.items || {}).filter(([, d]) => d?.rows?.length).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
  const docIcon = (t) => (/beverage|đồ uống|nước giải khát|drink/i.test(t) ? '🥤' : '📑');
  const docTabs = () => docList().map(([id, d]) => `<button data-a="tab" data-t="doc:${esc(id)}" class="${S.tab === `doc:${id}` ? 'on' : ''}" title="${esc(d.rows.length)} công ty · nguồn ${esc(d.url || '')}">${docIcon(d.title)} ${esc(d.title || id)}</button>`).join('');
  function dErp(r) {
    const items = store.customersAll?.items;
    if (!items) return null;
    const n = Object.keys(items).length;
    if (DC.idxN !== n) {
      DC.idx = new Map();
      for (const c of Object.values(items)) {
        const k = c?.id && dKey(c.name);
        if (k && k.length >= 3 && !DC.idx.has(k)) DC.idx.set(k, c);
      }
      DC.idxN = n;
    }
    return DC.idx.get(dKey(r.name)) || null;
  }
  // KCN từ địa chỉ: "KCN Vĩnh Lộc 2", "Khu công nghiệp Long Bình (Loteco)" → KCN Long Bình (Loteco), "Song Than 2 Industrial Park"
  function dKcn(r) {
    for (const x of r.addrs || []) {
      const t = String(x).replace(/^[^:]{0,40}:\s*/, '');
      let m = t.match(/(?:^|,\s*|\s)((?:KCN|CCN|Khu công nghiệp|Cụm công nghiệp|Cụm CN|Khu CN)\s+[^,.;]{2,50})/i);
      if (m) return m[1].replace(/^(Khu công nghiệp|Khu CN)\s+/i, 'KCN ').replace(/^(Cụm công nghiệp|Cụm CN)\s+/i, 'CCN ').trim();
      m = t.match(/([^,]{2,40}\s(?:Industrial (?:Park|Zone)))/i);
      if (m) return m[1].trim();
    }
    return '';
  }
  const D_PROV = [['TP.HCM', /ho chi minh|\bhcm\b|sai gon|\btp\.? ?hcm/], ['Bình Dương', /binh duong|di an|thuan an|song than|vsip/], ['Đồng Nai', /dong nai|bien hoa|nhon trach|long thanh/], ['Long An', /long an|ben luc|duc hoa/], ['Bà Rịa – Vũng Tàu', /vung tau|ba ria|phu my|chau duc/], ['Bình Phước', /binh phuoc/], ['Tây Ninh', /tay ninh/], ['Hà Nội', /ha noi|hanoi/]];
  function dProv(r) {
    const u = dUn(`${r.addr || ''} | ${(r.addrs || []).join(' | ')}`);
    let best = -1;
    let v = '';
    for (const [pv, re] of D_PROV) {
      const m = u.match(new RegExp(re.source));
      if (m && (best < 0 || m.index < best)) [best, v] = [m.index, pv]; // địa chỉ ưu tiên (nhà máy) đứng đầu
    }
    return v || 'Khác';
  }
  const dPh = (p) => {
    let d = String(p || '').replace(/\D/g, '');
    if (d.startsWith('84')) d = `0${d.slice(2)}`;
    return d;
  };
  const isMob = (p) => /^0[35789]\d{8}$/.test(dPh(p));
  // giống bảng Công ty: khách ERP → ẩn SĐT trùng ERP, chỉ hiện số mới
  function dPhones(r, e) {
    const ph = r.phones || [];
    if (!e) return ph;
    const erp = new Set([e.phone, e.deliveryPhone, e.zalo, e.mobile].filter(Boolean).map(dPh));
    return ph.filter((p) => !erp.has(dPh(p)));
  }
  function docRows(id) {
    const d = store.docCompanies?.items?.[id];
    const q = dUn(DC.q).trim();
    return (d?.rows || []).filter((r) => {
      const e = dErp(r);
      if (DC.erp === 'in' && !e) return false;
      if (DC.erp === 'out' && e) return false;
      if (DC.prov && dProv(r) !== DC.prov) return false;
      const ph = r.phones || [];
      if (DC.tel === 'any' && !ph.length) return false;
      if (DC.tel === 'mob' && !ph.some(isMob)) return false;
      if (DC.tel === 'tel' && !ph.some((p) => !isMob(p))) return false;
      if (DC.tel === 'none' && ph.length) return false;
      return !q || dUn(`${r.name} ${r.ind} ${(r.addrs || []).join(' ')} ${ph.join(' ')} ${(r.emails || []).join(' ')} ${e ? `${e.code} ${e.name} ${e.staff?.name || ''}` : ''}`).includes(q);
    });
  }
  function docHtml(id) {
    const d = store.docCompanies?.items?.[id];
    if (!d) return `<div class="card muted" style="text-align:center;padding:30px">Không đọc được danh sách này (chưa có dữ liệu hoặc tài khoản web chưa được mở quyền đọc – admin chạy <code>supabase/doc-companies-read.sql</code>).</div>`;
    const ERP = 'https://sale.tuantu.com.vn';
    const all = d.rows || [];
    const nErp = all.filter(dErp).length;
    const rows = docRows(id);
    const PER = 100;
    const pages = Math.max(1, Math.ceil(rows.length / PER));
    DC.page = Math.min(DC.page || 0, pages - 1);
    const stt0 = DC.page * PER;
    const sel = 'font:inherit;font-size:12.5px;padding:3px 6px;border-radius:7px;border:1px solid #cbd5e1;background:#fff';
    const b = 'cursor:pointer;border:1px solid #cbd5e1;background:#fff;border-radius:7px;padding:2px 8px;font:inherit;font-size:12px;font-weight:700';
    const pc = new Map();
    for (const r of all) pc.set(dProv(r), (pc.get(dProv(r)) || 0) + 1);
    const tr = rows.slice(stt0, stt0 + PER).map((r, i) => {
      const e = dErp(r);
      const ph = dPhones(r, e);
      const phHtml = ph.map((p) => {
        const v = dPh(p);
        return isMob(p) ? `<div><a href="zalo://conversation?phone=84${v.slice(1)}" title="Di động – bấm để mở app Zalo trên máy (chat với ${v})" style="color:#15803d;font-weight:800;text-decoration:none">📱 ${esc(v)} <span style="font-size:10.5px;color:#0068ff">Zalo ↗</span></a></div>` : `<div><span title="Số bàn" style="color:#64748b">☎ ${esc(v)}</span></div>`;
      }).join('');
      return `<tr style="border-top:1px solid #f1f5f9;${e ? 'background:#f0fdf4' : ''}">
<td style="padding:4px 6px;color:#94a3b8;text-align:right">${stt0 + i + 1}</td>
<td style="padding:4px 6px;max-width:300px"><b style="color:#1e3a8a">${esc(String(e?.name || r.name).toLocaleUpperCase('vi'))}</b>${e?.name && dKey(e.name) !== dKey(r.name) ? `<div style="font-size:11px;color:#64748b">Tài liệu: ${esc(r.name)}</div>` : ''}${(r.emails || []).length || (r.webs || []).length ? `<div style="font-size:11px">${[...(r.emails || []).map((m) => `<a href="mailto:${esc(m)}" style="color:#64748b">${esc(m)}</a>`), ...(r.webs || []).map((w) => `<a href="https://${esc(w)}" target="_blank" rel="noopener" style="color:#64748b">${esc(w)}</a>`)].join(' · ')}</div>` : ''}</td>
<td style="padding:4px 6px;font-size:12px;max-width:220px">${esc(r.ind || '')}</td>
<td style="padding:4px 6px;font-size:12px;color:#9a3412">${esc(dKcn(r))}</td>
<td style="padding:4px 6px;font-size:12px;max-width:320px;color:#475569" title="${esc((r.addrs || []).join('\n'))}">${esc(r.addr || (r.addrs || [])[0] || '')}${(r.addrs || []).length > 1 ? ` <span style="font-size:10.5px;color:#94a3b8;white-space:nowrap">+${r.addrs.length - 1} địa chỉ</span>` : ''}</td>
<td style="padding:4px 6px;white-space:nowrap;font-size:12px">${e && !ph.length && (r.phones || []).length ? '<span style="color:#94a3b8">ẩn (khách ERP)</span>' : phHtml + (e && ph.length ? '<div title="SĐT trong tài liệu khác SĐT của khách trên ERP" style="font-size:10.5px;color:#b45309;font-weight:700">≠ SĐT ERP</div>' : '')}</td>
<td style="padding:4px 6px;white-space:nowrap">${e ? `<a href="${ERP}/khach-hang/view/${esc(e.id)}?dgNoPanel=1" target="_blank" rel="noopener" style="color:#15803d;font-weight:800">✅ ${esc(e.code || e.name)}</a>${e.staff?.name ? ` <span style="font-size:11px;color:#64748b">· ${esc(e.staff.name)}</span>` : ''}<div style="font-size:11px;color:#64748b">tự khớp tên</div>` : ''}</td>
<td style="padding:4px 6px;white-space:nowrap"><button data-a="dcp" data-id="${esc(id)}" data-n="${all.indexOf(r)}" title="Chép thông tin công ty này (tên, ngành, địa chỉ, SĐT, email, web, ERP) – dán vào Zalo / ghi chú" style="${b}">📋 Copy</button></td></tr>`;
    }).join('');
    const pg = (p, t, on = false) => `<button data-a="dpg" data-p="${p}" style="${b};${on ? 'background:#1e3a8a;border-color:#1e3a8a;color:#fff' : ''}" ${p < 0 || p >= pages ? 'disabled' : ''}>${t}</button>`;
    const nums = [];
    for (let p = Math.max(0, DC.page - 3); p <= Math.min(pages - 1, DC.page + 3); p++) nums.push(pg(p, p + 1, p === DC.page));
    return `<div style="background:#fff;border-radius:12px;box-shadow:0 2px 10px rgba(15,23,42,.08);padding:10px 12px">
<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
<b style="font-size:15px">${docIcon(d.title)} Công ty từ tài liệu “${esc(d.title)}”</b><span class="muted">${all.length.toLocaleString('vi-VN')} công ty · ✅ ${store.customersAll ? nErp : '…'} đã có trong ERP</span>
<span style="flex:1"></span><span class="muted" style="font-size:11.5px">📄 <a href="${esc(d.url || '#')}" target="_blank" rel="noopener">nguồn Scribd</a>${d.at ? ` · đọc lúc ${new Date(d.at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}` : ''}${d.by ? ` · ${esc(d.by)}` : ''}</span>
<button data-a="dpdf" data-id="${esc(id)}" title="In PDF các công ty đang lọc (cùng định dạng với bảng Công ty)" style="${b};border-color:#93c5fd;background:#eff6ff;color:#1d4ed8">🖨 In PDF (${rows.length.toLocaleString('vi-VN')})</button><button data-a="dcopy" data-id="${esc(id)}" title="Chép bảng đang lọc – dán vào Excel / Google Sheets" style="${b}">📋 Chép</button><button data-a="dcsv" data-id="${esc(id)}" style="${b}">📄 CSV</button></div>
<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px">
<input data-d="q" placeholder="🔍 Tìm tên, ngành, địa chỉ, SĐT, email, mã KH…" value="${esc(DC.q)}" style="${sel};min-width:280px;flex:1">
<select data-df="erp" style="${sel}"><option value="">ERP: tất cả</option><option value="in" ${DC.erp === 'in' ? 'selected' : ''}>✅ Đã có trong ERP (${nErp})</option><option value="out" ${DC.erp === 'out' ? 'selected' : ''}>Chưa có trong ERP (${all.length - nErp})</option></select>
<select data-df="prov" title="Lọc theo tỉnh / thành – đoán theo địa chỉ (ưu tiên nhà máy)" style="${sel};${DC.prov ? 'border-color:#2563eb;background:#eff6ff;color:#1e3a8a;font-weight:700' : ''}"><option value="">📍 Tỉnh: tất cả</option>${[...D_PROV.map(([pv]) => pv), 'Khác'].filter((pv) => pc.has(pv) || DC.prov === pv).map((pv) => `<option value="${esc(pv)}" ${DC.prov === pv ? 'selected' : ''}>📍 ${esc(pv === 'Khác' ? 'Tỉnh khác / chưa rõ' : pv)} (${pc.get(pv) || 0})</option>`).join('')}</select>
<select data-df="tel" title="Lọc theo số điện thoại" style="${sel};${DC.tel ? 'border-color:#16a34a;background:#dcfce7;color:#166534;font-weight:700' : ''}"><option value="">📞 SĐT: tất cả</option><option value="any" ${DC.tel === 'any' ? 'selected' : ''}>📞 Có SĐT</option><option value="mob" ${DC.tel === 'mob' ? 'selected' : ''}>📱 Có di động</option><option value="tel" ${DC.tel === 'tel' ? 'selected' : ''}>☎ Có số bàn</option><option value="none" ${DC.tel === 'none' ? 'selected' : ''}>Không có SĐT</option></select>
</div>
<div class="muted" style="margin-bottom:4px">${rows.length.toLocaleString('vi-VN')} công ty khớp · trang ${DC.page + 1}/${pages}</div>
<style>.dc-tb tbody tr:hover td{background:#e0f2fe!important}.dc-tb tbody tr:hover td:first-child{box-shadow:inset 3px 0 0 #0284c7}.dc-tb th{padding:5px 6px}</style>
<div style="overflow:auto;border:1px solid #e2e8f0;border-radius:8px;max-height:calc(100vh - 220px)"><table class="dc-tb" style="width:100%;border-collapse:collapse;font-size:12.5px">
<thead><tr style="background:#f8fafc;text-align:left"><th>STT</th><th>Tên công ty</th><th>Ngành</th><th>KCN</th><th>Địa chỉ</th><th>SĐT</th><th>ERP</th><th></th></tr></thead>
<tbody>${tr || '<tr><td colspan="8" style="padding:14px;text-align:center;color:#94a3b8">Không có công ty nào.</td></tr>'}</tbody></table></div>
${pages > 1 ? `<div style="display:flex;gap:4px;justify-content:center;align-items:center;flex-wrap:wrap;margin-top:8px">${pg(0, '« Đầu')}${pg(DC.page - 1, '‹ Trước')}${nums.join('')}${pg(DC.page + 1, 'Sau ›')}${pg(pages - 1, 'Cuối »')}</div>` : ''}</div>`;
  }
  function docPdf(id) {
    const d = store.docCompanies?.items?.[id];
    if (typeof dgCompanyPdf !== 'function') return alert('Chưa tải được bộ in PDF – tải lại trang.');
    const f = [DC.erp === 'in' ? 'Đã có ERP' : DC.erp === 'out' ? 'Chưa có ERP' : '', DC.prov, DC.tel === 'any' ? 'Có SĐT' : DC.tel === 'mob' ? 'Có di động' : DC.tel === 'tel' ? 'Có số bàn' : DC.tel === 'none' ? 'Không có SĐT' : '', DC.q ? `tìm “${DC.q}”` : ''].filter(Boolean);
    dgCompanyPdf({
      title: `Danh sách công ty – ${d?.title || ''}${f.length ? ` – ${f.join(' · ')}` : ''}`,
      rows: docRows(id).map((r) => {
        const e = dErp(r);
        return { name: e?.name || r.name, ind: r.ind, addr: r.addr || (r.addrs || [])[0] || '', phone: dPhones(r, e).find(isMob) || dPhones(r, e)[0] || '', kcn: dKcn(r), erp: e ? { id: e.id, code: e.code, staffName: e.staff?.name || '', phoneNew: !!dPhones(r, e).length } : null };
      }),
      erpHost: 'https://sale.tuantu.com.vn',
      group: false,
    });
  }
  async function docExport(a, t) {
    const id = t.dataset.id;
    const d = store.docCompanies?.items?.[id];
    const rows = [['STT', 'Công ty', 'Ngành', 'Địa chỉ', 'SĐT', 'Email', 'Website', 'ERP', 'NVKD'], ...docRows(id).map((r, i) => {
      const e = dErp(r);
      return [i + 1, r.name, r.ind, (r.addrs || []).join(' | '), (r.phones || []).join(' / '), (r.emails || []).join(' / '), (r.webs || []).join(' / '), e ? e.code || 'Có' : '', e?.staff?.name || ''];
    })];
    if (a === 'dcopy') {
      const tsv = rows.map((r) => r.map((c) => String(c ?? '').replace(/[\t\n]+/g, ' ')).join('\t')).join('\n');
      const old = t.textContent;
      await navigator.clipboard.writeText(tsv).then(() => (t.textContent = '✅ Đã chép'), () => (t.textContent = '⚠ Không chép được'));
      return setTimeout(() => (t.textContent = old), 1800);
    }
    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const el = document.createElement('a');
    el.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    el.download = `${String(d?.title || 'cong-ty').replace(/[\\/:*?"<>|]+/g, '_')}.csv`;
    el.click();
    setTimeout(() => URL.revokeObjectURL(el.href), 5000);
  }

  // ---------- thanh trên cùng + 👥 tài khoản ----------
  function render() {
    if (!S.user) return;
    app.innerHTML = `<div class="top"><b>📍 Danh sách công ty – Tuấn Tú</b>
<button data-a="tab" data-t="list" class="${S.tab === 'list' ? 'on' : ''}">📋 Công ty</button>${docTabs()}${S.role === 'admin' ? `<button data-a="tab" data-t="users" class="${S.tab === 'users' ? 'on' : ''}">👥 Tài khoản</button>` : ''}
<span id="dg-status" style="font-size:12px;opacity:.85"></span><span class="sp"></span><span style="font-size:12px;opacity:.9">👤 ${esc(who())} · ${ROLE_TXT[S.role] || S.role}</span>
<button data-a="pw">🔑 Đổi mật khẩu</button><button data-a="out">Đăng xuất</button></div>
${S.tab === 'list' ? sideHtml() : ''}<div class="wrap${S.tab === 'list' ? ' wl' : ''}">${S.tab.startsWith('doc:') ? docHtml(S.tab.slice(4)) : S.tab === 'list' && S.view === 'history' ? historyHtml() : S.tab === 'list' && S.view === 'log' ? logHtml() : S.tab === 'list' && S.view === 'dash' && S.role === 'admin' ? dashHtml() : S.tab === 'users' && S.role === 'admin' ? usersHtml() : '<div class="card muted" style="text-align:center;padding:30px">Bảng công ty đã đóng. <button class="btn pri" data-a="tab" data-t="list">📋 Mở danh sách công ty</button></div>'}</div>`;
  }
  function sideHtml() {
    const items = store.mapsPlaces?.items || {};
    const all = Object.values(items);
    return `<nav class="side">${VIEWS.map(([k, label, f]) => `<a href="#" data-a="view" data-v="${k}" class="${S.view === k ? 'on' : ''}">${label}<span>${store.mapsPlaces ? all.filter(f).length.toLocaleString('vi-VN') : ''}</span></a>`).join('')}
<a href="#" data-a="view" data-v="history" class="${S.view === 'history' ? 'on' : ''}">📜 Lịch sử cuộc gọi<span>${all.reduce((n, c) => n + (c?.tele?.calls?.length || 0), 0) || ''}</span></a>
${S.role === 'admin' ? `<a href="#" data-a="view" data-v="dash" class="${S.view === 'dash' ? 'on' : ''}" title="Đánh giá khả năng thực thi của nhân viên">📊 Dashboard<span></span></a>` : ''}
${S.role === 'admin' ? `<a href="#" data-a="view" data-v="log" class="${S.view === 'log' ? 'on' : ''}" title="Số thao tác trong 60 phút gần nhất">🕘 Nhật ký<span>${LG.n60 != null ? `${LG.n60.toLocaleString('vi-VN')} / 60′` : ''}</span></a>` : ''}
${S.role === 'admin' ? staffHtml(all) : ''}
<div class="muted" style="padding:10px 12px;font-size:11.5px;line-height:1.5">📞 Bấm <b>Nhận gọi</b> ở dòng công ty để nhận khách telesale. Gọi xong bấm <b>☎ Ghi cuộc gọi</b>.</div></nav>`;
  }
  // 👥 (admin) mỗi nhân viên: khách đang giữ, gọi hôm nay, nhận mới hôm nay, quá hẹn – so với NGÀY LÀM VIỆC liền trước (bỏ Chủ nhật).
  // Bấm thẻ → bảng chỉ hiện khách của người đó.
  const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  function prevWorkday(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    do d.setDate(d.getDate() - 1); while (d.getDay() === 0); // bỏ Chủ nhật
    return d.getTime();
  }
  const delta = (a, b) => {
    const d = a - b;
    if (!d) return '<span style="color:#94a3b8;font-weight:700">=</span>';
    return `<span style="color:${d > 0 ? '#16a34a' : '#dc2626'};font-weight:900">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>`;
  };
  function staffHtml(all) {
    if (!store.mapsPlaces) return '';
    const day0 = new Date().setHours(0, 0, 0, 0);
    const p0 = prevWorkday(day0);
    const p1 = p0 + 864e5;
    const pLabel = `${DOW[new Date(p0).getDay()]} ${new Date(p0).getDate()}/${new Date(p0).getMonth() + 1}`;
    const st = new Map();
    const get = (em, nm) => {
      if (!em) return { n: 0, today: 0, prev: 0, newT: 0, newP: 0, late: 0 };
      if (!st.has(em)) st.set(em, { em, nm: nm || showLogin(em), n: 0, today: 0, prev: 0, newT: 0, newP: 0, late: 0 });
      const o = st.get(em);
      if (nm && o.nm === showLogin(em)) o.nm = nm;
      return o;
    };
    for (const u of users || []) get(u.email, u.name);
    for (const c of all) {
      const t = c?.tele;
      if (!t) continue;
      if (t.by) {
        const o = get(t.by, t.byName);
        o.n++;
        if (t.next && t.next <= endToday()) o.late++;
        if (t.at >= day0) o.newT++;
        else if (t.at >= p0 && t.at < p1) o.newP++;
      }
      for (const x of t.calls || []) {
        const o = get(x.by, x.byName);
        if (x.at >= day0) o.today++;
        else if (x.at >= p0 && x.at < p1) o.prev++;
      }
    }
    const list = [...st.values()].sort((a, b) => b.today - a.today || b.n - a.n || a.nm.localeCompare(b.nm, 'vi'));
    const sum = list.reduce((s, o) => ({ n: s.n + o.n, today: s.today + o.today, prev: s.prev + o.prev, late: s.late + o.late }), { n: 0, today: 0, prev: 0, late: 0 });
    const COLORS = ['#2563eb', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#65a30d', '#ca8a04'];
    const ini = (nm) => (String(nm).trim().split(/\s+/).pop() || '?').charAt(0).toUpperCase();
    const card = (o, i) => {
      const on = S.view === `by:${o.em}`;
      return `<a href="#" data-a="view" data-v="by:${esc(o.em)}" class="stf${on ? ' on' : ''}" title="Bấm để xem các khách ${esc(o.nm)} đang giữ">
<div class="stf-h"><span class="stf-av" style="background:${COLORS[i % COLORS.length]}">${esc(ini(o.nm))}</span><span class="stf-nm">${esc(o.nm)}</span>${o.late ? `<span class="stf-late" title="Khách quá hẹn gọi lại">⏰${o.late}</span>` : ''}</div>
<div class="stf-g"><div><b>${o.n}</b><small>khách</small></div><div><b>${o.today}</b> ${delta(o.today, o.prev)}<small>gọi h.nay</small></div><div><b>${o.newT}</b> ${delta(o.newT, o.newP)}<small>nhận mới</small></div></div></a>`;
    };
    return `<div class="stf-box"><div class="stf-t">👥 Nhân viên</div>
<div class="stf-sum">📞 Hôm nay <b>${sum.today}</b> cuộc ${delta(sum.today, sum.prev)} <span>so với ${pLabel} (${sum.prev})</span><br>👤 Đang giữ <b>${sum.n}</b> khách${sum.late ? ` · <b style="color:#dc2626">⏰ ${sum.late} quá hẹn</b>` : ''}</div>
${list.map(card).join('') || '<div class="muted" style="padding:4px">Chưa có nhân viên.</div>'}</div>`;
  }
  // ---------- 📊 Dashboard (admin): đánh giá khả năng thực thi của từng nhân viên telesale ----------
  // Số liệu lấy từ lịch sử gọi (c.tele.calls) + khách đang giữ. So với kỳ liền trước cùng độ dài (ngày làm việc, bỏ Chủ nhật).
  const DS = { per: '6', target: 40 };
  try { DS.target = Number(localStorage.getItem('dgWeb:target')) || 40; } catch {}
  const POS = ['interest', 'quote', 'sample', 'win']; // kết quả tích cực
  const DEAD = ['noans', 'busy']; // không liên lạc được
  // n ngày làm việc (bỏ CN) tính lùi từ hôm nay → [from, to)
  function dashRange(per) {
    const day0 = new Date().setHours(0, 0, 0, 0);
    const to = day0 + 864e5;
    if (per === 'month') {
      const d = new Date(day0);
      const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      const pf = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
      return { from, to, pFrom: pf, pTo: pf + (to - from), label: 'tháng này', pLabel: 'cùng kỳ tháng trước' };
    }
    const n = Number(per) || 1;
    let from = day0;
    for (let i = 1; i < n; i++) from = prevWorkday(from);
    let pTo = prevWorkday(from) + 864e5;
    let pFrom = pTo - 864e5;
    for (let i = 1; i < n; i++) pFrom = prevWorkday(pFrom);
    const f = (t) => `${DOW[new Date(t).getDay()]} ${new Date(t).getDate()}/${new Date(t).getMonth() + 1}`;
    return { from, to, pFrom, pTo, label: n === 1 ? 'hôm nay' : `${n} ngày làm việc`, pLabel: n === 1 ? f(pFrom) : `${f(pFrom)} – ${f(pTo - 864e5)}` };
  }
  const workdays = (from, to) => {
    let n = 0;
    for (let t = from; t < Math.min(to, endToday()); t += 864e5) if (new Date(t).getDay() !== 0) n++;
    return Math.max(1, n);
  };
  function dashStats(all, from, to) {
    const st = new Map();
    const get = (em, nm) => {
      if (!st.has(em)) st.set(em, { em, nm: nm || showLogin(em), calls: 0, uniq: new Set(), days: new Set(), res: {}, pos: 0, dead: 0, win: 0, quote: 0, cbDue: 0, cbOk: 0, newC: 0, held: 0, late: 0, stale: 0, perDay: {}, posDay: {} });
      const o = st.get(em);
      if (nm && o.nm === showLogin(em)) o.nm = nm;
      return o;
    };
    for (const u of users || []) get(u.email, u.name);
    const now = Date.now();
    for (const c of all) {
      const t = c?.tele;
      if (!t) continue;
      const calls = [...(t.calls || [])].sort((a, b) => a.at - b.at);
      calls.forEach((x, i) => {
        if (!x.by) return;
        const o = get(x.by, x.byName);
        if (x.at >= from && x.at < to) {
          o.calls++;
          o.uniq.add(c.id);
          const dk = new Date(x.at).setHours(0, 0, 0, 0);
          o.days.add(dk);
          o.perDay[dk] = (o.perDay[dk] || 0) + 1;
          o.res[x.res || 'other'] = (o.res[x.res || 'other'] || 0) + 1;
          if (POS.includes(x.res)) {
            o.pos++;
            (o.posDay[dk] = o.posDay[dk] || new Set()).add(c.id); // khách quan tâm (theo công ty) trong ngày
          }
          if (DEAD.includes(x.res)) o.dead++;
          if (x.res === 'win') o.win++;
          if (x.res === 'quote') o.quote++;
        }
        // hẹn gọi lại đến hạn trong kỳ: có gọi lại trước hạn + 1 ngày không?
        if (x.next && x.next >= from && x.next < Math.min(to, now)) {
          o.cbDue++;
          const nx = calls[i + 1];
          if (nx && nx.at <= x.next + 864e5) o.cbOk++;
        }
      });
      if (t.by) {
        const o = get(t.by, t.byName);
        o.held++;
        if (t.at >= from && t.at < to) o.newC++;
        if (t.next && t.next < now) o.late++;
        const last = calls.length ? calls[calls.length - 1].at : 0;
        if (!t.next && now - Math.max(last, t.at || 0) > 3 * 864e5) o.stale++; // giữ > 3 ngày không gọi, không hẹn
      }
    }
    return st;
  }
  // điểm 0–100: năng suất 35 · liên lạc được 15 · tích cực 25 · gọi lại đúng hẹn 15 · không bỏ sót khách 10
  function dashScore(o, wd) {
    const avg = o.calls / wd;
    const vol = Math.min(1, avg / (DS.target || 40));
    const conn = o.calls ? 1 - o.dead / o.calls : 0;
    const pos = o.calls ? Math.min(1, o.pos / o.calls / 0.3) : 0;
    const cb = o.cbDue ? o.cbOk / o.cbDue : o.calls ? 1 : 0;
    const back = o.held ? 1 - Math.min(1, (o.late + o.stale) / o.held) : o.calls ? 1 : 0;
    const parts = { vol: vol * 35, conn: conn * 15, pos: pos * 25, cb: cb * 15, back: back * 10 };
    return { score: Math.round(Object.values(parts).reduce((a, b) => a + b, 0)), parts, avg };
  }
  const grade = (s) => (s >= 80 ? ['A', 'Tốt', '#15803d'] : s >= 65 ? ['B', 'Khá', '#1d4ed8'] : s >= 50 ? ['C', 'Trung bình', '#b45309'] : ['D', 'Cần cải thiện', '#b91c1c']);
  const pctS = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  function dashHtml() {
    if (!store.mapsPlaces) return '<div class="card muted">⏳ Đang tải dữ liệu…</div>';
    const all = Object.values(store.mapsPlaces.items);
    const R = dashRange(DS.per);
    const wd = workdays(R.from, R.to);
    const pwd = workdays(R.pFrom, R.pTo);
    const cur = dashStats(all, R.from, R.to);
    const prv = dashStats(all, R.pFrom, R.pTo);
    const rows = [...cur.values()].map((o) => ({ o, s: dashScore(o, wd), p: prv.get(o.em), ps: prv.get(o.em) ? dashScore(prv.get(o.em), pwd) : null })).filter((r) => r.o.calls || r.o.held || r.p?.calls).sort((a, b) => b.s.score - a.s.score || b.o.calls - a.o.calls);
    const tot = (m, k) => [...m.values()].reduce((n, o) => n + (typeof o[k] === 'object' ? o[k].size : o[k]), 0);
    const T = { calls: tot(cur, 'calls'), pos: tot(cur, 'pos'), dead: tot(cur, 'dead'), win: tot(cur, 'win'), quote: tot(cur, 'quote'), newC: tot(cur, 'newC'), late: tot(cur, 'late'), stale: tot(cur, 'stale'), cbDue: tot(cur, 'cbDue'), cbOk: tot(cur, 'cbOk') };
    const P = { calls: tot(prv, 'calls'), pos: tot(prv, 'pos'), win: tot(prv, 'win'), quote: tot(prv, 'quote'), newC: tot(prv, 'newC') };
    const tile = (lbl, v, d, sub = '') => `<div class="ds-tile"><small>${lbl}</small><b>${v}</b>${d != null ? ` ${delta(...d)}` : ''}${sub ? `<div class="muted" style="font-size:11px">${sub}</div>` : ''}</div>`;
    // biểu đồ cuộc gọi mỗi ngày (cả nhóm)
    const days = [];
    for (let t = R.from; t < R.to; t += 864e5) if (new Date(t).getDay() !== 0) days.push(new Date(t).setHours(0, 0, 0, 0));
    const perDay = days.map((d) => [...cur.values()].reduce((n, o) => n + (o.perDay[d] || 0), 0));
    const posDay = days.map((d) => {
      const u = new Set();
      for (const o of cur.values()) for (const id of o.posDay[d] || []) u.add(id);
      return u.size;
    });
    const mx = Math.max(1, ...perDay);
    const chart = days.length > 1 ? `<div class="card" style="margin-top:10px"><b>📈 Cuộc gọi mỗi ngày làm việc (cả nhóm)</b> <span class="muted" style="margin-left:8px"><i class="ds-lg" style="background:#2563eb"></i>Cuộc gọi · <i class="ds-lg" style="background:#16a34a"></i>Khách quan tâm (Quan tâm / Báo giá / Gửi mẫu / Chốt) · tổng ${posDay.reduce((a, b) => a + b, 0)} lượt khách</span><div class="ds-ch">${days.map((d, i) => `<div class="ds-col" title="${DOW[new Date(d).getDay()]} ${new Date(d).toLocaleDateString('vi-VN')}: ${perDay[i]} cuộc gọi · ${posDay[i]} khách quan tâm${perDay[i] ? ` (${Math.round((posDay[i] / perDay[i]) * 100)}%)` : ''}"><div class="ds-bar"><span>${perDay[i] || ''}</span><i style="height:${Math.round((perDay[i] / mx) * 100)}%">${posDay[i] ? `<em style="height:${Math.max(8, Math.round((posDay[i] / Math.max(1, perDay[i])) * 100))}%">👍 ${posDay[i]}</em>` : ''}</i></div><small>${DOW[new Date(d).getDay()]}<br>${new Date(d).getDate()}/${new Date(d).getMonth() + 1}</small></div>`).join('')}</div></div>` : '';
    const bar = (o) => {
      const n = o.calls || 1;
      return `<div class="ds-res">${RESULTS.filter(([k]) => o.res[k]).map(([k, l, c]) => `<i style="width:${(o.res[k] / n) * 100}%;background:${c}" title="${l}: ${o.res[k]} (${pctS(o.res[k], n)})"></i>`).join('')}</div>`;
    };
    const tr = ({ o, s, p, ps }, i) => {
      const [g, gl, gc] = grade(s.score);
      const tips = [];
      if (s.parts.vol < 20) tips.push(`gọi ít (TB ${s.avg.toFixed(1)}/ngày, chỉ tiêu ${DS.target})`);
      if (o.calls >= 5 && o.dead / o.calls > 0.5) tips.push('nhiều cuộc không liên lạc được – xem lại giờ gọi / số điện thoại');
      if (o.calls >= 5 && o.pos / o.calls < 0.1) tips.push('tỉ lệ tích cực thấp – cần luyện kịch bản');
      if (o.cbDue && o.cbOk / o.cbDue < 0.7) tips.push(`gọi lại trễ hẹn ${o.cbDue - o.cbOk} lần`);
      if (o.late) tips.push(`${o.late} khách quá hẹn chưa gọi`);
      if (o.stale) tips.push(`${o.stale} khách giữ > 3 ngày không gọi`);
      return `<tr><td style="text-align:center;font-weight:900;color:#64748b">${i + 1}</td>
<td><a href="#" data-a="view" data-v="by:${esc(o.em)}" style="font-weight:900">${esc(o.nm)}</a><div class="muted" style="font-size:11px">đang giữ ${o.held} khách · nhận mới ${o.newC}</div></td>
<td style="min-width:130px"><div style="display:flex;align-items:center;gap:6px"><span class="ds-g" style="background:${gc}">${g}</span><b style="font-size:16px">${s.score}</b>${ps ? delta(s.score, ps.score) : ''}</div><div class="ds-sc"><i style="width:${s.score}%;background:${gc}"></i></div><small style="color:${gc};font-weight:800">${gl}</small></td>
<td style="text-align:right"><b>${o.calls}</b> ${p ? delta(o.calls, p.calls) : ''}<div class="muted" style="font-size:11px">${s.avg.toFixed(1)}/ngày · ${o.uniq.size} cty · ${o.days.size}/${wd} ngày</div></td>
<td style="text-align:right">${pctS(o.calls - o.dead, o.calls)}</td>
<td style="text-align:right">${pctS(o.pos, o.calls)}<div class="muted" style="font-size:11px">${o.pos} cuộc</div></td>
<td style="text-align:right">${o.quote ? `📄 ${o.quote}` : ''} ${o.win ? `<b style="color:#16a34a">🎉 ${o.win}</b>` : ''}${!o.quote && !o.win ? '–' : ''}</td>
<td style="text-align:right">${o.cbDue ? `${pctS(o.cbOk, o.cbDue)}<div class="muted" style="font-size:11px">${o.cbOk}/${o.cbDue}</div>` : '–'}</td>
<td style="text-align:right">${o.late ? `<b style="color:#dc2626">⏰ ${o.late}</b>` : ''} ${o.stale ? `<b style="color:#b45309">💤 ${o.stale}</b>` : ''}${!o.late && !o.stale ? '<span style="color:#16a34a">✓</span>' : ''}</td>
<td style="min-width:140px">${o.calls ? bar(o) : '<span class="muted">chưa gọi</span>'}</td>
<td style="font-size:11.5px;color:#9a3412;max-width:260px">${tips.length ? tips.map((x) => `• ${esc(x)}`).join('<br>') : '<span style="color:#15803d">👍 Ổn</span>'}</td></tr>`;
    };
    return `<div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px"><b style="font-size:15px">📊 Dashboard – đánh giá thực thi nhân viên</b><span class="muted">${esc(R.label)} · so với ${esc(R.pLabel)}</span><span style="flex:1"></span>
<select class="f" data-ds="per">${[['1', 'Hôm nay'], ['3', '3 ngày làm việc'], ['6', '6 ngày (1 tuần)'], ['12', '12 ngày (2 tuần)'], ['month', 'Tháng này']].map(([v, l]) => `<option value="${v}" ${DS.per === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
<label class="muted" title="Số cuộc gọi mỗi ngày làm việc để đạt điểm năng suất tối đa">Chỉ tiêu <input class="f" data-ds="target" type="number" min="1" value="${DS.target}" style="width:60px"> cuộc/ngày</label></div>
<div class="ds-tiles">${tile('📞 Cuộc gọi', T.calls, [T.calls, P.calls], `TB ${(T.calls / wd).toFixed(1)}/ngày`)}${tile('✅ Liên lạc được', pctS(T.calls - T.dead, T.calls), null, `${T.calls - T.dead} cuộc`)}${tile('👍 Tích cực', T.pos, [T.pos, P.pos], `${pctS(T.pos, T.calls)} số cuộc`)}${tile('📄 Gửi báo giá', T.quote, [T.quote, P.quote])}${tile('🎉 Chốt đơn', T.win, [T.win, P.win])}${tile('👤 Nhận khách mới', T.newC, [T.newC, P.newC])}${tile('⏰ Gọi lại đúng hẹn', pctS(T.cbOk, T.cbDue), null, T.cbDue ? `${T.cbOk}/${T.cbDue} lần hẹn` : 'chưa có hẹn')}${tile('⚠️ Khách bị bỏ sót', T.late + T.stale, null, `${T.late} quá hẹn · ${T.stale} > 3 ngày`)}</div></div>
<div class="card" style="margin-top:10px"><b>🏆 Xếp hạng nhân viên</b> <span class="muted">– điểm 0–100: năng suất 35 · liên lạc được 15 · tỉ lệ tích cực 25 (≥ 30% là tối đa) · gọi lại đúng hẹn 15 · không bỏ sót khách 10 · ▲▼ so với ${esc(R.pLabel)}</span>
<div class="tbl" style="margin-top:8px"><table><thead><tr><th>#</th><th>Nhân viên</th><th>Điểm</th><th style="text-align:right">Cuộc gọi</th><th style="text-align:right">Liên lạc được</th><th style="text-align:right">Tích cực</th><th style="text-align:right">Báo giá / chốt</th><th style="text-align:right">Gọi lại đúng hẹn</th><th style="text-align:right">Bỏ sót</th><th>Kết quả gọi</th><th>Cần chú ý</th></tr></thead><tbody>
${rows.map(tr).join('') || '<tr><td colspan="11" class="muted" style="text-align:center;padding:16px">Chưa có dữ liệu cuộc gọi trong kỳ này.</td></tr>'}</tbody></table></div>
<div class="muted" style="margin-top:6px;font-size:11.5px">Kết quả gọi: ${RESULTS.map(([, l, c]) => `<span style="white-space:nowrap"><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${c};margin-right:3px"></i>${l}</span>`).join(' · ')} · 💤 giữ khách &gt; 3 ngày không gọi, không hẹn.</div></div>${chart}`;
  }
  // ---------- 🕘 Nhật ký hoạt động ----------
  const LG = { days: '1', who: '', action: '', rows: null, err: '', n60: null };
  // (admin) đếm thao tác trong 60 phút gần nhất – cập nhật mỗi phút
  async function count60() {
    if (S.role !== 'admin' || !S.user) return;
    const { data } = await sb.rpc('dg_web_log_list', { p_from: new Date(Date.now() - 36e5).toISOString(), p_email: null, p_action: null, p_limit: 2000 });
    if (!data) return;
    LG.n60 = data.length;
    const el = document.querySelector('nav.side a[data-v="log"] span');
    if (el) el.textContent = `${LG.n60.toLocaleString('vi-VN')} / 60′`;
  }
  setInterval(count60, 60e3);
  async function loadLog() {
    LG.rows = null;
    render();
    const from = LG.days ? new Date(Date.now() - Number(LG.days) * 864e5).toISOString() : null;
    const { data, error } = await sb.rpc('dg_web_log_list', { p_from: from, p_email: LG.who || null, p_action: LG.action || null, p_limit: 2000 });
    LG.err = error ? error.message : '';
    LG.rows = data || [];
    count60();
    render();
  }
  const LOG_ACTIONS = ['đăng nhập', 'đăng xuất', 'xem công ty', 'nhận khách', 'trả khách', 'thu hồi khách', 'ghi cuộc gọi', 'xoá công ty', 'khôi phục công ty', 'kết nối ERP', 'bỏ kết nối ERP', 'nhập MST', 'sửa diện tích', 'sửa công ty', 'in PDF', 'tải lại dữ liệu', 'tạo tài khoản', 'đổi quyền', 'đổi tên hiển thị', 'đặt lại mật khẩu', 'đổi mật khẩu', 'xoá tài khoản'];
  function logDetail(r) {
    const d = r.detail || {};
    if (r.action === 'ghi cuộc gọi') return `${resTag(d.res)}${d.contact ? ` 👤 ${esc(d.contact)}` : ''}${d.note ? ` · ${esc(d.note)}` : ''}${d.next ? ` · ⏰ ${esc(fmtT(d.next))}` : ''}`;
    if (r.action === 'thu hồi khách') return `của ${esc(d.cua || '')}`;
    if (r.action === 'nhập MST') return `${esc(d.cu || '—')} → <b>${esc(d.mst || '')}</b>`;
    if (r.action === 'sửa diện tích') return `${esc(d.cu ?? '—')} → <b>${esc(d.area ?? '')}</b> m²`;
    if (r.action === 'đổi quyền') return `${esc(ROLE_TXT[d.cu] || d.cu || '')} → <b>${esc(ROLE_TXT[d.moi] || d.moi || '')}</b>`;
    if (r.action === 'đổi tên hiển thị') return `${esc(d.cu || '—')} → <b>${esc(d.moi || '')}</b>`;
    if (r.action === 'sửa công ty') return `<span class="muted">${esc((d.fields || []).join(', '))}</span>`;
    if (r.action === 'tạo tài khoản') return esc(ROLE_TXT[d.role] || d.role || '');
    if (r.action === 'in PDF') return esc(d.title || '');
    return '';
  }
  function logHtml() {
    const sel = (k, opts) => `<select class="f" data-lg="${k}">${opts}</select>`;
    const rows = LG.rows;
    return `<div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px"><b style="font-size:15px">🕘 Nhật ký hoạt động</b>${LG.n60 != null ? `<span class="muted">· ${LG.n60} thao tác trong 60 phút gần nhất</span>` : ''}<span class="muted">${rows ? `${rows.length.toLocaleString('vi-VN')} thao tác` : '⏳ Đang tải…'}</span><span style="flex:1"></span>
${sel('days', [['1', 'Hôm nay'], ['7', '7 ngày'], ['30', '30 ngày'], ['', 'Tất cả']].map(([v, l]) => `<option value="${v}" ${LG.days === v ? 'selected' : ''}>${l}</option>`).join(''))}
${S.role === 'admin' ? sel('who', `<option value="">Người: tất cả</option>${(users || []).map((u) => `<option value="${esc(u.email)}" ${LG.who === u.email ? 'selected' : ''}>${esc(u.name || showLogin(u.email))}</option>`).join('')}`) : ''}
${sel('action', `<option value="">Thao tác: tất cả</option>${LOG_ACTIONS.map((a) => `<option ${LG.action === a ? 'selected' : ''}>${a}</option>`).join('')}`)}
<button class="btn" data-a="logreload">⟳</button></div>${LG.err ? `<div class="err">⚠️ ${esc(LG.err)}</div>` : ''}
<div class="tbl"><table><thead><tr><th>Thời gian</th><th>Người</th><th>Thao tác</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead><tbody>
${(rows || []).map((r) => `<tr><td style="white-space:nowrap">${ago(r.at)}</td><td>${esc(r.name || showLogin(r.email))}</td><td style="white-space:nowrap;font-weight:800">${esc(r.action)}</td><td>${r.target_id && store.mapsPlaces?.items[r.target_id] ? `<a href="#" data-a="hopen" data-id="${esc(r.target_id)}" style="font-weight:700">${esc((r.target_name || '').toLocaleUpperCase('vi'))}</a>` : esc(r.target_name || (r.target_id ? showLogin(r.target_id) : ''))}</td><td>${logDetail(r)}</td></tr>`).join('') || (rows ? '<tr><td colspan="5" class="muted" style="text-align:center;padding:14px">Chưa có thao tác nào.</td></tr>' : '')}
</tbody></table></div></div>`;
  }
  let users = null;
  let usersErr = '';
  async function loadUsers() {
    const { data, error } = await sb.rpc('dg_web_list');
    usersErr = error ? error.message : '';
    users = data || [];
    render();
  }
  function usersHtml() {
    if (!users) {
      loadUsers();
      return '<div class="card muted">⏳ Đang tải danh sách tài khoản…</div>';
    }
    const fmt = (t) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
    return `<div class="card" style="margin-bottom:12px"><b style="font-size:15px">➕ Tạo tài khoản</b>
<form id="uf" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px">
<label class="muted">Tên đăng nhập (hoặc email)<br><input class="f" name="u" required placeholder="vd. thanh.kd" style="width:200px"></label>
<label class="muted">Họ tên<br><input class="f" name="n" placeholder="vd. Nguyễn Văn Thành" style="width:200px"></label>
<label class="muted">Mật khẩu (≥ 6 ký tự)<br><input class="f" name="p" required minlength="6" style="width:160px" value="${esc(genPw())}"></label>
<label class="muted">Quyền<br><select class="f" name="r"><option value="editor">✏️ Xem + sửa (xoá, kết nối ERP, MST…)</option><option value="viewer">👁 Chỉ xem</option><option value="admin">🛡 Admin (sửa + quản lý tài khoản)</option></select></label>
<button class="btn pri" style="padding:5px 14px">Tạo</button></form>
<div class="muted" style="margin-top:6px">Gửi cho người dùng: link trang này + tên đăng nhập + mật khẩu. Họ có thể tự đổi mật khẩu sau khi đăng nhập (🔑).</div>
<div id="um" style="margin-top:6px;font-weight:700"></div></div>
<div class="card"><b style="font-size:15px">👥 Tài khoản (${users.length})</b>${usersErr ? `<div class="err">⚠️ ${esc(usersErr)}</div>` : ''}
<div class="tbl" style="margin-top:8px"><table><thead><tr><th>Tên đăng nhập</th><th>Họ tên</th><th>Quyền</th><th>Tạo lúc</th><th>Đăng nhập gần nhất</th><th></th></tr></thead><tbody>
${users.map((u) => `<tr><td><b>${esc(showLogin(u.email))}</b></td><td><input class="f" data-uname="${esc(u.email)}" value="${esc(u.name || '')}" placeholder="Nhập họ tên…" title="Tên hiển thị (người gọi, người nhận khách…) – sửa xong bấm ra ngoài / Enter là lưu" style="width:220px"></td>
<td><select class="f" data-role="${esc(u.email)}" ${u.email === S.user.email ? 'disabled' : ''}>${Object.entries(ROLE_TXT).map(([k, v]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
<td class="muted">${fmt(u.created_at)}${u.created_by ? `<br>bởi ${esc(showLogin(u.created_by))}` : ''}</td><td class="muted">${fmt(u.last_sign_in_at)}</td>
<td style="white-space:nowrap"><button class="btn" data-a="upw" data-e="${esc(u.email)}">🔑 Đặt lại mật khẩu</button> ${u.email === S.user.email ? '<span class="muted">(bạn)</span>' : `<button class="btn red" data-a="udel" data-e="${esc(u.email)}">🗑 Xoá</button>`}</td></tr>`).join('')}
</tbody></table></div></div>`;
  }
  function genPw() {
    const a = 'abcdefghjkmnpqrstuvwxyz23456789';
    const r = crypto.getRandomValues(new Uint32Array(8));
    return Array.from(r, (x) => a[x % a.length]).join('');
  }

  // ---------- sự kiện ----------
  app.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-a]');
    if (!t) return;
    e.preventDefault();
    const a = t.dataset.a;
    if (a === 'out') {
      await logAdd('đăng xuất');
      await sb.auth.signOut();
      S.user = null;
      users = null;
      return loginView();
    }
    if (a === 'pw') {
      const p = prompt('Mật khẩu mới (≥ 6 ký tự):');
      if (!p) return;
      const { error } = await sb.auth.updateUser({ password: p });
      if (!error) logAdd('đổi mật khẩu');
      return alert(error ? `Không đổi được: ${error.message}` : '✅ Đã đổi mật khẩu.');
    }
    if (a === 'tab') {
      S.tab = t.dataset.t;
      if (S.tab === 'users') {
        users = null;
        hideMaps();
      }
      if (S.tab.startsWith('doc:')) {
        hideMaps();
        if (!store.customersAll) pull('customersAll').then(render, () => {});
      }
      render();
      if (S.tab === 'list') mountMapsTab();
      return;
    }
    if (a === 'view') return setView(t.dataset.v);
    if (a === 'derp') { DC.erp = t.dataset.v; return render(); }
    if (a === 'dpg') { DC.page = Number(t.dataset.p) || 0; render(); return window.scrollTo(0, 0); }
    if (a === 'dpdf') return docPdf(t.dataset.id);
    if (a === 'dcp') {
      const r = store.docCompanies?.items?.[t.dataset.id]?.rows?.[Number(t.dataset.n)];
      if (!r) return;
      const e = dErp(r);
      const txt = [
        String(e?.name || r.name).toLocaleUpperCase('vi'),
        r.ind ? `Ngành: ${r.ind}` : '',
        dKcn(r) ? `KCN: ${dKcn(r)}` : '',
        ...(r.addrs || []).map((x) => `Địa chỉ: ${x}`),
        (r.phones || []).length ? `SĐT: ${r.phones.map(dPh).join(' / ')}` : '',
        (r.emails || []).length ? `Email: ${r.emails.join(' / ')}` : '',
        (r.webs || []).length ? `Web: ${r.webs.join(' / ')}` : '',
        e ? `ERP: ${e.code || ''}${e.staff?.name ? ` · NVKD ${e.staff.name}` : ''}` : '',
      ].filter(Boolean).join('\n');
      await navigator.clipboard.writeText(txt).then(() => (t.textContent = '✅ Đã chép'), () => (t.textContent = '⚠ Lỗi'));
      return setTimeout(() => (t.textContent = '📋 Copy'), 1500);
    }
    if (a === 'dcsv' || a === 'dcopy') return docExport(a, t);
    if (a === 'logreload') return loadLog();
    if (a === 'hopen') return openCall(t.dataset.id);
    if (a === 'upw') {
      const p = prompt(`Mật khẩu mới cho ${showLogin(t.dataset.e)} (≥ 6 ký tự):`, genPw());
      if (!p) return;
      const { error } = await sb.rpc('dg_web_set_password', { p_email: t.dataset.e, p_password: p });
      return alert(error ? `Lỗi: ${error.message}` : `✅ Đã đặt mật khẩu mới cho ${showLogin(t.dataset.e)}: ${p}`);
    }
    if (a === 'udel') {
      if (!confirm(`Xoá tài khoản ${showLogin(t.dataset.e)}? Người này sẽ không đăng nhập được nữa.`)) return;
      const { error } = await sb.rpc('dg_web_remove', { p_email: t.dataset.e });
      if (error) alert(`Lỗi: ${error.message}`);
      return loadUsers();
    }
  });
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'uf') return;
    e.preventDefault();
    const f = e.target;
    const m = document.getElementById('um');
    m.style.color = '#0f172a';
    m.textContent = '⏳ Đang tạo…';
    const pw = f.p.value;
    const { data, error } = await sb.rpc('dg_web_add', { p_login: f.u.value, p_password: pw, p_role: f.r.value, p_name: f.n.value.trim() || null });
    if (error) {
      m.style.color = '#b91c1c';
      m.textContent = `⚠️ ${error.message}`;
      return;
    }
    await loadUsers();
    const m2 = document.getElementById('um');
    m2.style.color = '#15803d';
    m2.textContent = `✅ Đã tạo – tên đăng nhập: ${showLogin(data)} · mật khẩu: ${pw}`;
  });
  app.addEventListener('input', (e) => {
    if (e.target.dataset.d === 'q') {
      DC.q = e.target.value;
      DC.page = 0;
      clearTimeout(DC.t);
      DC.t = setTimeout(() => {
        const pos = e.target.selectionStart;
        render();
        const i = app.querySelector('[data-d="q"]');
        i?.focus();
        i?.setSelectionRange(pos, pos);
      }, 250);
      return;
    }
    if (e.target.dataset.h !== 'q') return;
    HS.q = e.target.value;
    clearTimeout(HS.t);
    HS.t = setTimeout(() => {
      const pos = e.target.selectionStart;
      render();
      const i = app.querySelector('[data-h="q"]');
      i?.focus();
      i?.setSelectionRange(pos, pos);
    }, 300);
  });
  app.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset?.uname) e.target.blur();
  });
  app.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.df) {
      DC[el.dataset.df] = el.value;
      DC.page = 0;
      return render();
    }
    if (el.dataset.uname) {
      const u = users?.find((x) => x.email === el.dataset.uname);
      el.disabled = true;
      const { error } = await sb.rpc('dg_web_update', { p_email: el.dataset.uname, p_role: u?.role || 'viewer', p_name: el.value.trim() });
      if (error) alert(`Lỗi: ${error.message}`);
      if (el.dataset.uname === S.user.email) S.name = el.value.trim();
      return loadUsers();
    }
    if (el.dataset.ds) {
      DS[el.dataset.ds] = el.dataset.ds === 'target' ? Math.max(1, Number(el.value) || 40) : el.value;
      if (el.dataset.ds === 'target') try { localStorage.setItem('dgWeb:target', DS.target); } catch {}
      return render();
    }
    if (el.dataset.lg) {
      LG[el.dataset.lg] = el.value;
      return loadLog();
    }
    if (el.dataset.h && el.dataset.h !== 'q') {
      HS[el.dataset.h] = el.value;
      return render();
    }
    if (!el.dataset.role) return;
    const u = users?.find((x) => x.email === el.dataset.role);
    const { error } = await sb.rpc('dg_web_update', { p_email: el.dataset.role, p_role: el.value, p_name: u?.name || null });
    if (error) alert(`Lỗi: ${error.message}`);
    loadUsers();
  });
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT' && S.user) {
      S.user = null;
      loginView('Phiên đăng nhập đã hết – đăng nhập lại.');
    }
  });
  start();
})();
