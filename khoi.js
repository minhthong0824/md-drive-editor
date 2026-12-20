// Cắt can-quyet.md / can-test.md thành khối, sửa một khối mà không đụng phần còn lại. Cùng luật với tools/site/bao_cao.py của Game Offline.
const MARK = /^\s*\*\*Trả lời( chung)?:\*\*\s*(.*)$/;
const ENDS = /^(#|\*\*|---|\d+\. )/;   // dòng kết thúc câu trả lời nhiều dòng
// Nối raw của mọi khối bằng '\n' ra đúng tệp gốc. Khối hỏi có mark; khối chữ thì không.
function cut(text) {
  const L = text.split('\n'), out = []; let from = 0, i = 0;
  const push = (to, o) => { if (to > from) out.push({ raw: L.slice(from, to).join('\n'), ...o }); from = to; };
  while (i < L.length) {
    const m = L[i].match(MARK);
    if (m) {
      const md = L.slice(from, i).join('\n'), ans = m[2].trim() ? [m[2].trim()] : [];
      while (i + 1 < L.length && L[i + 1].trim() && !ENDS.test(L[i + 1])) ans.push(L[++i].trim());
      push(i + 1, { md, ans: ans.join('\n'), mark: `**Trả lời${m[1] || ''}:**` });
    } else if (/^##? /.test(L[i]) && i > from) { push(i, { md: L.slice(from, i).join('\n') }); }
    i++;
  }
  push(L.length, { md: L.slice(from).join('\n') });
  return out;
}
// Câu trả lời: bỏ dòng trống, lùi một dấu cách ở dòng dễ bị hiểu là khối mới.
const normAns = (a) => a.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => i && ENDS.test(l) ? ' ' + l : l).join('\n');
function compose(b, md, ans) {
  if (!b.mark) return md;
  const a = normAns(ans);
  return (md ? md + '\n' : '') + b.mark + (a ? ' ' + a : '');
}
// Thay đúng một chỗ trong bản MỚI NHẤT của tệp; không tìm thấy = đoạn này đã bị sửa ở nơi khác.
function swap(text, oldRaw, newRaw) {
  const at = text.indexOf(oldRaw);
  if (at < 0) throw new Error('đoạn này vừa bị sửa ở nơi khác');
  if (text.indexOf(oldRaw, at + 1) >= 0) throw new Error('có hai đoạn giống hệt nhau, hãy sửa ở mục Ghi chú');
  return text.slice(0, at) + newRaw + text.slice(at + oldRaw.length);
}
if (typeof module !== 'undefined') module.exports = { cut, compose, swap, normAns };
