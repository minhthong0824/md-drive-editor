// Dùng chung cho index.html (ghi chú), so-tay.html (sổ dự án), bao-cao.html, anim/: đăng nhập Google, gọi Drive.
// Trang dùng phải có nút #signin và hàm setStatus(chữ); muốn biết lúc có token thì đặt window.onToken.
const $ = id => document.getElementById(id);
const F = 'https://www.googleapis.com/drive/v3/files';
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};
// Giá trị công khai theo thiết kế: client ID chỉ định danh ứng dụng, API key bị khóa theo trang web này và chỉ cho Picker API.
const cfg = {
  clientId: '270555698156-ah9k8joij0qfahqsrkn43o069bp0ae40.apps.googleusercontent.com',
  apiKey: 'AIzaSyBKJ5F1vAOzsFOB9oCqXwX0HfZ-zVSKYLw',
  appId: '270555698156',
};
let token = LS.get('tok2', null), tokenClient;

// ---- đăng nhập ----
// Máy chủ giữ đăng nhập (thư mục worker/, Cloudflare Workers). Trống = cách cũ: token 1 giờ, làm mới bằng cửa sổ Google.
const TOKEN_SERVER = 'https://md-drive-token.adrewardrelay.workers.dev';
const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.metadata.readonly';
// Worker đăng nhập xong chuyển về đây kèm #rt=… (refresh token đã mã hóa) hoặc #err=…
{
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.has('rt') || h.has('err')) {
    if (h.get('rt')) { LS.set('rt', h.get('rt')); token = null; }
    const back = LS.get('back', ''); LS.set('back', '');
    if (h.get('err')) setTimeout(() => needSignin(new Error('Đăng nhập lỗi: ' + h.get('err'))));
    history.replaceState(null, '', location.pathname + location.search);
    if (h.get('rt') && back) location.replace(back);   // Worker luôn chuyển về trang ghi chú: bấm đăng nhập ở sổ dự án thì quay lại đó
  }
}
function setToken(v, sec) {
  token = { v, exp: Date.now() + sec * 1000 };
  LS.set('tok2', token); $('signin').hidden = true; window.onToken?.();
  // Nhớ email để lần đăng nhập sau Google chọn sẵn tài khoản.
  if (!LS.get('email', '')) fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + v } })
    .then(x => x.json()).then(j => j.user && LS.set('email', j.user.emailAddress)).catch(() => {});
  return v;
}
let pending;
function ensureToken() {
  return pending ??= (async () => {
    if (token && token.exp > Date.now() + 60000) return token.v;
    if (!TOKEN_SERVER) return gisToken();
    const rt = LS.get('rt', '');
    if (!rt) throw new Error('Cần đăng nhập');
    // text/plain để khỏi bị trình duyệt hỏi trước (preflight); Worker vẫn đọc JSON.
    const r = await fetch(TOKEN_SERVER + '/refresh', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ rt }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) LS.set('rt', '');
    if (!r.ok) throw new Error('Cần đăng nhập lại (' + (j.error || r.status) + ')');
    return setToken(j.at, j.exp);
  })().finally(() => (pending = null));
}
function signin() {
  if (!TOKEN_SERVER) return ensureToken().catch(needSignin);
  // Chuyển cả trang sang Google (chạy được cả khi cài như ứng dụng, không cần cửa sổ bật lên); bản nháp đã nằm trong máy.
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: TOKEN_SERVER + '/cb', response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent' });
  if (LS.get('email', '')) q.set('login_hint', LS.get('email', ''));
  LS.set('back', /\/(so-tay\.html|bao-cao\.html|anim\/.*)$/.test(location.pathname) ? location.pathname + location.hash : '');
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}
function gisToken() {
  return new Promise((res, rej) => {
    if (!window.google?.accounts) return rej(new Error('Chưa tải được dịch vụ Google'));
    tokenClient ??= google.accounts.oauth2.initTokenClient({ client_id: cfg.clientId, scope: SCOPES, callback: () => {} });
    tokenClient.callback = r => r.error ? rej(new Error(r.error)) : res(setToken(r.access_token, r.expires_in));
    tokenClient.error_callback = e => rej(new Error(e.type));
    tokenClient.requestAccessToken({ prompt: '', login_hint: LS.get('email', '') || undefined });
  });
}
// Token Google chỉ sống 1 giờ; làm mới im lặng cần cửa sổ do người dùng chạm gọi ra, nên làm ngay ở lần chạm đầu.
// Dùng 'click': trên điện thoại pointerdown (chạm) không được tính là thao tác người dùng nên cửa sổ bị chặn.
addEventListener('click',() => { if (!token || token.exp < Date.now() + 300000) ensureToken().catch(() => {}); }, true);
async function api(url, opt = {}) {
  for (let i = 0; i < 2; i++) {
    const t = await ensureToken();
    const r = await fetch(url, { ...opt, headers: { ...opt.headers, Authorization: 'Bearer ' + t } });
    if (r.status === 401) { token = null; continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r;
  }
  throw new Error('Hết phiên đăng nhập');
}
// Trình duyệt chặn cửa sổ đăng nhập nếu không do người dùng bấm: hiện nút bấm tay.
function needSignin(e) { setStatus(e.message); $('signin').hidden = false; }
