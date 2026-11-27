import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HEADERS, parseTable, importParticipants, eligible, validateSetup, chooseWinner, secureIndex, resultsCSV, sheetCSVURL } from '../core.js';
const row = (name, mail, cats = '教學好物', phone = '0912345678') => ['2026/11/27 20:00:00', mail, name, phone, '', cats, '教師社群', '否'];
const tsv = rows => [HEADERS, ...rows].map(r => r.join('\t')).join('\r\n');
const person = (id, categories) => ({ id, name: id, categories });
test('Sheets 分享連結自動轉 CSV，保留 query 與 hash 的 gid，拒絕偽冒網域', () => {
  assert.equal(sheetCSVURL('https://docs.google.com/spreadsheets/d/test/edit?usp=sharing#gid=123'), 'https://docs.google.com/spreadsheets/d/test/export?format=csv&gid=123');
  assert.equal(sheetCSVURL('https://docs.google.com/spreadsheets/d/test/edit?gid=456'), 'https://docs.google.com/spreadsheets/d/test/export?format=csv&gid=456');
  assert.equal(sheetCSVURL('https://docs.google.com/spreadsheets/d/e/published/pub?output=csv'), 'https://docs.google.com/spreadsheets/d/e/published/pub?output=csv');
  assert.throws(() => sheetCSVURL('https://docs.google.com.evil.example/spreadsheets/d/test/edit'));
  assert.throws(() => sheetCSVURL('http://docs.google.com/spreadsheets/d/test/edit'));
});
test('CSV：支援 BOM、引號內逗號、換行、雙引號及 CRLF', () => {
  assert.deepEqual(parseTable('\uFEFFa,b\r\n"x,y","a""b\nnext"\r\n'), [['a', 'b'], ['x,y', 'a"b\nnext']]);
  assert.throws(() => parseTable('a,b\n"broken,b'), /引號/);
});
test('TSV 欄位換序且保留電話前導零及兩個電子郵件', () => {
  const values = row('甲', 'one@example.com'); values[4] = 'contact@example.com';
  const reversed = [HEADERS.toReversed(), values.toReversed()].map(r => r.join('\t')).join('\n');
  const p = importParticipants(reversed).participants[0];
  assert.equal(p.name, '甲'); assert.equal(p.phone, '0912345678'); assert.equal(p.contactEmail, 'contact@example.com');
});
test('缺欄及重複欄拒絕，不猜測姓名位置', () => {
  assert.throws(() => importParticipants('姓名,電話\n甲,0900000000'), /缺少欄位/);
  assert.throws(() => importParticipants('姓名,姓名\n甲,乙'), /重複欄位/);
});
test('空姓名、空類別、壞郵件、欄位數不符逐列列為拒絕', () => {
  const bad = [row('', 'a@example.com'), row('乙', 'b@example.com', ''), row('丙', 'bad'), ['短列']];
  assert.equal(importParticipants(tsv(bad)).rejected.length, 4);
});
test('同聯絡方式合併：不分大小寫，類別聯集，最後一列欄位', () => {
  const result = importParticipants(tsv([row('甲', 'ONE@example.com', 'A', '0911111111'), row('甲更新', 'one@example.com', 'B', '0922222222')]));
  assert.equal(result.participants.length, 1); assert.equal(result.merged, 1);
  assert.deepEqual(result.participants[0].categories, ['A', 'B']); assert.equal(result.participants[0].name, '甲更新');
});
test('同名不同聯絡方式保留不同人；電話 +886 正規化', () => {
  const result = importParticipants(tsv([row('同名', 'a@example.com', 'A', '0911111111'), row('同名', 'b@example.com', 'A', '0922222222'), row('甲', '', 'B', '+886911111111')]));
  assert.equal(result.participants.length, 2); assert.deepEqual(result.sameNames, []); // last row updates first group's name
  assert.equal(importParticipants(tsv([row('同名', 'a@example.com', 'A', '0911111111'), row('同名', 'b@example.com', 'A', '0922222222')])).participants.length, 2);
});
test('後續紀錄橋接兩個身分群組時仍只保留一人', () => {
  const r = row('橋接', 'a@example.com', 'C', '0933333333'); r[4] = 'b@example.com';
  const result = importParticipants(tsv([row('A', 'a@example.com', 'A', '0911111111'), row('B', 'b@example.com', 'B', '0922222222'), r]));
  assert.equal(result.participants.length, 1); assert.deepEqual(result.participants[0].categories, ['A', 'B', 'C']);
});
test('排除支援姓名、編號、全形逗號；訂閱不影響資格', () => {
  const ps = [person('P1', ['A']), person('P2', ['A']), person('P3', ['B'])];
  assert.deepEqual(eligible(ps, { category: 'A' }, [], 'P1，P3').map(p => p.id), ['P2']);
  assert.deepEqual(eligible(ps, { category: 'A' }, [{ participantId: 'P2' }]).map(p => p.id), ['P1']);
});
test('名額需正整數，超額或交集分配不可能時阻擋舞台', () => {
  const ps = [person('P1', ['A']), person('P2', ['B']), person('P3', ['B'])];
  assert.ok(validateSetup(ps, [{ id: 'a', name: 'A', category: 'A', quota: 0 }]).length);
  assert.ok(validateSetup(ps, [{ id: 'a', name: 'A', category: 'A', quota: 1.5 }]).length);
  assert.ok(validateSetup(ps, [{ id: 'a', name: 'A', category: 'A', quota: 1 }, { id: 'b', name: 'A2', category: 'A', quota: 1 }]).some(e => e.includes('重疊')));
  assert.equal(validateSetup(ps, [{ id: 'a', name: 'A', category: 'A', quota: 1 }, { id: 'b', name: 'B', category: 'B', quota: 2 }]).length, 0);
});
test('隨機抽取拒絕取模偏差範圍並處理空池', () => {
  const values = [0xffffffff, 5]; assert.equal(secureIndex(3, () => values.shift()), 2);
  assert.throws(() => secureIndex(0));
});
test('整場不重複中獎，類別嚴格比對，超額不抽', () => {
  const ps = [person('P1', ['A']), person('P2', ['A']), person('P3', ['B'])];
  const prizes = [{ id: 'A', name: 'A獎', category: 'A', quota: 2 }, { id: 'B', name: 'B獎', category: 'B', quota: 1 }];
  const winners = [];
  for (let i = 0; i < 3; i++) winners.push(chooseWinner(ps, prizes, winners, '', () => 0));
  assert.equal(new Set(winners.map(w => w.participantId)).size, 3);
  assert.equal(winners[2].participantId, 'P3'); assert.throws(() => chooseWinner(ps, prizes, winners), /已抽完/);
});
test('類別交集隨機抽後可能耗盡：不放寬資格、不重抽已得獎者', () => {
  const ps = [person('P1', ['A', 'B']), person('P2', ['A'])];
  const prizes = [{ id: 'A', name: 'A獎', category: 'A', quota: 1 }, { id: 'B', name: 'B獎', category: 'B', quota: 1 }];
  const w = chooseWinner(ps, prizes, [], '', () => 0);
  assert.throws(() => chooseWinner(ps, prizes, [w]), /沒有符合資格/);
});
test('匯出預設不含聯絡資料且防止 CSV 公式注入', () => {
  const ps = [{ id: 'P1', phone: '0911111111', accountEmail: 'private@example.com' }];
  const winners = [{ prizeName: '=CMD()', name: '<script>alert(1)</script>', participantId: 'P1', category: 'A', drawnAt: 'now' }];
  const csv = resultsCSV(winners, ps);
  assert.ok(csv.includes("'=CMD()")); assert.ok(!csv.includes('private@example.com')); assert.ok(!csv.includes('0911111111'));
  assert.ok(resultsCSV(winners, ps, true).includes('private@example.com'));
});
