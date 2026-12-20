// node khoi.test.js [tệp.md ...]  (tệp thật: kiểm ghép lại đúng nguyên văn)
const assert = require('assert'), { cut, compose, swap } = require('./khoi.js');
const join = (t) => cut(t).map((b) => b.raw).join('\n');
const T = '# A\nmở đầu\n**Trả lời chung:**\n\n**V5. Câu một.** x\n   - A\n**Trả lời:** cũ\ndòng hai\n\n**V6. Câu hai.**\n**Trả lời:**\n\n---\n## Để sau\n- z\n';
assert.equal(join(T), T);
const q = cut(T).filter((b) => b.mark);
assert.deepEqual(q.map((b) => b.ans), ['', 'cũ\ndòng hai', '']);
let t = swap(T, q[2].raw, compose(q[2], q[2].md, 'B\n\n1. thêm\n# không phải tiêu đề'));
assert.equal(join(t), t);
assert.equal(cut(t).filter((b) => b.mark)[2].ans, 'B\n1. thêm\n# không phải tiêu đề');   // trả lời nhiều dòng không vỡ khối
assert.equal(cut(t).length, cut(T).length);
t = swap(t, q[1].raw, compose(q[1], q[1].md, ''));                                        // xóa trả lời; câu khác giữ nguyên
assert.ok(!t.includes('cũ') && t.includes('1. thêm'));
assert.throws(() => swap(t, q[1].raw, 'x'));                                              // khối đã đổi thì không ghi đè
for (const f of process.argv.slice(2)) { const s = require('fs').readFileSync(f, 'utf8'); assert.equal(join(s), s); console.log(f, cut(s).filter((b) => b.mark).length, 'ô'); }
console.log('ok');
