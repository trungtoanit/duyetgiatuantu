// 🧩 Giới hạn request của extension (world USER_SCRIPT): mọi fetch xin chỗ ở bộ điều phối chung trong khung trên cùng
// (bao-gia/ajax-count.js) – tối đa 3 request của extension chạy cùng lúc trên toàn trang (kể cả các khung ẩn),
// cái sau xếp hàng, gọi xong 1 cái mới gọi cái kế tiếp. Chưa có bộ điều phối thì gọi thẳng như cũ.
(() => {
  if (globalThis.__dgReqLimit) return;
  globalThis.__dgReqLimit = true;
  const orig = globalThis.fetch;
  if (!orig) return;

  let D;
  try {
    D = window.top.document;
  } catch {
    return;
  }
  const src = 'ext' + Math.random().toString(36).slice(2, 8);
  let k = 0;
  const wait = new Map(); // rid → resolve
  const live = new Set(); // rid đang giữ chỗ
  const fire = (type, rid) => D.dispatchEvent(new CustomEvent(type, { detail: rid, cancelable: true }));
  const onGrant = (e) => {
    const res = wait.get(e.detail);
    if (!res) return;
    e.preventDefault(); // báo bộ điều phối: đã nhận chỗ
    wait.delete(e.detail);
    live.add(e.detail);
    res(e.detail);
  };
  D.addEventListener('dg:extGrant', onGrant);
  window.addEventListener('pagehide', () => {
    for (const rid of [...wait.keys(), ...live]) fire('dg:extRel', rid);
    wait.clear();
    live.clear();
    D.removeEventListener('dg:extGrant', onGrant);
  });

  const acquire = () => {
    if (!D.documentElement?.dataset.dgBroker) return Promise.resolve(null);
    const rid = `${src}:${++k}`;
    return new Promise((res) => {
      wait.set(rid, res);
      fire('dg:extAcq', rid);
    });
  };
  const release = (rid) => {
    if (!rid || !live.delete(rid)) return;
    fire('dg:extRel', rid);
  };

  globalThis.fetch = function (...args) {
    return acquire().then((rid) => {
      let p;
      try {
        p = orig.apply(globalThis, args);
      } catch (e) {
        release(rid);
        throw e;
      }
      return Promise.resolve(p).finally(() => release(rid));
    });
  };
})();
