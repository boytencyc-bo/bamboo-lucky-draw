export const HEADERS = ['時間戳記', '電子郵件地址', '真實姓名', '聯絡電話', '電子郵件', '您希望參與的獎項類別', '您是透過哪個管道得知本次抽獎活動的？', '是否願意訂閱我們的最新活動通知'];
export const splitList = value => [...new Set(String(value || '').split(/[,，、;；\n]+/).map(s => s.trim()).filter(Boolean))];
export function sheetCSVURL(value) {
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('請輸入完整的 Google Sheets 連結。'); }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com' || !/^\/spreadsheets\/d\//.test(url.pathname) || url.username || url.password) throw new Error('請輸入 Google Sheets 的 CSV 網址或完整分享連結。');
  if (/\/edit\/?$/.test(url.pathname) || /^\/spreadsheets\/d\/[^/]+\/?$/.test(url.pathname)) {
    const gid = url.searchParams.get('gid') || new URLSearchParams(url.hash.slice(1)).get('gid');
    url.pathname = url.pathname.replace(/\/edit\/?$/, '').replace(/\/$/, '') + '/export'; url.hash = ''; url.search = ''; url.searchParams.set('format', 'csv');
    if (gid && /^\d+$/.test(gid)) url.searchParams.set('gid', gid);
  }
  if (url.searchParams.get('format') !== 'csv' && url.searchParams.get('output') !== 'csv') throw new Error('此連結無法轉成 CSV，請提供完整的 /edit 分享連結或 CSV 網址。');
  return url.href;
}
const normalize = s => String(s || '').normalize('NFKC').trim();
const email = s => normalize(s).toLowerCase();
const phone = s => { let p = normalize(s).replace(/[^\d+]/g, ''); return p.startsWith('+886') ? '0' + p.slice(4).replace(/^0/, '') : p; };

// Delimited text with quoted cells, embedded newlines, CRLF, BOM and escaped quotes.
export function parseTable(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/)[0];
  const separator = firstLine.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === '"') {
      if (cell || closed) throw new Error('引號格式不正確，請重新複製含標題列的表格。');
      quoted = true;
    } else if (c === separator) { row.push(cell); cell = ''; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); if (row.some(v => v.trim())) rows.push(row);
      row = []; cell = ''; closed = false;
    } else {
      if (closed && c.trim()) throw new Error('引號後有非分隔字元，請檢查 CSV 格式。');
      if (!closed) cell += c;
    }
  }
  if (quoted) throw new Error('有未閉合的引號，請檢查 CSV 格式。');
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  if (rows.length < 2) throw new Error('請貼上標題列與至少一筆報名資料。');
  return rows;
}

export function importParticipants(text) {
  const rows = parseTable(text);
  if (rows.length > 2001) throw new Error('單次最多匯入 2000 筆資料，請先拆分報名表。');
  const header = rows.shift().map(normalize);
  if (new Set(header).size !== header.length) throw new Error('標題列有重複欄位，請先修正。');
  const missing = HEADERS.filter(h => !header.includes(normalize(h)));
  if (missing.length) throw new Error('缺少欄位：' + missing.join('、'));
  const indexes = HEADERS.map(h => header.indexOf(normalize(h)));
  const raw = [], rejected = [];
  rows.forEach((row, n) => {
    if (row.length !== header.length) { rejected.push({ row: n + 2, reason: '欄位數與標題列不一致' }); return; }
    const [timestamp, accountEmail, name, telephone, contactEmail, categories, channel, subscription] = indexes.map(i => normalize(row[i]));
    if (!name) { rejected.push({ row: n + 2, reason: '真實姓名為空白' }); return; }
    if (!splitList(categories).length) { rejected.push({ row: n + 2, reason: '未填寫希望參與的獎項類別' }); return; }
    const emails = [accountEmail, contactEmail].filter(Boolean);
    if (emails.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) { rejected.push({ row: n + 2, reason: '電子郵件格式不正確' }); return; }
    if (telephone && !/^\+?\d{7,15}$/.test(phone(telephone))) { rejected.push({ row: n + 2, reason: '聯絡電話格式不正確' }); return; }
    raw.push({ timestamp, accountEmail, name, phone: telephone, contactEmail, categories: splitList(categories), channel, subscription, sourceRows: [n + 2] });
  });
  // Merge connected identity groups, including a later row that bridges two groups.
  const parent = raw.map((_, i) => i), seen = new Map();
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  raw.forEach((p, i) => {
    const keys = [...new Set([p.accountEmail, p.contactEmail].filter(Boolean).map(e => 'email:' + email(e)))];
    if (p.phone) keys.push('phone:' + phone(p.phone));
    if (!keys.length) keys.push('name:' + normalize(p.name));
    keys.forEach(key => { if (seen.has(key)) parent[find(i)] = find(seen.get(key)); else seen.set(key, i); });
  });
  const groups = new Map();
  raw.forEach((p, i) => { const k = find(i); const group = groups.get(k) || []; group.push(p); groups.set(k, group); });
  const participants = [...groups.values()].map((group, i) => ({ ...group.at(-1), id: 'P' + String(i + 1).padStart(4, '0'), categories: [...new Set(group.flatMap(p => p.categories))], sourceRows: group.flatMap(p => p.sourceRows), identityWarning: !group.some(p => p.accountEmail || p.contactEmail || p.phone) }));
  const nameCounts = new Map(); participants.forEach(p => nameCounts.set(p.name, (nameCounts.get(p.name) || 0) + 1));
  return { participants, rejected, total: rows.length, merged: raw.length - participants.length, sameNames: [...nameCounts].filter(([, n]) => n > 1).map(([name]) => name), categories: [...new Set(participants.flatMap(p => p.categories))] };
}

export function eligible(participants, prize, winners = [], exclusion = '') {
  const won = new Set(winners.map(w => w.participantId));
  const excluded = new Set(splitList(exclusion).map(normalize));
  return participants.filter(p => !won.has(p.id) && !excluded.has(normalize(p.name)) && !excluded.has(p.id) && (!prize.category || p.categories.includes(prize.category)));
}

export function validateSetup(participants, prizes, exclusion = '') {
  if (!participants.length) return ['請先匯入有效報名名單。'];
  if (!prizes.length) return ['請至少新增一個獎項。'];
  const errors = [];
  if (prizes.reduce((n, p) => n + (Number.isSafeInteger(p.quota) ? p.quota : 0), 0) > 300) errors.push('單場總名額最多 300 位，請拆分活動。');
  prizes.forEach((p, i) => {
    if (!p.name.trim()) errors.push(`第 ${i + 1} 個獎項尚未命名。`);
    if (!Number.isSafeInteger(p.quota) || p.quota < 1 || p.quota > 10000) errors.push(`第 ${i + 1} 個獎項名額須為 1 至 10000 的整數。`);
    if (Number.isSafeInteger(p.quota) && eligible(participants, p, [], exclusion).length < p.quota) errors.push(`「${p.name || '未命名'}」的符合資格人數少於名額。`);
  });
  if (prizes.reduce((n, p) => n + (Number.isSafeInteger(p.quota) ? p.quota : 0), 0) > eligible(participants, { category: '' }, [], exclusion).length) errors.push('總名額超過可抽人數。');
  // Check overlap feasibility with a bipartite matching; skip if basic checks failed.
  if (!errors.length) {
    const people = new Map(), slots = prizes.flatMap(p => Array.from({ length: p.quota }, () => p));
    const match = (slot, seen) => {
      for (const p of eligible(participants, slots[slot], [], exclusion)) {
        if (seen.has(p.id)) continue; seen.add(p.id);
        if (!people.has(p.id) || match(people.get(p.id), seen)) { people.set(p.id, slot); return true; }
      }
      return false;
    };
    if (slots.some((_, i) => !match(i, new Set()))) errors.push('獎項類別的參與人員重疊，無法同時滿足所有名額，請調整。');
  }
  return errors;
}

export function secureIndex(length, next = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  if (!Number.isSafeInteger(length) || length < 1 || length > 0x100000000) throw new Error('沒有可抽取的候選人。');
  const limit = Math.floor(0x100000000 / length) * length;
  let value; do { value = next(); } while (value >= limit);
  return value % length;
}

export function chooseWinner(participants, prizes, winners, exclusion = '', next) {
  const prize = prizes.find(p => winners.filter(w => w.prizeId === p.id).length < p.quota);
  if (!prize) throw new Error('所有獎項已抽完。');
  const pool = eligible(participants, prize, winners, exclusion);
  if (!pool.length) throw new Error('本獎項沒有符合資格的剩餘人員。');
  const person = pool[secureIndex(pool.length, next)];
  return { id: crypto.randomUUID(), participantId: person.id, name: person.name, prizeId: prize.id, prizeName: prize.name, category: prize.category || '全部類別', drawnAt: new Date().toISOString() };
}

export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function resultsCSV(winners, participants, includeContact = false) {
  const header = ['獎項', '類別', '參與編號', '真實姓名', '抽出時間', ...(includeContact ? ['聯絡電話', '電子郵件地址', '電子郵件', '訂閱意願'] : [])];
  const rows = winners.map(w => {
    const p = participants.find(p => p.id === w.participantId) || {};
    return [w.prizeName, w.category, w.participantId, w.name, w.drawnAt, ...(includeContact ? [p.phone, p.accountEmail, p.contactEmail, p.subscription] : [])];
  });
  return '\uFEFF' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}
