// 🧩 Giới hạn request của extension (world USER_SCRIPT): tối đa 3 fetch chạy cùng lúc, cái sau xếp hàng,
// gọi xong 1 cái mới gọi cái kế tiếp. Báo số đang chạy / đang chờ cho bảng ⚡ đếm request (ajax-count.js, khung trên cùng).
(() => {
  if (globalThis.__dgReqLimit) return;
  globalThis.__dgReqLimit = true;
  const MAX = 3;
  const HOLD_MS = 60000; // request treo quá 60s thì nhả chỗ cho cái kế tiếp (request vẫn chạy tiếp)
  const id = 'ext' + Math.random().toString(36).slice(2, 8);
  let run = 0;
  const q = [];
  let beat = 0;

  const tell = () => {
    try {
      window.top.document.dispatchEvent(new CustomEvent('dg:extReq', { detail: JSON.stringify({ id, run, wait: q.length }) }));
    } catch {}
    // còn việc thì nhắc lại định kỳ (bảng có thể chưa kịp nghe lần đầu)
    if (run + q.length && !beat) beat = setInterval(tell, 5000);
    else if (!(run + q.length) && beat) beat = (clearInterval(beat), 0);
  };
  const acquire = () =>
    new Promise((res) => {
      if (run < MAX) {
        run++;
        tell();
        res();
      } else {
        q.push(res);
        tell();
      }
    });
  const release = () => {
    const next = q.shift();
    if (next) next(); // chuyển chỗ cho cái đang chờ, run giữ nguyên
    else run = Math.max(0, run - 1);
    tell();
  };

  const orig = globalThis.fetch;
  if (!orig) return;
  globalThis.fetch = function (...args) {
    return acquire().then(() => {
      let done = false;
      const free = () => {
        if (done) return;
        done = true;
        clearTimeout(t);
        release();
      };
      const t = setTimeout(free, HOLD_MS);
      let p;
      try {
        p = orig.apply(globalThis, args);
      } catch (e) {
        free();
        throw e;
      }
      return Promise.resolve(p).finally(free);
    });
  };
})();
