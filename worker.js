// Cloudflare Worker: lấy m3u8 từ trang embed và phát qua CORS cho app PhimTV.
// Triển khai: dash.cloudflare.com → Workers & Pages → Create Worker → dán file này → Deploy.
// Rồi điền địa chỉ worker vào biến PROXY trong index.html.

// Nên điền các tên miền được phép để người lạ không dùng ké proxy của bạn.
// Để trống [] = cho phép mọi tên miền.
const ALLOW = []; // ví dụ: ['nguonc.com', 'streamc.xyz']

const UA = 'Mozilla/5.0 (Linux; Android 11; AFTMM) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

const json = (o) => new Response(JSON.stringify(o), { headers: { ...CORS, 'Content-Type': 'application/json' } });

const allowed = (u) => {
  try {
    const h = new URL(u).hostname;
    return !ALLOW.length || ALLOW.some((a) => h === a || h.endsWith('.' + a));
  } catch (e) { return false; }
};

export default {
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const u = new URL(req.url);
    if (u.pathname === '/') return new Response('PhimTV proxy OK', { headers: CORS });

    // Lấy tham số url=... (cho phép dán thẳng link embed có dấu & mà không cần mã hóa)
    const raw = req.url.split('?').slice(1).join('?');
    const i = raw.indexOf('url=');
    let target = null;
    if (i >= 0) {
      target = raw.slice(i + 4);
      if (/^https?%3A/i.test(target)) target = decodeURIComponent(target.split('&')[0]);
    }
    if (!target || !allowed(target)) return new Response('bad url', { status: 400, headers: CORS });

    const origin = new URL(target).origin;
    const headers = { 'User-Agent': UA, Referer: origin + '/', Origin: origin };

    // 1) /m3u8?url=<trang embed> → {"m3u8": "..."} (tìm link .m3u8 trong mã nguồn trang)
    //    Thử lần lượt Referer của chính trang embed, rồi của phim.nguonc.com.
    if (u.pathname === '/m3u8') {
      for (const ref of [origin + '/', 'https://phim.nguonc.com/']) {
        const r = await fetch(target, { headers: { ...headers, Referer: ref } });
        const html = (await r.text()).replace(/\\\//g, '/');
        const m = html.match(/https?:\/\/[^"'\s<>\\]+?\.m3u8[^"'\s<>\\]*/);
        if (m) return json({ m3u8: m[0] });
      }
      return json({ m3u8: null });
    }

    // 1b) /peek?url=<trang embed> → xem 5000 ký tự đầu của trang (để gỡ lỗi khi m3u8 = null)
    if (u.pathname === '/peek') {
      const r = await fetch(target, { headers: { ...headers, Referer: 'https://phim.nguonc.com/' } });
      const t = await r.text();
      return new Response('status ' + r.status + ' | ' + t.length + ' ký tự\n\n' + t.slice(0, 5000), {
        headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    // 2) /proxy?url=<m3u8 hoặc đoạn video> → trả về kèm CORS, viết lại đường dẫn trong playlist
    if (u.pathname === '/proxy') {
      const full = u.searchParams.get('full') === '1'; // 1 = đoạn video cũng đi qua worker
      const r = await fetch(target, { headers });
      const ct = r.headers.get('content-type') || '';
      if (/\.m3u8/.test(target) || /mpegurl/i.test(ct)) {
        const self = u.origin + '/proxy?url=';
        const abs = (x) => {
          const href = new URL(x, target).href;
          return /\.m3u8/.test(href) || full ? self + encodeURIComponent(href) + (full ? '&full=1' : '') : href;
        };
        const out = (await r.text()).split('\n').map((l) => {
          l = l.trim();
          if (!l) return l;
          if (l.startsWith('#')) return l.replace(/URI="([^"]+)"/g, (_, x) => 'URI="' + abs(x) + '"');
          return abs(l);
        }).join('\n');
        return new Response(out, { headers: { ...CORS, 'Content-Type': 'application/vnd.apple.mpegurl' } });
      }
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'Content-Type': ct || 'application/octet-stream' } });
    }
    return new Response('PhimTV proxy OK', { headers: CORS });
  },
};
