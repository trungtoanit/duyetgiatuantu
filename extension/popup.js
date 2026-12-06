const $ = (id) => document.getElementById(id);
const form = $('form');

// ⤢ mở popup to trong tab riêng (popup bị Chrome giới hạn 800 × 600)
if (/[?&]full\b/.test(location.search)) {
  document.body.classList.add('full');
  $('expand').hidden = true;
} else {
  $('expand').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?full=1') });
    window.close();
  });
}

// "vừa xong", "3 phút trước", "2 giờ trước"…
function ago(ts) {
  if (!ts) return '–';
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} giờ trước` : new Date(ts).toLocaleString('vi-VN');
}

function render(data) {
  const { config, sha, version, scripts, status, userScriptsAvailable } = data;
  $('warn').hidden = userScriptsAvailable;
  $('repo').textContent = `${config.owner}/${config.repo} · ${config.branch}`;
  $('sha').textContent = sha ? sha.slice(0, 7) : '–';
  $('version').textContent = version || '–';
  $('lastCheck').textContent = ago(status.lastCheck);
  $('lastCheck').title = status.lastCheck ? new Date(status.lastCheck).toLocaleString('vi-VN') : '';
  $('error').textContent = status.error ? `Lỗi: ${status.error}` : '';

  const off = !!data.extOff;
  const bad = off || !userScriptsAvailable || !!status.error;
  $('pill').classList.toggle('err', bad);
  $('pillText').textContent = off ? 'Đã tắt' : !userScriptsAvailable ? 'Chưa bật' : status.error ? 'Có lỗi' : 'Đang chạy';
  if (document.activeElement !== $('optOn')) $('optOn').checked = !off;

  const usd = (n) => `$${(n || 0).toFixed(2)}`;
  if (data.spend) {
    const { today, month, remaining, balance } = data.spend;
    $('spendToday').textContent = usd(today);
    $('spendMonth').textContent = usd(month);
    const low = remaining != null && remaining < 5;
    $('remaining').textContent = remaining != null ? usd(remaining) : 'chưa nhập';
    $('remaining').classList.toggle('low', low);
    const pct = remaining != null && balance ? Math.max(0, Math.min(100, (remaining / balance) * 100)) : 0;
    $('remainBar').style.width = `${pct}%`;
    $('remainBar').classList.toggle('low', low);
    if (balance != null && !$('balance').value) $('balance').value = balance;
  } else {
    $('remaining').textContent = 'cần tải lại extension';
  }

  const ss = data.syncStatus || {};
  $('syncInfo').textContent = !data.syncEnabled
    ? 'Chưa bật – nhập Supabase URL, key và mật khẩu nhóm trong Cài đặt'
    : `🟢 Tự đồng bộ ngầm · kéo về ${ago(ss.lastPull)} · đẩy lên ${ago(ss.lastPush)}`;
  $('syncInfo').title = ss.pushed ? `Đã đẩy: ${Object.entries(ss.pushed).map(([k, v]) => `${k} ${v}`).join(', ')}` : '';
  $('syncAll').disabled = !data.syncEnabled;
  $('syncErr').textContent = ss.error ? `Lỗi đồng bộ: ${ss.error}` : '';

  const box = $('scripts');
  box.replaceChildren();
  for (const s of scripts) {
    const chip = document.createElement('span');
    chip.className = `chip${s.enabled === false ? ' off' : ''}`;
    chip.textContent = s.id;
    chip.title = s.matches.join(', ');
    box.append(chip);
  }
  if (!scripts.length) box.innerHTML = '<span class="muted">Chưa có script</span>';

  for (const [k, v] of Object.entries(config)) {
    if (form.elements[k] && document.activeElement !== form.elements[k]) form.elements[k].value = v;
  }
  showSecretTails();
  $('teamInfo').textContent = [
    data.hasTeamFile ? '✅ Kết nối đồng bộ lấy sẵn từ gói cài (team.json).' : '',
    data.teamShared ? '✅ Đang dùng Anthropic key chung của nhóm.' : '',
  ].filter(Boolean).join(' ');
}

// Ô mật khẩu / key: hiện vài ký tự cuối (…abcd · N ký tự) để biết đang lưu key nào mà không lộ cả key
function showSecretTails() {
  for (const inp of form.querySelectorAll('input[type="password"]')) {
    let tip = inp.parentElement.querySelector('.tail');
    if (!tip) {
      tip = document.createElement('span');
      tip.className = 'tail';
      tip.style.cssText = 'margin-left:6px;font-weight:600;color:#0f766e;font-family:ui-monospace,Menlo,monospace;font-size:11px';
      inp.before(tip);
      inp.addEventListener('input', showSecretTails);
    }
    const v = inp.value || '';
    tip.textContent = v ? `…${v.slice(-4)} · ${v.length} ký tự` : '(trống)';
  }
}

async function send(type) {
  render(await chrome.runtime.sendMessage({ type }));
}

$('sync').onclick = async () => {
  $('sync').disabled = true;
  $('sync').textContent = 'Đang cập nhật…';
  await send('syncNow');
  // Cập nhật xong → tự tải lại tab CRM đang mở để chạy bản mới
  // Tải lại MỌI tab CRM đang mở (tab cũ còn chạy bản script cũ sẽ ghi đè dữ liệu bằng định dạng cũ)
  const tabs = await chrome.tabs.query({ url: 'https://sale.tuantu.com.vn/*' });
  if (tabs.length) {
    $('sync').textContent = `Đang tải lại ${tabs.length} tab CRM…`;
    await Promise.all(tabs.map((t) => chrome.tabs.reload(t.id, { bypassCache: true }).catch(() => {})));
  }
  $('sync').disabled = false;
  $('sync').textContent = '⟳ Cập nhật ngay';
};

// Tab CRM / Zalo đang mở: tải lại để bật / tắt có hiệu lực ngay
const CRM_URLS = ['https://sale.tuantu.com.vn/*', 'https://quanly.baobidaiduong.com/*', 'https://chat.zalo.me/*'];
$('optOn').onchange = async (e) => {
  const on = e.target.checked;
  $('optOn').disabled = true;
  // Ghi trạng thái + gỡ script ngay từ popup (không phụ thuộc bản chạy nền)
  await chrome.storage.local.set({ extOff: !on });
  if (!on) await chrome.userScripts?.unregister().catch(() => {});
  const res = await chrome.runtime.sendMessage({ type: 'setEnabled', on });
  // Extension cài dạng thư mục: popup mới đọc từ ổ đĩa ngay nhưng phần chạy nền còn bản cũ (chưa biết công tắc)
  // → tải lại tab rồi tự khởi động lại extension để bản nền mới nhận trạng thái
  const oldBg = !('extOff' in (res || {}));
  const tabs = await chrome.tabs.query({ url: CRM_URLS }).catch(() => []);
  if (oldBg) {
    $('extHint').textContent = 'Đang khởi động lại extension…';
    await chrome.storage.local.set({ pendingTabReload: true });
    chrome.runtime.reload(); // bản nền mới chạy lên: đọc extOff, gỡ / đăng ký script; popup tự đóng
    return;
  }
  render(res);
  await Promise.all(tabs.map((t) => chrome.tabs.reload(t.id).catch(() => {})));
  $('extHint').textContent = `${on ? 'Đã bật' : 'Đã tắt'}${tabs.length ? ` · đã tải lại ${tabs.length} tab` : ''}`;
  $('optOn').disabled = false;
};

$('reload').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.reload(tab.id);
};

$('syncAll').onclick = async () => {
  $('syncAll').disabled = true;
  $('syncAll').textContent = '…';
  render(await chrome.runtime.sendMessage({ type: 'syncAll' }));
  $('syncAll').textContent = '↻';
};

$('saveBalance').onclick = async () => {
  const amount = Number($('balance').value);
  if (!Number.isFinite(amount)) return;
  render(await chrome.runtime.sendMessage({ type: 'setBalance', amount }));
};

$('openExt').onclick = () => {
  chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
};

form.onsubmit = async (e) => {
  e.preventDefault();
  const config = Object.fromEntries(new FormData(form));
  config.intervalMinutes = Number(config.intervalMinutes) || 1;
  await chrome.storage.sync.set({ config }); // background tự đồng bộ lại khi config đổi
  if ($('shareTeam').checked) {
    const { supabaseUrl, supabaseKey, teamSecret, ...shared } = config; // thông tin Supabase không đưa lên máy chủ
    await chrome.runtime.sendMessage({ type: 'shareTeam', ...shared });
  }
  setTimeout(() => send('getStatus'), 1500);
};

// ---- Tính năng trên CRM (lưu chung kho dữ liệu với script trên trang: chrome.storage.local "kv:*") ----
const KV = (k) => `kv:${k}`;
async function loadCrm() {
  const o = await chrome.storage.local.get([KV('settings'), KV('collectStatus'), KV('collected'), KV('fullCollect'), KV('quotes')]);
  const st = { auto: true, autoOpen: false, ...(o[KV('settings')] || {}) };
  $('optAuto').checked = !!st.auto;
  $('optAutoOpen').checked = !!st.autoOpen;
  const c = o[KV('collectStatus')];
  const n = Object.keys(o[KV('collected')] || {}).length;
  let text = `Đã thu thập ${n} báo giá`;
  if (c?.running && Date.now() - c.at < 120000) {
    text = c.current === 'phân tích'
      ? `Đang soạn gợi ý (${c.suggested})…`
      : /^danh sách/.test(c.current) ? `Đang đọc ${c.current}…` : `Đang đọc ${c.current} (${c.done}/${c.total})…`;
  } else if (c?.lastRun) {
    text += ` · lần cuối ${ago(c.lastRun)}: ${c.done} báo giá, ${c.suggested} gợi ý`;
  }
  $('collectStatus').textContent = text;
  const fc = o[KV('fullCollect')];
  const total = Object.keys(o[KV('quotes')] || {}).length;
  if (fc?.on) {
    $('fullStatus').textContent = `Đang thu thập toàn bộ: ${fc.listDone ? `đã đọc danh sách (${total} báo giá)` : 'đang đọc các trang danh sách…'}${c?.full && c.remaining != null ? ` · còn ${c.remaining} báo giá chưa đọc bình luận` : ''}`;
    $('fullCollect').textContent = '⏹ Dừng';
  } else {
    $('fullStatus').textContent = fc?.doneAt
      ? `Đã thu thập toàn bộ xong lúc ${new Date(fc.doneAt).toLocaleString('vi-VN')} (${total} báo giá)`
      : 'Đọc tất cả báo giá + bình luận và đẩy lên máy chủ (chạy liên tục tới khi xong)';
    $('fullCollect').textContent = '📦 Thu thập toàn bộ';
  }
}
async function saveSetting(patch) {
  const o = await chrome.storage.local.get(KV('settings'));
  await chrome.storage.local.set({ [KV('settings')]: { auto: true, autoOpen: false, ...(o[KV('settings')] || {}), ...patch } });
}
$('optAuto').onchange = (e) => saveSetting({ auto: e.target.checked });
$('optAutoOpen').onchange = (e) => saveSetting({ autoOpen: e.target.checked });
$('collectNow').onclick = async () => {
  await chrome.storage.local.set({ [KV('collectNow')]: Date.now() }); // tab CRM đang mở sẽ bắt đầu trong vài giây
  $('collectStatus').textContent = 'Đã yêu cầu – tab CRM đang mở sẽ bắt đầu trong vài giây…';
};
$('fullCollect').onclick = async () => {
  const o = await chrome.storage.local.get(KV('fullCollect'));
  const cur = o[KV('fullCollect')] || {};
  await chrome.storage.local.set({ [KV('fullCollect')]: cur.on ? { ...cur, on: false } : { on: true, startedAt: Date.now() } });
  loadCrm();
};
loadCrm();
setInterval(loadCrm, 2000);

// ---- Khung do script trên trang gửi tới: kv 'popupCards' = { <id>: { title, sub, chips:[{text,color}], rows:[{tag,tagColor,title,sub,right,rightColor,rightBg,url}], at } } ----
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let cardsSig = '';
const fKey = (id, g) => (g ? `${id}|${g}` : id);
var cardFilter = {}; // lọc theo chip của từng khung – lưu kv 'popupPrefs' (đồng bộ online giữa các máy)
let prefsAt = {};
async function loadPrefs() {
  const p = (await chrome.storage.local.get(KV('popupPrefs')))[KV('popupPrefs')] || {};
  for (const [k, v] of Object.entries(p)) {
    if (!k.startsWith('filter:') || !v) continue;
    const id = k.slice(7);
    if ((prefsAt[id] || 0) >= (v.at || 0)) continue;
    prefsAt[id] = v.at || 0;
    cardFilter = { ...cardFilter, [id]: v.v || '' };
  }
}
function savePref(id) {
  const at = Date.now();
  prefsAt[id] = at;
  chrome.runtime.sendMessage({ type: 'kv.merge', key: 'popupPrefs', patch: { [`filter:${id}`]: { v: cardFilter[id] || '', at } } }, () => void chrome.runtime.lastError);
}
// Tìm trong khung: không dấu, không phân biệt hoa thường, nhiều từ thì phải có đủ. Chỉ ẩn / hiện dòng, không vẽ lại để ô tìm không mất chữ khi gõ tiếng Việt
const cardQuery = {};
let composing = false;
const searchText = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
function applyCardSearch(id) {
  const box = [...$('cards').querySelectorAll('.pc-search')].find((x) => x.dataset.card === id);
  const list = box?.closest('.card').querySelector('.pc-list');
  if (!list) return;
  const words = searchText(cardQuery[id]).split(/\s+/).filter(Boolean);
  let n = 0;
  for (const row of list.querySelectorAll('.pc-row')) {
    const hit = words.every((w) => row.dataset.q.includes(w));
    row.classList.toggle('hide', !hit);
    if (hit) row.querySelector('.pc-no').textContent = ++n;
  }
  box.closest('.pc-find').querySelector('.pc-count').textContent = words.length ? `${n} kết quả` : '';
  list.querySelector('.pc-none')?.classList.toggle('hide', !words.length || n > 0);
}
async function loadCards() {
  if (composing) return;
  await loadPrefs().catch(() => {});
  const cards = (await chrome.storage.local.get(KV('popupCards')))[KV('popupCards')] || {};
  cardsData = cards;
  const list = Object.entries(cards).filter(([, c]) => c && Array.isArray(c.rows)).map(([id, c]) => ({ ...c, id }));
  const sig = JSON.stringify([list, cardFilter]);
  if (sig === cardsSig) return;
  const firstDraw = !cardsSig;
  const focused = document.activeElement?.classList?.contains('pc-search') ? document.activeElement : null;
  const focus = focused && { id: focused.dataset.card, at: focused.selectionStart };
  cardsSig = sig;
  document.body.classList.toggle('wide', list.length > 0);
  // bề rộng popup do script quyết định (card.width, tối đa 800 – giới hạn của Chrome)
  const w = Math.max(0, ...list.map((c) => Number(c.width) || 0));
  document.body.style.width = list.length ? `${Math.min(800, Math.max(560, w || 560))}px` : '';
  $('cards').innerHTML = list
    .map((c) => `<section class="card"><h2>${esc(c.title)}</h2>${c.sub ? `<div class="hint" style="margin:-4px 0 6px">${esc(c.sub)}</div>` : ''}
      ${[...new Set((c.chips || []).map((x) => x.g || ''))].map((g) => `<div class="pc-chips">${g && c.groups?.[g] ? `<span class="pc-glab">${esc(c.groups[g])}</span>` : ''}${c.chips.filter((x) => (x.g || '') === g).map((x) => {
        // chip có filter → bấm để lọc dòng (row.f chứa giá trị đó); bấm lại / chip filter '' → tất cả
        // nhóm chip (x.g, vd. khoảng chênh lệch) lọc độc lập, kết hợp với nhóm chính
        const fk = fKey(c.id, g);
        const on = x.filter != null && (cardFilter[fk] || '') === x.filter;
        return `<span class="pc-chip${x.filter != null ? ' fl' : ''}${on ? ' on' : ''}" ${x.filter != null ? `data-card="${esc(fk)}" data-f="${esc(x.filter)}"` : ''} style="color:${esc(x.color || '#334155')};${x.bg && !on ? `background:${esc(x.bg)};` : ''}${on ? `background:${esc(x.color || '#334155')};color:#fff` : ''}">${esc(x.text)}</span>`;
      }).join('')}</div>`).join('')}
      ${c.actions?.length ? `<div class="pc-chips">${c.actions.map((a, i) => `<button class="pc-act" data-card="${esc(c.id || '')}" data-ai="${i}" style="color:${esc(a.color || '#1d4ed8')}">${esc(a.label)}</button>`).join('')}</div>` : ''}
      <div class="pc-find"><input class="pc-search" type="search" data-card="${esc(c.id)}" value="${esc(cardQuery[c.id] || '')}" placeholder="🔍 Tìm mã báo giá, khách, sale, nội dung…"><span class="pc-count"></span></div>
      <div class="pc-list">${c.rows
        .filter((r) => [...new Set((c.chips || []).map((x) => x.g || ''))].every((g) => !cardFilter[fKey(c.id, g)] || (r.f || []).includes(cardFilter[fKey(c.id, g)])))
        .map((r, i) => `<div class="pc-row${r.unread === true ? ' unread' : r.unread === false ? ' read' : ''}" data-url="${esc(r.url || '')}" data-q="${esc(searchText([r.tag, r.title, r.sub, r.right].join(' ')))}" title="${r.unread === true ? 'Chưa đọc' : r.unread === false ? 'Đã đọc' : ''}"><span class="pc-no">${i + 1}</span>
          <span class="pc-tag" style="background:${esc(r.tagColor || '#64748b')}">${esc(r.tag || '')}</span>
          <span class="pc-main"><b>${esc(r.title)}</b><span class="s">${esc(r.sub || '')}</span></span>
          <span class="pc-right" style="color:${esc(r.rightColor || '#047857')};background:${esc(r.rightBg || '#ecfdf5')}">${esc(r.right || '')}</span></div>`)
        .join('') || '<div class="hint">Không có dữ liệu.</div>'}<div class="hint pc-none hide">Không thấy dòng nào trong bộ lọc đang chọn.</div></div></section>`)
    .join('');
  restoreCardScroll();
  list.forEach((c) => cardQuery[c.id] && applyCardSearch(c.id));
  const input = [...$('cards').querySelectorAll('.pc-search')].find((x) => x.dataset.card === focus?.id) || (firstDraw ? $('cards').querySelector('.pc-search') : null);
  input?.focus({ preventScroll: true });
  if (focus && input) input.setSelectionRange(focus.at, focus.at);
}
// Giữ vị trí cuộn của từng danh sách (giữa các lần vẽ lại và các lần mở popup), theo khung + chip lọc
const scrollKey = (id) => `pcScroll:${id}:${Object.keys(cardFilter).filter((k) => k === id || k.startsWith(`${id}|`)).sort().map((k) => cardFilter[k] || '').join(':')}`;
function restoreCardScroll() {
  const lists = [...$('cards').querySelectorAll('.pc-list')];
  const ids = Object.entries(cardsData).filter(([, c]) => c && Array.isArray(c.rows)).map(([id]) => id);
  lists.forEach((el, i) => {
    const id = ids[i];
    if (!id) return;
    el.dataset.card = id;
    let y = 0;
    try {
      y = Number(localStorage.getItem(scrollKey(id))) || 0;
    } catch {}
    if (!cardQuery[id]) el.scrollTop = y;
    if (!el.dataset.sc) {
      el.dataset.sc = '1';
      el.addEventListener('scroll', () => {
        if (cardQuery[id]) return; // đang tìm: không ghi đè vị trí cuộn của danh sách đầy đủ
        try {
          localStorage.setItem(scrollKey(id), String(el.scrollTop));
        } catch {}
      }, { passive: true });
    }
  });
}
$('cards').addEventListener('compositionstart', () => (composing = true));
$('cards').addEventListener('compositionend', () => (composing = false));
$('cards').addEventListener('input', (e) => {
  if (!e.target.classList.contains('pc-search')) return;
  const id = e.target.dataset.card;
  const had = !!cardQuery[id];
  cardQuery[id] = e.target.value;
  applyCardSearch(id);
  const list = e.target.closest('.card').querySelector('.pc-list');
  if (cardQuery[id]) list.scrollTop = 0;
  else if (had) restoreCardScroll();
});
// Nút hành động của khung: { label, copy } → chép chữ vào bộ nhớ tạm
let cardsData = {};
$('cards').addEventListener('click', async (e) => {
  const fc = e.target.closest('.pc-chip.fl');
  if (fc) {
    const id = fc.dataset.card;
    cardFilter = { ...cardFilter, [id]: cardFilter[id] === fc.dataset.f ? '' : fc.dataset.f };
    savePref(id);
    loadCards();
    return;
  }
  const act = e.target.closest('.pc-act');
  if (act) {
    const a = cardsData[act.dataset.card]?.actions?.[Number(act.dataset.ai)];
    if (a?.copy != null) {
      try {
        // có copyHtml → chép kèm định dạng (đậm, màu) để dán vào Zalo giữ nguyên kiểu
        if (a.copyHtml && window.ClipboardItem)
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([String(a.copy)], { type: 'text/plain' }), 'text/html': new Blob([String(a.copyHtml)], { type: 'text/html' }) })]);
        else await navigator.clipboard.writeText(String(a.copy));
        const t = act.textContent;
        act.textContent = '✅ Đã chép';
        setTimeout(() => (act.textContent = t), 1500);
      } catch {}
    }
    return;
  }
  const url = e.target.closest('.pc-row')?.dataset.url;
  if (url && /^https:\/\//.test(url)) chrome.tabs.create({ url });
});
loadCards();
setInterval(loadCards, 2000);

send('getStatus');
