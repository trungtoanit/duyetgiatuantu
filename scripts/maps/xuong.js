// 🏭 Vẽ viền NHÀ XƯỞNG LỚN (mặc định ≥ 2.000 m²) trên Google Maps – chạy trong world USER_SCRIPT trên www.google.com/maps (chỉ vẽ đè, không sửa gì).
// Nguồn ranh nhà: Overture Maps (dữ liệu mở – gồm Google Open Buildings / Microsoft / OpenStreetMap), tệp buildings.pmtiles đọc theo từng ô
// zoom 14 (~2,4 km) bằng HTTP Range – chỉ gửi vị trí ô bản đồ đang xem, không gửi dữ liệu nào khác.
// Mỗi ô: giải nén → đọc vector tile → cắt đa giác theo mép ô → tính diện tích (m²) → chỉ giữ nhà ≥ 500 m² (lưu chrome.storage 60 ngày).
// Nhà nằm vắt 2 ô: cộng diện tích các mảnh cùng id. Vẽ lớp SVG theo phép chiếu Web Mercator từ tâm + zoom trên URL (@lat,lng,zoom);
// đang kéo / cuộn thì ẩn, dừng thì vẽ lại. Bấm vào 1 xưởng → thẻ diện tích + toạ độ (copy / mở điểm đó).
(() => {
  if (window.top !== window || window.__dgXuong) return;
  window.__dgXuong = true;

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
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (n) => Math.round(n).toLocaleString('vi-VN');

  const Z = 14; // mức zoom của ô dữ liệu (mức cao nhất của Overture – các mức thấp hơn bị lược bớt nhà)
  const EXT = 4096;
  const KEEP = 500; // m² – giữ lại nhà từ cỡ này (ngưỡng hiển thị chọn được: 1.000 / 2.000 / 5.000 / 10.000)
  const MAX_TILES = 40; // khung nhìn rộng hơn → yêu cầu phóng gần
  const TTL = 60 * 86400e3;
  const REL_DEF = '2026-11-18.0';
  let on = localStorage.getItem('dgXgOn') === '1';
  let minArea = Number(localStorage.getItem('dgXgMin')) || 2000;

  // ---------- đọc PMTiles v3 ----------
  let pmUrl = '';
  let H = null;
  const dirs = new Map();
  async function pmInit() {
    if (H) return;
    let rel = '';
    try {
      const c = JSON.parse(localStorage.getItem('dgXgRel') || 'null');
      if (c && Date.now() - c.at < 3 * 86400e3) rel = c.rel;
    } catch {}
    if (!rel) {
      try {
        rel = (await (await fetch('https://stac.overturemaps.org/catalog.json')).json()).latest || '';
        if (rel) localStorage.setItem('dgXgRel', JSON.stringify({ rel, at: Date.now() }));
      } catch {}
    }
    pmUrl = `https://tiles.overturemaps.org/${rel || REL_DEF}/buildings.pmtiles`;
    const b = await rng(0, 127);
    if (String.fromCharCode(...b.subarray(0, 7)) !== 'PMTiles') throw new Error('Tệp ranh nhà không đúng định dạng');
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const u64 = (o) => Number(dv.getBigUint64(o, true));
    H = { rootO: u64(8), rootL: u64(16), leafO: u64(40), dataO: u64(56), ic: b[97], tc: b[98] };
  }
  async function rng(o, l) {
    const r = await fetch(pmUrl, { headers: { Range: `bytes=${o}-${o + l - 1}` } });
    if (!r.ok) {
      if (r.status === 404 || r.status === 403) localStorage.removeItem('dgXgRel'); // bản phát hành cũ đã gỡ → lần sau lấy bản mới
      throw new Error(`Máy chủ ranh nhà báo lỗi ${r.status}`);
    }
    return new Uint8Array(await r.arrayBuffer());
  }
  const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  async function readDir(o, l) {
    const k = `${o}:${l}`;
    if (dirs.has(k)) return dirs.get(k);
    const job = (async () => {
      let b = await rng(o, l);
      if (H.ic === 2) b = await gunzip(b);
      let p = 0;
      const vi = () => {
        let r = 0;
        let s = 1;
        let c;
        do {
          c = b[p++];
          r += (c & 127) * s;
          s *= 128;
        } while (c >= 128);
        return r;
      };
      const n = vi();
      const ids = new Float64Array(n);
      const rl = new Uint32Array(n);
      const ln = new Uint32Array(n);
      const of = new Float64Array(n);
      let last = 0;
      for (let i = 0; i < n; i++) ids[i] = last += vi();
      for (let i = 0; i < n; i++) rl[i] = vi();
      for (let i = 0; i < n; i++) ln[i] = vi();
      for (let i = 0; i < n; i++) {
        const v = vi();
        of[i] = v === 0 && i > 0 ? of[i - 1] + ln[i - 1] : v - 1;
      }
      return { ids, rl, ln, of };
    })();
    dirs.set(k, job);
    job.catch(() => dirs.delete(k));
    return job;
  }
  // số thứ tự ô theo đường cong Hilbert (chuẩn PMTiles)
  const tileId = (z, x, y) => {
    const n = 2 ** z;
    let d = 0;
    for (let s = n / 2; s >= 1; s /= 2) {
      const rx = (x & s) > 0 ? 1 : 0;
      const ry = (y & s) > 0 ? 1 : 0;
      d += s * s * ((3 * rx) ^ ry);
      if (ry === 0) {
        if (rx === 1) {
          x = n - 1 - x;
          y = n - 1 - y;
        }
        [x, y] = [y, x];
      }
    }
    return (4 ** z - 1) / 3 + d;
  };
  async function pmTile(x, y) {
    await pmInit();
    const t = tileId(Z, x, y);
    let o = H.rootO;
    let l = H.rootL;
    for (let depth = 0; depth < 4; depth++) {
      const d = await readDir(o, l);
      let lo = 0;
      let hi = d.ids.length - 1;
      let i = -1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (d.ids[m] <= t) {
          i = m;
          lo = m + 1;
        } else hi = m - 1;
      }
      if (i < 0) return null;
      if (d.rl[i] === 0) {
        o = H.leafO + d.of[i];
        l = d.ln[i];
        continue;
      }
      if (t - d.ids[i] >= d.rl[i]) return null;
      const b = await rng(H.dataO + d.of[i], d.ln[i]);
      return H.tc === 2 ? gunzip(b) : b;
    }
    return null;
  }

  // ---------- đọc vector tile (MVT) → đa giác của lớp "building" ----------
  function mvtPolys(b) {
    let p = 0;
    const vi = () => {
      let r = 0;
      let s = 1;
      let c;
      do {
        c = b[p++];
        r += (c & 127) * s;
        s *= 128;
      } while (c >= 128);
      return r;
    };
    const skip = (w) => {
      if (w === 0) vi();
      else if (w === 1) p += 8;
      else if (w === 2) p += vi();
      else if (w === 5) p += 4;
    };
    const td = new TextDecoder();
    const out = [];
    while (p < b.length) {
      const tag = vi();
      if (tag >> 3 !== 3 || (tag & 7) !== 2) {
        skip(tag & 7);
        continue;
      }
      const end = vi() + p;
      const keys = [];
      const vals = [];
      const feats = [];
      while (p < end) {
        const t = vi();
        const f = t >> 3;
        const w = t & 7;
        if (f === 3 && w === 2) {
          const n = vi();
          keys.push(td.decode(b.subarray(p, p + n)));
          p += n;
        } else if (f === 4 && w === 2) {
          // chỉ cần giá trị chuỗi (id) – loại khác bỏ qua
          const e = vi() + p;
          let v = null;
          while (p < e) {
            const t2 = vi();
            if (t2 >> 3 === 1 && (t2 & 7) === 2) {
              const m = vi();
              v = m <= 64 ? td.decode(b.subarray(p, p + m)) : '';
              p += m;
            } else skip(t2 & 7);
          }
          vals.push(v);
        } else if (f === 2 && w === 2) {
          const e = vi() + p;
          const F = { type: 0, tags: [], geom: [] };
          while (p < e) {
            const t2 = vi();
            const f2 = t2 >> 3;
            const w2 = t2 & 7;
            if (f2 === 3 && w2 === 0) F.type = vi();
            else if (f2 === 2 && w2 === 2) {
              const e2 = vi() + p;
              while (p < e2) F.tags.push(vi());
            } else if (f2 === 4 && w2 === 2) {
              const e2 = vi() + p;
              while (p < e2) F.geom.push(vi());
            } else skip(w2);
          }
          if (F.type === 3) feats.push(F);
        } else skip(w);
      }
      const ik = keys.indexOf('id');
      for (const F of feats) {
        let id = '';
        for (let i = 0; i < F.tags.length; i += 2) if (F.tags[i] === ik) id = vals[F.tags[i + 1]] || '';
        // lệnh vẽ: MoveTo(1) / LineTo(2) / ClosePath(7), toạ độ zigzag cộng dồn
        const rings = [];
        let x = 0;
        let y = 0;
        let cur = null;
        const g = F.geom;
        for (let i = 0; i < g.length; ) {
          const c = g[i++];
          const cmd = c & 7;
          const n = c >> 3;
          if (cmd === 7) {
            if (cur) rings.push(cur);
            cur = null;
            continue;
          }
          for (let k = 0; k < n; k++) {
            const a = g[i++];
            const b2 = g[i++];
            x += (a >> 1) ^ -(a & 1);
            y += (b2 >> 1) ^ -(b2 & 1);
            if (cmd === 1) {
              if (cur) rings.push(cur);
              cur = [[x, y]];
            } else cur?.push([x, y]);
          }
        }
        if (cur) rings.push(cur);
        out.push({ id, rings });
      }
    }
    return out;
  }
  // cắt 1 vòng theo khung ô [0, EXT] (Sutherland–Hodgman) – nhà vắt 2 ô có mặt ở cả 2, cắt đúng mép để cộng diện tích không trùng
  function clipRing(r) {
    let need = false;
    for (const [x, y] of r) if (x < 0 || x > EXT || y < 0 || y > EXT) need = true;
    if (!need) return r;
    const edges = [
      [0, 0, 1],
      [0, EXT, -1],
      [1, 0, 1],
      [1, EXT, -1],
    ];
    let pts = r;
    for (const [ax, lim, sg] of edges) {
      const inp = pts;
      pts = [];
      const inside = (q) => (q[ax] - lim) * sg >= 0;
      for (let i = 0; i < inp.length; i++) {
        const a = inp[(i + inp.length - 1) % inp.length];
        const c = inp[i];
        const ia = inside(a);
        const ic = inside(c);
        if (ia !== ic) {
          const t = (lim - a[ax]) / (c[ax] - a[ax]);
          const q = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
          q[ax] = lim;
          pts.push([Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]);
        }
        if (ic) pts.push(c);
      }
      if (pts.length < 3) return null;
    }
    return pts;
  }
  const sArea = (r) => {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
    return a / 2;
  };
  const tileLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;
  // 1 ô → danh sách [id rút gọn, diện tích m² (phần trong ô), chạm mép ô 0/1, các vòng [x0,y0,x1,y1…]]
  function tileList(bytes, y) {
    const mpu = (40075016.686 * Math.cos((tileLat(y + 0.5) * Math.PI) / 180)) / 2 ** Z / EXT;
    const list = [];
    for (const f of mvtPolys(bytes)) {
      let a = 0;
      let edge = 0;
      const rings = [];
      for (const r0 of f.rings) {
        const r = clipRing(r0);
        if (!r) continue;
        if (r !== r0) edge = 1;
        a += sArea(r);
        rings.push(r.flat());
      }
      const m2 = Math.abs(a) * mpu * mpu;
      if (!rings.length || m2 < (edge ? 80 : KEEP)) continue;
      list.push([f.id.slice(0, 13), Math.round(m2), edge, rings]);
    }
    return list;
  }

  // ---------- nạp ô: bộ nhớ → chrome.storage → mạng ----------
  const tiles = new Map(); // "x:y" → list
  const pending = new Map();
  let fail = '';
  let failAt = 0;
  const sKey = (k) => `xg1:${k}`;
  async function loadTile(x, y) {
    const k = `${x}:${y}`;
    if (tiles.has(k)) return;
    if (pending.has(k)) return pending.get(k);
    const job = (async () => {
      try {
        const c = (await call({ type: 'store.get', keys: [sKey(k)] }).catch(() => null))?.[sKey(k)];
        if (c?.list && Date.now() - c.at < TTL) {
          tiles.set(k, c.list);
          upSoon();
          return;
        }
        const b = await pmTile(x, y);
        const list = b ? tileList(b, y) : [];
        tiles.set(k, list);
        upSoon();
        call({ type: 'store.set', values: { [sKey(k)]: { at: Date.now(), list } } }).catch(() => {});
        fail = '';
      } catch (e) {
        fail = String(e?.message || e);
        failAt = Date.now();
      } finally {
        pending.delete(k);
      }
    })();
    pending.set(k, job);
    return job;
  }

  // ---------- ☁️ đẩy xưởng lớn đã tải lên Supabase (kv 'xuongLon' – đồng bộ dg_items) + gắn diện tích cho công ty (kv 'mapsPlaces') ----------
  // Mỗi xưởng ≥ 2.000 m²: { m2, lat, lng (tâm khung bao), poly: vòng ngoài rút gọn [[lat,lng]…], at }. Chỉ gửi xưởng mới / đổi diện tích.
  // Công ty có toạ độ nằm trong 1 nhà (≥ 500 m²) đã tải → area theo Overture (giữ số nhập tay; OSM thì chỉ thay khi chưa có / nhà gần nhất / nhỏ hơn).
  const BIG = 2000;
  const W = 2 ** Z;
  const toLL = (tx, ty, px, py) => {
    const wy = (ty + py / EXT) / W;
    return [Math.round(((Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180) / Math.PI) * 1e6) / 1e6, Math.round((((tx + px / EXT) / W) * 360 - 180) * 1e6) / 1e6];
  };
  const groupAll = () => {
    const by = new Map();
    for (const [k, list] of tiles) {
      const [x, y] = k.split(':').map(Number);
      for (const it of list) {
        const key = it[2] ? it[0] : `${x}:${y}:${it[0]}`;
        let g = by.get(key);
        if (!g) by.set(key, (g = { id: it[0], m2: 0, parts: [] }));
        g.m2 += it[1];
        g.parts.push([x, y, it[3]]);
      }
    }
    return by;
  };
  let sent = null; // id → m2 đã có trên máy chủ
  let upBusy = false;
  let upTimer = 0;
  let upTiles = -1;
  let upMsg = '';
  const upSoon = () => {
    clearTimeout(upTimer);
    upTimer = setTimeout(() => upload().catch(() => {}), 4000);
  };
  async function upload() {
    if (upBusy || tiles.size === upTiles) return;
    upBusy = true;
    try {
      upTiles = tiles.size;
      if (!sent) {
        sent = {};
        const cur = (await call({ type: 'kv.get', key: 'xuongLon' }).catch(() => null)) || {};
        for (const [id, v] of Object.entries(cur)) if (v?.m2) sent[id] = v.m2;
      }
      const by = groupAll();
      const patch = {};
      let n = 0;
      for (const g of by.values()) {
        if (g.m2 < BIG || g.id.length < 6) continue;
        const id = g.id;
        if (sent[id] && Math.abs(sent[id] - g.m2) <= g.m2 * 0.02) continue;
        let la0 = 90, la1 = -90, ln0 = 180, ln1 = -180;
        let best = null;
        let bestN = 0;
        for (const [tx, ty, rings] of g.parts)
          for (const r of rings) {
            const pts = [];
            for (let i = 0; i < r.length; i += 2) {
              const ll = toLL(tx, ty, r[i], r[i + 1]);
              pts.push(ll);
              if (ll[0] < la0) la0 = ll[0];
              if (ll[0] > la1) la1 = ll[0];
              if (ll[1] < ln0) ln0 = ll[1];
              if (ll[1] > ln1) ln1 = ll[1];
            }
            if (pts.length > bestN) (best = pts), (bestN = pts.length);
          }
        const step = Math.max(1, Math.ceil(bestN / 40));
        patch[id] = { m2: g.m2, lat: Math.round(((la0 + la1) / 2) * 1e6) / 1e6, lng: Math.round(((ln0 + ln1) / 2) * 1e6) / 1e6, poly: (best || []).filter((_, i) => i % step === 0), src: 'overture', at: Date.now() };
        sent[id] = g.m2;
        n++;
      }
      const ids = Object.keys(patch);
      for (let i = 0; i < ids.length; i += 200) await call({ type: 'kv.merge', key: 'xuongLon', patch: Object.fromEntries(ids.slice(i, i + 200).map((k) => [k, patch[k]])) });
      // công ty nằm trong nhà đã tải
      const places = (await call({ type: 'kv.get', key: 'mapsPlaces' }).catch(() => null)) || {};
      const cp = {};
      for (const c of Object.values(places)) {
        if (!c?.id || !(c.lat && c.lng) || c.areaSrc === 'tay' || c.areaSrc === 'overture' || c.areaSrc === 'xg-tay') continue;
        const s = Math.min(Math.max(Math.sin((c.lat * Math.PI) / 180), -0.9999), 0.9999);
        const fx = ((c.lng + 180) / 360) * W;
        const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * W;
        const tx = Math.floor(fx);
        const ty = Math.floor(fy);
        const list = tiles.get(`${tx}:${ty}`);
        if (!list) continue;
        const px = (fx - tx) * EXT;
        const py = (fy - ty) * EXT;
        let hit = null;
        for (const it of list) for (const r of it[3]) if (inRing(r, px, py) && (!hit || it[1] > hit[1])) hit = it;
        if (!hit) continue;
        const m2 = hit[2] ? by.get(hit[0])?.m2 || hit[1] : hit[1];
        if (c.area > 0 && c.areaSrc === 'osm' && c.area >= m2 * 0.98) continue;
        cp[c.id] = { ...c, area: m2, areaSrc: 'overture', xgId: hit[0], areaTry: Date.now() };
      }
      if (Object.keys(cp).length) await call({ type: 'kv.merge', key: 'mapsPlaces', patch: cp });
      if (n || Object.keys(cp).length) upMsg = `☁️ +${n} xưởng${Object.keys(cp).length ? ` · 📐 ${Object.keys(cp).length} cty` : ''}`;
      chip();
    } finally {
      upBusy = false;
    }
  }

  // ---------- khung nhìn + phép chiếu (giống lớp Viền KCN) ----------
  function mapView() {
    const m = decodeURIComponent(location.href).match(/@(-?\d+\.\d+),(-?\d+\.\d+),(\d+(?:\.\d+)?)(z|m)/);
    if (!m) return null;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    const cv = [...document.querySelectorAll('canvas')].map((c) => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const r = cv && cv.width > 200 ? cv : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
    // "…z" = mức zoom; "…m" (vệ tinh) = chiều cao vùng nhìn theo mét → đổi ra zoom
    const z = m[4] === 'z' ? Number(m[3]) : Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180) * r.height) / Number(m[3]));
    return { lat, lng, z, r };
  }
  const proj = (lat, lng, z) => {
    const s = 256 * 2 ** z;
    const sin = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
    return [((lng + 180) / 360) * s, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s];
  };
  // khung nhìn → { ox, oy: gốc màn hình của toạ độ thế giới, k: px màn hình / đơn vị ô, x0..y1: dải ô zoom 14 }
  function frame(v) {
    const [cx, cy] = proj(v.lat, v.lng, v.z);
    const ox = v.r.left + v.r.width / 2 - cx;
    const oy = v.r.top + v.r.height / 2 - cy;
    const tpx = 256 * 2 ** (v.z - Z); // px màn hình của 1 ô zoom 14
    const pad = 0.08;
    return {
      ox,
      oy,
      tpx,
      x0: Math.floor((cx - v.r.width * (0.5 + pad)) / tpx),
      x1: Math.floor((cx + v.r.width * (0.5 + pad)) / tpx),
      y0: Math.floor((cy - v.r.height * (0.5 + pad)) / tpx),
      y1: Math.floor((cy + v.r.height * (0.5 + pad)) / tpx),
    };
  }

  // ---------- ✏️ xưởng vẽ tay (nguồn Overture thiếu) – kv 'xuongLon' src 'tay' (đồng bộ Supabase, cả nhóm cùng thấy) ----------
  let manual = {}; // id → { m2, lat, lng, poly: [[lat,lng]…], src: 'tay', by, at }
  let drawing = null; // đang vẽ: [[lat,lng]…]
  const toScr = (v, la, ln) => {
    const [cx, cy] = proj(v.lat, v.lng, v.z);
    const [x, y] = proj(la, ln, v.z);
    return [x - cx + v.r.left + v.r.width / 2, y - cy + v.r.top + v.r.height / 2];
  };
  const scrLL = (v, X, Y) => {
    const [cx, cy] = proj(v.lat, v.lng, v.z);
    const s = 256 * 2 ** v.z;
    const wx = cx + X - (v.r.left + v.r.width / 2);
    const wy = cy + Y - (v.r.top + v.r.height / 2);
    return [Math.round(((Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / s))) * 180) / Math.PI) * 1e7) / 1e7, Math.round(((wx / s) * 360 - 180) * 1e7) / 1e7];
  };
  const llArea = (pts) => {
    if (pts.length < 3) return 0;
    const la0 = (pts[0][0] * Math.PI) / 180;
    const q = pts.map(([la, ln]) => [((ln * Math.PI) / 180) * 6371000 * Math.cos(la0), ((la * Math.PI) / 180) * 6371000]);
    let a = 0;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) a += q[j][0] * q[i][1] - q[i][0] * q[j][1];
    return Math.round(Math.abs(a) / 2);
  };
  const inLL = (pts, la, ln) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (pts[i][0] > la !== pts[j][0] > la && ln < ((pts[j][1] - pts[i][1]) * (la - pts[i][0])) / (pts[j][0] - pts[i][0]) + pts[i][1]) c = !c;
    return c;
  };
  async function loadManual() {
    const all = (await call({ type: 'kv.get', key: 'xuongLon' }).catch(() => null)) || {};
    const m = {};
    for (const [id, v] of Object.entries(all)) if (v?.src === 'tay' && !v.deleted && v.poly?.length > 2) m[id] = { ...v, id };
    manual = m;
  }
  // công ty nằm trong xưởng vẽ tay → gắn diện tích (giữ số công ty nhập tay)
  async function matchManual(rec) {
    const places = (await call({ type: 'kv.get', key: 'mapsPlaces' }).catch(() => null)) || {};
    const cp = {};
    for (const c of Object.values(places)) if (c?.id && c.lat && c.lng && c.areaSrc !== 'tay' && inLL(rec.poly, c.lat, c.lng)) cp[c.id] = { ...c, area: rec.m2, areaSrc: 'xg-tay', xgId: rec.id, areaTry: Date.now() };
    if (Object.keys(cp).length) await call({ type: 'kv.merge', key: 'mapsPlaces', patch: cp });
    return Object.keys(cp).length;
  }
  async function saveDrawing() {
    if (!drawing || drawing.length < 3) return;
    const poly = drawing;
    drawing = null;
    const id = `tay${Date.now().toString(36)}`;
    const me = (await call({ type: 'kv.get', key: 'me' }).catch(() => null))?.name || '';
    const la = poly.map((p) => p[0]);
    const ln = poly.map((p) => p[1]);
    const rec = { m2: llArea(poly), lat: Math.round(((Math.min(...la) + Math.max(...la)) / 2) * 1e6) / 1e6, lng: Math.round(((Math.min(...ln) + Math.max(...ln)) / 2) * 1e6) / 1e6, poly, src: 'tay', by: me, at: Date.now() };
    manual[id] = { ...rec, id };
    draw();
    await call({ type: 'kv.merge', key: 'xuongLon', patch: { [id]: rec } });
    const n = await matchManual({ ...rec, id }).catch(() => 0);
    upMsg = `✋ Đã lưu xưởng ${fmt(rec.m2)} m²${n ? ` · 📐 ${n} cty` : ''}`;
    chip();
  }

  // ---------- vẽ ----------
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.id = 'dg-xuong';
  svg.setAttribute('style', 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:6;overflow:visible');
  const color = (m2) => (m2 >= 10000 ? '#ef4444' : m2 >= 5000 ? '#f59e0b' : '#22c55e');
  let shown = []; // nhà đang vẽ: { id, m2, parts: [[x:y key, rings]], bbox màn hình, cx, cy }
  let state = '';
  function draw() {
    if (!on) {
      svg.innerHTML = '';
      shown = [];
      return chip();
    }
    const v = mapView();
    if (!v) {
      svg.innerHTML = '';
      shown = [];
      state = 'Không đọc được vị trí bản đồ';
      return chip();
    }
    if (!svg.isConnected) document.body.append(svg);
    const f = frame(v);
    // gom các mảnh cùng id (nhà vắt nhiều ô) – lấy mọi ô đã nạp nằm trong khung
    const by = new Map();
    for (let x = f.x0; x <= f.x1; x++)
      for (let y = f.y0; y <= f.y1; y++) {
        const list = tiles.get(`${x}:${y}`);
        if (!list) continue;
        for (const it of list) {
          const key = it[2] ? it[0] : `${x}:${y}:${it[0]}`;
          let g = by.get(key);
          if (!g) by.set(key, (g = { id: it[0], m2: 0, parts: [] }));
          g.m2 += it[1];
          g.parts.push([x, y, it[3]]);
        }
      }
    const k = f.tpx / EXT;
    let html = '';
    let labels = '';
    shown = [];
    const R = v.r;
    for (const g of by.values()) {
      if (g.m2 < minArea) continue;
      let fill = '';
      let line = '';
      let bx0 = 1e9;
      let by0 = 1e9;
      let bx1 = -1e9;
      let by1 = -1e9;
      const scr = [];
      for (const [tx, ty, rings] of g.parts) {
        const X0 = tx * f.tpx + f.ox;
        const Y0 = ty * f.tpx + f.oy;
        for (const r of rings) {
          const pts = [];
          const n = r.length / 2;
          for (let i = 0; i < n; i++) {
            const X = X0 + r[2 * i] * k;
            const Y = Y0 + r[2 * i + 1] * k;
            pts.push(X, Y);
            if (X < bx0) bx0 = X;
            if (X > bx1) bx1 = X;
            if (Y < by0) by0 = Y;
            if (Y > by1) by1 = Y;
            fill += `${i ? 'L' : 'M'}${X.toFixed(1)},${Y.toFixed(1)}`;
          }
          fill += 'Z';
          // viền: bỏ các đoạn nằm trên mép ô (chỗ nối 2 mảnh của cùng 1 nhà)
          let pen = false;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const ax = r[2 * i];
            const ay = r[2 * i + 1];
            const bx = r[2 * j];
            const bY = r[2 * j + 1];
            const onEdge = (ax === bx && (ax === 0 || ax === EXT)) || (ay === bY && (ay === 0 || ay === EXT));
            if (onEdge) {
              pen = false;
              continue;
            }
            if (!pen) line += `M${pts[2 * i].toFixed(1)},${pts[2 * i + 1].toFixed(1)}`;
            line += `L${pts[2 * j].toFixed(1)},${pts[2 * j + 1].toFixed(1)}`;
            pen = true;
          }
          scr.push(pts);
        }
      }
      if (bx1 < R.left || bx0 > R.right || by1 < R.top || by0 > R.bottom) continue;
      const col = color(g.m2);
      html += `<path d="${fill}" fill="${col}" fill-opacity=".3" fill-rule="evenodd"/><path d="${line}" fill="none" stroke="#fff" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round" stroke-opacity=".85"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
      const cx = (bx0 + bx1) / 2;
      const cy = (by0 + by1) / 2;
      const t = `${fmt(g.m2)} m²`;
      if (bx1 - bx0 > t.length * 7.5 && by1 - by0 > 18) labels += `<text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" font-family="Roboto,Arial,sans-serif" fill="#fff" stroke="#0f172a" stroke-width="3" paint-order="stroke">${t}</text>`;
      shown.push({ m2: g.m2, scr, bx0, by0, bx1, by1, cx, cy });
    }
    for (const m of Object.values(manual)) {
      const pts = m.poly.map((p) => toScr(v, p[0], p[1]));
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const mb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (mb[2] < R.left || mb[0] > R.right || mb[3] < R.top || mb[1] > R.bottom) continue;
      const d = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}Z`;
      const col = color(m.m2);
      html += `<path d="${d}" fill="${col}" fill-opacity=".3"/><path d="${d}" fill="none" stroke="#fff" stroke-width="4.5" stroke-linejoin="round" stroke-opacity=".85"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2.4" stroke-dasharray="7 4" stroke-linejoin="round"/>`;
      const cx = (mb[0] + mb[2]) / 2;
      const cy = (mb[1] + mb[3]) / 2;
      const t = `✋ ${fmt(m.m2)} m²`;
      if (mb[2] - mb[0] > t.length * 7.5 && mb[3] - mb[1] > 18) labels += `<text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" font-family="Roboto,Arial,sans-serif" fill="#fff" stroke="#0f172a" stroke-width="3" paint-order="stroke">${t}</text>`;
      shown.push({ m2: m.m2, scr: [pts.flat()], bx0: mb[0], by0: mb[1], bx1: mb[2], by1: mb[3], cx, cy, id: m.id, by: m.by });
    }
    if (drawing?.length) {
      const pts = drawing.map((p) => toScr(v, p[0], p[1]));
      const d = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}${pts.length > 2 ? 'Z' : ''}`;
      html += `<path d="${d}" fill="#6366f1" fill-opacity="${pts.length > 2 ? '.25' : '0'}" stroke="#4f46e5" stroke-width="2.5" stroke-dasharray="5 4"/>${pts.map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.5" fill="#fff" stroke="#4f46e5" stroke-width="2.5"/>`).join('')}`;
      if (pts.length > 2) labels += `<text x="${(pts.reduce((a, p) => a + p[0], 0) / pts.length).toFixed(1)}" y="${(pts.reduce((a, p) => a + p[1], 0) / pts.length).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="900" font-family="Roboto,Arial,sans-serif" fill="#fff" stroke="#312e81" stroke-width="3" paint-order="stroke">${fmt(llArea(drawing))} m²</text>`;
    }
    svg.innerHTML = html + labels;
    const need = (f.x1 - f.x0 + 1) * (f.y1 - f.y0 + 1);
    let have = 0;
    for (let x = f.x0; x <= f.x1; x++) for (let y = f.y0; y <= f.y1; y++) if (tiles.has(`${x}:${y}`)) have++;
    if (need > MAX_TILES && have < need) state = `🔎 Phóng gần hơn để tải ranh nhà${shown.length ? ` · đang vẽ ${shown.length} xưởng đã tải` : ''}`;
    else if (have < need) state = fail && Date.now() - failAt < 20e3 ? `⚠️ ${fail}` : `⏳ Đang tải ranh nhà ${have}/${need} ô…${shown.length ? ` · ${shown.length} xưởng` : ''}`;
    else state = `${shown.length} xưởng ≥ ${fmt(minArea)} m² trong màn hình`;
    chip();
  }
  let fetching = false;
  async function fetchView() {
    if (!on || fetching) return;
    const v = mapView();
    if (!v) return;
    const f = frame(v);
    const want = [];
    for (let x = f.x0; x <= f.x1; x++) for (let y = f.y0; y <= f.y1; y++) if (!tiles.has(`${x}:${y}`)) want.push([x, y]);
    if (!want.length || (f.x1 - f.x0 + 1) * (f.y1 - f.y0 + 1) > MAX_TILES || (fail && Date.now() - failAt < 20e3)) return;
    // ô gần tâm trước
    const mx = (f.x0 + f.x1) / 2;
    const my = (f.y0 + f.y1) / 2;
    want.sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my));
    fetching = true;
    const href = location.href;
    try {
      let i = 0;
      const worker = async () => {
        while (i < want.length && on && location.href === href && !(fail && Date.now() - failAt < 20e3)) {
          const [x, y] = want[i++];
          await loadTile(x, y);
          if (location.href === href && svg.style.visibility !== 'hidden') draw();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    } finally {
      fetching = false;
    }
  }

  // ---------- nút điều khiển ----------
  const box = document.createElement('div');
  box.id = 'dg-xuong-chip';
  function chip() {
    if (!box.isConnected) document.body.append(box);
    box.setAttribute('style', 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147482000;display:flex;align-items:center;gap:6px;background:#fff;border:1.5px solid ' + (on ? '#22c55e' : '#cbd5e1') + ';border-radius:999px;padding:4px 6px 4px 10px;box-shadow:0 4px 14px rgba(15,23,42,.25);font:600 12.5px Roboto,Arial,sans-serif;color:#0f172a;max-width:92vw;white-space:nowrap');
    const html = `<span data-x="tg" title="Bật / tắt vẽ viền nhà xưởng lớn" style="cursor:pointer">🏭 Xưởng lớn: <b style="color:${on ? '#16a34a' : '#64748b'}">${on ? 'Bật' : 'Tắt'}</b></span>${
      on
        ? `<select data-x="min" title="Diện tích tối thiểu" style="border:1px solid #cbd5e1;border-radius:999px;padding:2px 4px;font:inherit;background:#f8fafc;cursor:pointer">${[1000, 2000, 5000, 10000].map((n) => `<option value="${n}"${n === minArea ? ' selected' : ''}>≥ ${fmt(n)} m²</option>`).join('')}</select><span style="color:#475569;font-weight:500;overflow:hidden;text-overflow:ellipsis">${esc(state)}</span>${upMsg ? `<span title="Đã đẩy xưởng lớn lên Supabase (Trợ lý ERP)" style="color:#0369a1;font-weight:700">${esc(upMsg)}</span>` : ''}${drawing ? `<span style="color:#4f46e5;font-weight:700">Bấm các góc xưởng trên bản đồ (${drawing.length} điểm)</span><span data-x="ok" title="Lưu xưởng (Enter)" style="border:1px solid #a5b4fc;background:#4f46e5;color:#fff;border-radius:999px;padding:2px 8px;cursor:pointer;font-weight:700">✓ Lưu</span><span data-x="un" title="Bỏ điểm cuối" style="border:1px solid #a5b4fc;background:#eef2ff;color:#3730a3;border-radius:999px;padding:2px 8px;cursor:pointer;font-weight:700">↶</span><span data-x="cn" title="Huỷ (Esc)" style="border:1px solid #a5b4fc;background:#eef2ff;color:#3730a3;border-radius:999px;padding:2px 8px;cursor:pointer;font-weight:700">✕</span>` : `<span data-x="dr" title="Xưởng chưa có viền (nguồn dữ liệu thiếu) → bấm từng góc trên bản đồ để vẽ, lưu lên Supabase cho cả nhóm" style="border:1px solid #a5b4fc;background:#eef2ff;color:#3730a3;border-radius:999px;padding:2px 8px;cursor:pointer;font-weight:700">✏️ Vẽ thêm</span>`}<span title="Màu theo diện tích" style="display:inline-flex;gap:3px;align-items:center;font-size:11px;color:#475569;font-weight:500"><i style="width:9px;height:9px;border-radius:2px;background:#22c55e;display:inline-block"></i>&lt;5k<i style="width:9px;height:9px;border-radius:2px;background:#f59e0b;display:inline-block"></i>5–10k<i style="width:9px;height:9px;border-radius:2px;background:#ef4444;display:inline-block"></i>&gt;10k m²</span>`
        : ''
    }`;
    if (box.dataset.h !== html) {
      if (box.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return; // đang mở ô chọn → không vẽ lại
      box.innerHTML = html;
      box.dataset.h = html;
    }
  }
  box.addEventListener('click', (e) => {
    const xb = e.target.closest('[data-x]')?.dataset.x;
    if (xb === 'dr') {
      drawing = [];
      tip.remove();
      return draw();
    }
    if (xb === 'ok') return drawing?.length > 2 ? saveDrawing().catch(() => {}) : undefined;
    if (xb === 'un') {
      drawing?.pop();
      return draw();
    }
    if (xb === 'cn') {
      drawing = null;
      return draw();
    }
    if (xb !== 'tg') return;
    drawing = null;
    on = !on;
    localStorage.setItem('dgXgOn', on ? '1' : '0');
    tip.remove();
    draw();
    fetchView();
  });
  box.addEventListener('change', (e) => {
    if (e.target.dataset.x !== 'min') return;
    minArea = Number(e.target.value) || 2000;
    localStorage.setItem('dgXgMin', String(minArea));
    e.target.blur();
    draw();
  });

  // ---------- bấm vào 1 xưởng → thẻ diện tích + toạ độ ----------
  const tip = document.createElement('div');
  tip.id = 'dg-xuong-tip';
  const inRing = (pts, x, y) => {
    let c = false;
    for (let i = 0, j = pts.length / 2 - 1; i < pts.length / 2; j = i++) {
      const xi = pts[2 * i];
      const yi = pts[2 * i + 1];
      const xj = pts[2 * j];
      const yj = pts[2 * j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const OFF_MAP = '#dg-maps,#dg-maps-side,#dg-kcn-list,#dg-xuong-chip,#dg-xuong-tip,div[role="feed"],div[role="main"],#searchbox,[role="navigation"],[role="dialog"],input,button';
  const onMap = (e) => {
    const t = e.target;
    if (!t?.closest || t.closest(OFF_MAP)) return false;
    return t.tagName === 'CANVAS' || !!t.closest('#scene, [aria-label="Map"], .widget-scene');
  };
  let downAt = null;
  addEventListener(
    'pointerdown',
    (e) => {
      downAt = onMap(e) ? [e.clientX, e.clientY, location.href] : null;
      if (downAt) hide();
    },
    true,
  );
  addEventListener(
    'pointerup',
    (e) => {
      if (!on || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
      if (drawing) {
        const v = mapView();
        if (!v) return;
        drawing.push(scrLL(v, e.clientX, e.clientY));
        draw();
        svg.style.visibility = 'visible';
        return;
      }
      const hit = shown.filter((s) => e.clientX >= s.bx0 && e.clientX <= s.bx1 && e.clientY >= s.by0 && e.clientY <= s.by1 && s.scr.reduce((c, pts) => c !== inRing(pts, e.clientX, e.clientY), false)).sort((a, b) => a.m2 - b.m2)[0];
      if (!hit) return tip.remove();
      const v = mapView();
      if (!v) return;
      // toạ độ tâm khung bao của xưởng (màn hình → lat/lng)
      const [cx, cy] = proj(v.lat, v.lng, v.z);
      const s = 256 * 2 ** v.z;
      const wx = cx + hit.cx - (v.r.left + v.r.width / 2);
      const wy = cy + hit.cy - (v.r.top + v.r.height / 2);
      const lng = (wx / s) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / s))) * 180) / Math.PI;
      const ll = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      tip.setAttribute('style', `position:fixed;left:${Math.min(e.clientX + 12, innerWidth - 250)}px;top:${Math.min(e.clientY + 12, innerHeight - 120)}px;z-index:2147482001;background:#fff;border:1.5px solid ${color(hit.m2)};border-radius:12px;box-shadow:0 12px 30px rgba(15,23,42,.3);padding:8px 10px;font:13px Roboto,Arial,sans-serif;color:#0f172a;width:230px`);
      tip.innerHTML = `<div style="display:flex;align-items:center;gap:6px"><b style="flex:1;font-size:14.5px">🏭 ${fmt(hit.m2)} m²</b><span data-t="x" style="cursor:pointer;color:#64748b;font-weight:900">✕</span></div><div style="color:#475569;font-size:12px;margin:2px 0 6px">${ll}</div><div style="display:flex;gap:6px"><button data-t="cp" data-v="${ll}" style="cursor:pointer;border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:3px 8px;font:inherit;font-size:12px">📋 Copy toạ độ</button><a href="https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)}%2C${lng.toFixed(6)}" target="_blank" rel="noopener" style="border:1px solid #93c5fd;background:#eff6ff;color:#1d4ed8;border-radius:8px;padding:3px 8px;font-size:12px;text-decoration:none">📍 Mở điểm này</a></div>${hit.id ? `<div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11.5px;color:#64748b"><span style="flex:1">✋ Vẽ tay${hit.by ? ` · ${esc(hit.by)}` : ''}</span><button data-t="del" data-id="${esc(hit.id)}" style="cursor:pointer;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:8px;padding:2px 8px;font:inherit;font-size:11.5px">🗑 Xoá</button></div>` : ''}`;
      document.body.append(tip);
    },
    true,
  );
  tip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    if (b.dataset.t === 'x') return tip.remove();
    if (b.dataset.t === 'del') {
      const m = manual[b.dataset.id];
      if (!m || !confirm(`Xoá xưởng vẽ tay ${fmt(m.m2)} m²?`)) return;
      delete manual[b.dataset.id];
      const { id, ...rest } = m;
      call({ type: 'kv.merge', key: 'xuongLon', patch: { [id]: { ...rest, deleted: true, at: Date.now() } } }).catch(() => {});
      tip.remove();
      return draw();
    }
    navigator.clipboard?.writeText(b.dataset.v).then(
      () => {
        b.textContent = '✓ Đã copy';
        setTimeout(() => (b.textContent = '📋 Copy toạ độ'), 1500);
      },
      () => {},
    );
  });

  // ---------- đang kéo / cuộn → ẩn (URL chỉ cập nhật khi dừng), dừng thì vẽ theo vị trí mới ----------
  let url = '';
  let drawnUrl = '';
  let moving = 0;
  const hide = () => {
    if (!on) return;
    svg.style.visibility = 'hidden';
    moving = Date.now();
  };
  addEventListener('wheel', (e) => onMap(e) && (hide(), tip.remove()), { passive: true, capture: true });
  addEventListener('resize', () => draw());
  setInterval(() => {
    if (!on) return;
    if (location.href !== url) {
      url = location.href;
      moving = Date.now();
      svg.style.visibility = 'hidden';
      return;
    }
    if (svg.style.visibility === 'hidden' && Date.now() - moving > 600) {
      if (drawnUrl !== location.href) {
        drawnUrl = location.href;
        tip.remove();
      }
      draw();
      svg.style.visibility = 'visible';
      fetchView().then(draw).catch(() => {});
    }
  }, 250);
  setInterval(() => on && !fetching && fetchView().then(draw).catch(() => {}), 5000); // thử lại ô lỗi
  addEventListener(
    'keydown',
    (e) => {
      if (!drawing || /INPUT|TEXTAREA/.test(e.target?.tagName || '')) return;
      if (e.key === 'Escape') (drawing = null), draw();
      else if (e.key === 'Enter') saveDrawing().catch(() => {});
      else if (e.key === 'Backspace') drawing.pop(), draw();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  addEventListener('click', (e) => drawing && onMap(e) && (e.preventDefault(), e.stopPropagation()), true);
  setInterval(() => on && !drawing && loadManual().then(draw).catch(() => {}), 60e3); // xưởng người khác vừa vẽ
  setTimeout(() => {
    draw();
    fetchView().then(draw).catch(() => {});
    loadManual().then(draw).catch(() => {});
  }, 1500);
})();
