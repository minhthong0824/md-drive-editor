// Giữ đăng nhập lâu dài cho Ghi chú Drive. Worker không lưu gì: refresh token được mã hóa (AES-GCM, khóa suy từ
// CLIENT_SECRET) rồi trả về cho app giữ; chỉ Worker này giải mã được để đổi lấy access token mới.
//   GET  /cb       Google chuyển về đây sau khi đăng nhập → đổi code lấy token → quay về APP_URL#rt=<bản mã hóa>
//   POST /refresh  body {rt} → {at, exp}; 401 = phải đăng nhập lại
const TOKEN = 'https://oauth2.googleapis.com/token';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function key(env) {
  const h = await crypto.subtle.digest('SHA-256', enc.encode('rt:' + env.CLIENT_SECRET));
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), enc.encode(text))));
}
async function unseal(env, s) {
  const [iv, c] = s.split('.').map(unb64);
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(env), c));
}
async function google(env, body) {
  const r = await fetch(TOKEN, { method: 'POST', body: new URLSearchParams({ client_id: env.CLIENT_ID, client_secret: env.CLIENT_SECRET, ...body }) });
  return [r.status, await r.json().catch(() => ({}))];
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url), app = new URL(env.APP_URL);
    if (u.pathname === '/cb') {
      const code = u.searchParams.get('code');
      let frag;
      if (!code) frag = 'err=' + encodeURIComponent(u.searchParams.get('error') || 'no_code');
      else {
        const [, j] = await google(env, { code, grant_type: 'authorization_code', redirect_uri: u.origin + '/cb' });
        frag = j.refresh_token ? 'rt=' + await seal(env, j.refresh_token) : 'err=' + encodeURIComponent(j.error || 'no_refresh_token');
      }
      return Response.redirect(app.href + '#' + frag, 302);
    }
    if (u.pathname === '/refresh' && req.method === 'POST') {
      const cors = { 'Access-Control-Allow-Origin': app.origin };
      if (req.headers.get('Origin') !== app.origin) return new Response('forbidden', { status: 403 });
      let rt;
      try { rt = await unseal(env, (await req.json()).rt); } catch { return Response.json({ error: 'bad_rt' }, { status: 401, headers: cors }); }
      const [s, j] = await google(env, { refresh_token: rt, grant_type: 'refresh_token' });
      if (s === 200) return Response.json({ at: j.access_token, exp: j.expires_in }, { headers: cors });
      // invalid_grant = token bị thu hồi/hết hạn → app xóa và đăng nhập lại; lỗi khác (mạng, Google 5xx) thì giữ token
      return Response.json({ error: j.error || 'google_' + s }, { status: j.error === 'invalid_grant' ? 401 : 502, headers: cors });
    }
    return new Response('not found', { status: 404 });
  },
};
