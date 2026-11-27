import { HEADERS, importParticipants, eligible, validateSetup, chooseWinner, resultsCSV, sheetCSVURL } from './core.js';

const $ = id => document.getElementById(id);
const activityKey = 'lucky-draw.activity.v1', templateKey = 'lucky-draw.templates.v1';
const fresh = () => ({ title: '一起迎接好運', participants: [], prizes: [{ id: crypto.randomUUID(), name: '', category: '', quota: 1 }], winners: [], exclusions: '', skipped: [], stage: false });
let state = fresh(), pending = null, busy = false, templates = [], noticeTimer, lastImport = null;
function node(tag, text, className) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; }
function notice(message, error = false) { clearTimeout(noticeTimer); $('notification').textContent = message; $('notification').classList.toggle('error', error); $('notification').hidden = false; noticeTimer = setTimeout(() => { $('notification').hidden = true; }, 7000); }
function ask(title, message) {
  return new Promise(resolve => {
    const d = $('confirm-dialog'); $('dialog-title').textContent = title; $('dialog-message').textContent = message;
    const finish = result => { d.close(); d.oncancel = null; $('dialog-ok').onclick = null; $('dialog-cancel').onclick = null; resolve(result); };
    d.oncancel = e => { e.preventDefault(); finish(false); };
    $('dialog-ok').onclick = () => finish(true); $('dialog-cancel').onclick = () => finish(false); d.showModal();
  });
}
function save() {
  if (!$('persist').checked) return;
  try { localStorage.setItem(activityKey, JSON.stringify({ version: 1, state })); }
  catch { notice('無法保存本機紀錄。請勿關閉頁面，並先下載得獎名單。', true); }
}
const categories = () => [...new Set(state.participants.flatMap(p => p.categories))];
function updateSummary() {
  const count = eligible(state.participants, { category: '' }, [], state.exclusions).length;
  $('participant-count').textContent = count;
  $('raw-count').textContent = state.participants.length + ' 人';
  $('excluded-count').textContent = state.participants.length - count + ' 人';
  $('prize-count').textContent = state.prizes.length + ' 項';
  $('quota-count').textContent = state.prizes.reduce((n, p) => n + (Number.isFinite(p.quota) ? p.quota : 0), 0) + ' 位';
  const errors = validateSetup(state.participants, state.prizes, state.exclusions);
  $('setup-errors').replaceChildren(...errors.map(e => node('li', e)));
  $('enter-stage').disabled = !!errors.length || busy;
}
function renderPrizes() {
  $('prize-list').replaceChildren(...state.prizes.map((p, index) => {
    const row = node('div', undefined, 'prize-row'), fields = node('div', undefined, 'prize-fields');
    const label = (title, control) => { const l = node('label', title); l.append(control); return l; };
    const name = node('input'); name.value = p.name; name.placeholder = '例如：教學好物獎'; name.maxLength = 80; name.setAttribute('aria-label', `第 ${index + 1} 項獎項名稱`);
    name.addEventListener('input', () => { p.name = name.value; updateSummary(); save(); });
    const category = node('select'); category.setAttribute('aria-label', `第 ${index + 1} 項參與類別`);
    category.append(new Option('全部類別', ''), ...categories().map(c => new Option(c, c)));
    if (p.category && !categories().includes(p.category)) category.append(new Option(p.category + '（本名單無此類別）', p.category));
    category.value = p.category;
    category.addEventListener('change', () => { p.category = category.value; renderPrizes(); updateSummary(); save(); });
    const quota = node('input'); quota.type = 'number'; quota.min = '1'; quota.max = '300'; quota.step = '1'; quota.value = p.quota; quota.setAttribute('aria-label', `第 ${index + 1} 項名額`);
    quota.addEventListener('input', () => { p.quota = quota.value === '' ? 0 : Number(quota.value); updateSummary(); save(); });
    fields.append(label('獎項名稱', name), label('參與類別', category), label('名額', quota));
    const controls = node('div', undefined, 'prize-controls');
    controls.append(node('p', `符合資格 ${eligible(state.participants, p, [], state.exclusions).length} 人`, 'helper'));
    const button = (text, disabled, handler) => { const b = node('button', text, 'text-button'); b.type = 'button'; b.disabled = disabled; b.setAttribute('aria-label', `第 ${index + 1} 項${text}`); b.onclick = handler; return b; };
    const move = delta => { [state.prizes[index], state.prizes[index + delta]] = [state.prizes[index + delta], state.prizes[index]]; renderPrizes(); updateSummary(); save(); };
    controls.append(button('上移', index === 0, () => move(-1)), button('下移', index === state.prizes.length - 1, () => move(1)), button('移除', false, () => { state.prizes.splice(index, 1); renderPrizes(); updateSummary(); save(); }));
    row.append(fields, controls); return row;
  }));
}
function renderParticipants() {
  $('participants-section').hidden = !state.participants.length;
  $('participants-caption').textContent = `共 ${state.participants.length} 位；相同姓名以參與編號區別。最多顯示前 200 筆。`;
  const contact = $('show-contact').checked;
  const table = node('table'), head = node('thead'), header = node('tr');
  ['參與編號', '真實姓名', '參與類別', '資料狀態', ...(contact ? ['聯絡電話', '電子郵件地址', '電子郵件', '時間戳記', '得知管道', '訂閱意願'] : [])].forEach(t => header.append(node('th', t)));
  head.append(header); const body = node('tbody');
  state.participants.slice(0, 200).forEach(p => {
    const row = node('tr');
    [p.id, p.name, p.categories.join('、'), p.sourceRows.length > 1 ? `已合併 ${p.sourceRows.length} 筆` : p.identityWarning ? '僅以姓名辨識，請確認' : '可參與', ...(contact ? [p.phone, p.accountEmail, p.contactEmail, p.timestamp, p.channel, p.subscription] : [])].forEach(v => row.append(node('td', v)));
    body.append(row);
  }); table.append(head, body); $('participant-table').replaceChildren(table);
}
function preview(text) {
  if (new TextEncoder().encode(text).byteLength > 2_000_000) { notice('檔案過大，請將資料控制在 2 MB 內。', true); return; }
  try {
    pending = importParticipants(text); const box = node('div', undefined, 'preview');
    box.append(node('h3', '名單預覽'), node('p', `${pending.total} 筆報名 → ${pending.participants.length} 位參與者；合併 ${pending.merged} 筆重複資料。`, 'helper'));
    box.append(node('p', '任一電子郵件或電話相同者合併，類別取聯集，其他欄位採表格最下方紀錄。共用聯絡方式者請先分開確認；無聯絡方式者以姓名辨識。', 'helper'));
    if (pending.sameNames.length) box.append(node('p', `相同姓名但不同聯絡方式：${pending.sameNames.join('、')}。保留為不同參與者。`, 'helper'));
    const warnings = pending.rejected.map(r => `第 ${r.row} 列：${r.reason}（不匯入）`);
    if (pending.participants.some(p => p.identityWarning)) warnings.push('部分報名者沒有聯絡方式，僅以姓名合併，請先確認。');
    const list = node('ul', undefined, 'preview-errors'); warnings.forEach(w => list.append(node('li', w))); box.append(list);
    box.append(node('p', '辨識類別：' + (pending.categories.join('、') || '無有效類別'), 'helper'));
    const sample = node('p', '前 5 位：' + pending.participants.slice(0, 5).map(p => p.name).join('、'), 'helper'); box.append(sample);
    const actions = node('div', undefined, 'preview-actions'), commit = node('button', `確認匯入 ${pending.participants.length} 位`, 'button dark'), cancel = node('button', '取消', 'button secondary');
    commit.disabled = !pending.participants.length;
    commit.onclick = async () => {
      if (state.participants.length && !await ask('替換目前名單？', '新的名單將取代目前報名資料。獎項設定會保留，請重新確認類別與名額。')) return;
      state.participants = pending.participants; lastImport = pending; pending = null; state.winners = []; state.skipped = [];
      $('preview-area').hidden = true; $('sheet-data').value = ''; $('csv-file').value = '';
      renderPrizes(); renderParticipants(); updateSummary(); save(); notice(`已匯入 ${state.participants.length} 位參與者。`);
    };
    cancel.onclick = () => { pending = null; $('preview-area').hidden = true; };
    actions.append(commit, cancel); box.append(actions); $('preview-area').replaceChildren(box); $('preview-area').hidden = false;
  } catch (err) { pending = null; $('preview-area').hidden = true; notice(err.message, true); }
}
function setTab(which) {
  ['paste', 'url'].forEach(k => { const selected = k === which; $(k + '-tab').classList.toggle('active', selected); $(k + '-tab').setAttribute('aria-selected', String(selected)); $(k + '-tab').tabIndex = selected ? 0 : -1; $(k + '-panel').hidden = !selected; });
}
function renderTemplates() {
  $('template-list').replaceChildren(...templates.map(t => {
    const row = node('div', undefined, 'template-item'), load = node('button', '載入', 'text-button'), remove = node('button', '刪除', 'text-button');
    row.append(node('span', t.name)); load.onclick = async () => { if (!await ask('載入設定範本？', '將替換獎項與活動標題，保留目前參與名單。')) return; state.title = t.title; state.prizes = t.prizes.map(p => ({ ...p, id: crypto.randomUUID() })); $('event-title').value = state.title; renderPrizes(); updateSummary(); save(); notice('已載入設定範本。'); };
    remove.onclick = async () => { if (!await ask('刪除此設定範本？', `將從此瀏覽器刪除「${t.name}」。`)) return; templates = templates.filter(v => v.id !== t.id); saveTemplates(); renderTemplates(); };
    row.append(load, remove); return row;
  }));
}
function saveTemplates() { try { localStorage.setItem(templateKey, JSON.stringify(templates)); } catch { notice('範本未能儲存，瀏覽器儲存空間可能不可用。', true); } }
const activePrizes = () => state.prizes.filter(p => !state.skipped.includes(p.id));
const currentPrize = () => activePrizes().find(p => state.winners.filter(w => w.prizeId === p.id).length < p.quota);
function renderStage() {
  $('setup-view').hidden = state.stage; $('stage-view').hidden = !state.stage;
  if (!state.stage) return;
  $('stage-event').textContent = state.title;
  const visibleWinners = busy ? state.winners.slice(0, -1) : state.winners;
  const p = activePrizes().find(p => visibleWinners.filter(w => w.prizeId === p.id).length < p.quota);
  const pool = p ? eligible(state.participants, p, visibleWinners, state.exclusions) : [];
  $('current-prize').textContent = p ? p.name + `（${visibleWinners.filter(w => w.prizeId === p.id).length} / ${p.quota}）` : '本場抽籤已結束';
  $('stage-category').textContent = p ? '參與類別：' + (p.category || '全部類別') : (state.skipped.length ? '部分獎項已略過，未滿名額保留空缺。' : '每一份好運，都已找到主人。');
  $('remaining-count').textContent = p ? `本獎項還有 ${pool.length} 位符合資格者` : `本場共抽出 ${state.winners.length} 位得主`;
  $('draw-status').textContent = busy ? '抽籤中' : p ? pool.length ? '準備就緒' : '資格不足' : '已完成';
  $('draw-one').disabled = busy || !p || !pool.length;
  $('lever-button').disabled = busy || !p || !pool.length;
  $('draw-one').textContent = busy ? '好運即將揭曉…' : p ? '抽出一位幸運得主' : '本場抽籤已完成';
  $('skip-prize').hidden = busy || !p || !!pool.length;
  $('back-setup').disabled = busy; $('new-event').disabled = busy;
  $('won-count').textContent = visibleWinners.length + ' 位'; $('export').disabled = !state.winners.length || busy;
  $('winner-list').replaceChildren(...state.prizes.map(prize => {
    const wins = visibleWinners.filter(w => w.prizeId === prize.id), section = node('section', undefined, 'winner-prize'), h = node('h3', prize.name);
    h.append(node('span', `${wins.length} / ${prize.quota}`)); section.append(h);
    if (!wins.length) section.append(node('p', state.skipped.includes(prize.id) ? '已略過，名額保留空缺' : '等待幸運揭曉', 'helper'));
    else { const list = node('ol'); wins.forEach(w => { const li = node('li', w.name); li.append(node('small', w.participantId)); list.append(li); }); section.append(list); if (state.skipped.includes(prize.id)) section.append(node('p', '剩餘名額已略過', 'helper')); }
    return section;
  }));
}

$('required-fields').replaceChildren(...HEADERS.map(h => node('li', h)));
['paste', 'url'].forEach(k => {
  $(k + '-tab').onclick = () => setTab(k);
  $(k + '-tab').onkeydown = e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const next = e.key === 'Home' ? 'paste' : e.key === 'End' ? 'url' : k === 'paste' ? 'url' : 'paste'; setTab(next); $(next + '-tab').focus(); } };
});
$('parse-paste').onclick = () => preview($('sheet-data').value);
$('csv-file').onchange = async e => { const file = e.target.files[0]; if (!file) return; if (file.size > 2_000_000) { notice('檔案請控制在 2 MB 內。', true); return; } try { preview(await file.text()); } catch { notice('無法讀取檔案，請選擇 UTF-8 CSV 或 TSV。', true); } };
$('demo').onclick = async () => { try { const r = await fetch('./sample.tsv'); if (!r.ok) throw new Error(); const text = await r.text(); setTab('paste'); $('sheet-data').value = text; preview(text); } catch { notice('範例資料無法讀取。請透過啟動系統.cmd 開啟網站。', true); } };
$('fetch-sheet').onclick = async () => {
  let url; try { url = sheetCSVURL($('sheet-url').value); } catch (e) { notice(e.message, true); return; }
  const button = $('fetch-sheet'); button.disabled = true; button.textContent = '正在讀取…';
  try {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('無法讀取試算表，請確認公開讀取權限，或改用貼上表格。');
    const type = response.headers.get('content-type') || '';
    if (/html/i.test(type)) throw new Error('此網址回傳登入頁面，請改用貼上表格或 CSV 檔案。');
    // Bound streaming reads rather than trusting Content-Length.
    const reader = response.body.getReader(), chunks = []; let bytes = 0;
    while (true) { const { value, done } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 2_000_000) { await reader.cancel(); throw new Error('資料超過 2 MB，請改用較小的表格。'); } chunks.push(value); }
    const data = new Uint8Array(bytes); let offset = 0; for (const c of chunks) { data.set(c, offset); offset += c.length; }
    if ($('sheet-url').value.trim() && sheetCSVURL($('sheet-url').value) !== url) { notice('連結已變更，已忽略舊連結的回應，請重新讀取。'); return; }
    preview(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch (e) { notice(e.name === 'TimeoutError' ? '讀取逾時，請改用貼上表格。' : e.message.includes('MB') || e.message.includes('試算表') || e.message.includes('登入') ? e.message : '無法連線或被跨來源限制阻擋，請改用貼上表格或匯入檔案。', true); }
  finally { button.disabled = false; button.textContent = '自動讀取報名欄位'; }
};
let sheetPasteTimer;
$('sheet-url').addEventListener('paste', () => { clearTimeout(sheetPasteTimer); sheetPasteTimer = setTimeout(() => { if (!$('fetch-sheet').disabled) $('fetch-sheet').click(); }, 350); });
$('add-prize').onclick = () => { if (state.prizes.length >= 30) { notice('單場最多 30 個獎項。', true); return; } state.prizes.push({ id: crypto.randomUUID(), name: '', category: '', quota: 1 }); renderPrizes(); updateSummary(); save(); };
$('exclusions').oninput = e => { state.exclusions = e.target.value; renderPrizes(); updateSummary(); save(); };
$('event-title').oninput = e => { state.title = e.target.value.trim() || '一起迎接好運'; save(); };
$('show-contact').onchange = renderParticipants;
$('save-template').onclick = () => {
  const name = $('template-name').value.trim(); if (!name) { notice('請先輸入範本名稱。', true); return; }
  if (state.prizes.some(p => !p.name.trim() || !Number.isSafeInteger(p.quota) || p.quota < 1) || !state.prizes.length) { notice('請先完成獎項名稱及正整數名額。', true); return; }
  if (templates.length >= 20) { notice('最多保存 20 份範本，請先刪除舊範本。', true); return; }
  templates.push({ id: crypto.randomUUID(), name: name.slice(0, 60), title: state.title, prizes: state.prizes.map(p => ({ ...p })) }); saveTemplates(); renderTemplates(); $('template-name').value = ''; notice('已儲存設定範本，不含報名名單。');
};
$('persist').onchange = () => { if ($('persist').checked) { save(); notice('已啟用本機保存，包含報名者聯絡資料。'); } else { try { localStorage.removeItem(activityKey); notice('已關閉保存並移除本機活動副本；目前畫面資料仍可使用。'); } catch { notice('無法移除瀏覽器儲存的活動，請使用瀏覽器清除網站資料。', true); } } };
$('clear-local').onclick = async () => { if (!await ask('清除本機活動紀錄？', '將移除已保存的活動與聯絡資料，目前畫面的活動仍保留。設定範本另行管理。')) return; try { localStorage.removeItem(activityKey); $('persist').checked = false; notice('已清除本機活動紀錄。'); } catch { notice('無法清除，請從瀏覽器設定移除網站資料。', true); } };
$('enter-stage').onclick = () => { if (validateSetup(state.participants, state.prizes, state.exclusions).length) return; state.stage = true; ['reel-one', 'rolling-name', 'reel-three'].forEach((id, i) => { $(id).textContent = ['好運', '準備', '登場'][i]; }); $('winner-code').textContent = ''; $('draw-feedback').textContent = ''; save(); renderStage(); window.scrollTo(0, 0); $('stage-event').focus({ preventScroll: true }); };
$('draw-one').onclick = async () => {
  if (busy || !currentPrize()) return; busy = true;
  const prize = currentPrize(), pool = eligible(state.participants, prize, state.winners, state.exclusions);
  let winner;
  try { winner = chooseWinner(state.participants, activePrizes(), state.winners, state.exclusions); state.winners.push(winner); save(); }
  catch (e) { busy = false; notice(e.message, true); renderStage(); return; }
  renderStage(); $('winner-list').setAttribute('aria-busy', 'true');
  // The result is committed before presentation; repeated clicks cannot redraw it.
  document.querySelector('.draw-machine').classList.add('rolling');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reels = ['reel-one', 'rolling-name', 'reel-three'], activeReels = new Set(reels);
  $('winner-code').textContent = ''; $('draw-feedback').textContent = '';
  document.querySelectorAll('.reel').forEach(r => r.classList.remove('stopped'));
  document.querySelector('.draw-machine').classList.remove('revealed');
  let tick = 0; const timer = reduced ? null : setInterval(() => { reels.forEach((id, i) => { if (activeReels.has(id)) $(id).textContent = pool[(tick + i * 3) % pool.length].name; }); tick++; }, 85);
  for (let i = 0; i < reels.length; i++) {
    await new Promise(resolve => setTimeout(resolve, reduced ? 30 : i === 0 ? 1500 : 420));
    activeReels.delete(reels[i]); $(reels[i]).textContent = winner.name; $(reels[i]).parentElement.classList.add('stopped');
  }
  if (timer) clearInterval(timer);
  ['reel-one', 'rolling-name', 'reel-three'].forEach(id => { $(id).textContent = winner.name; }); $('winner-code').textContent = '幸運得主 ' + winner.participantId;
  $('draw-feedback').textContent = `恭喜 ${winner.name}，獲得「${winner.prizeName}」。`;
  document.querySelector('.draw-machine').classList.remove('rolling'); busy = false; $('winner-list').removeAttribute('aria-busy'); renderStage();
  document.querySelector('.draw-machine').classList.add('revealed');
};
$('skip-prize').onclick = async () => { const p = currentPrize(); if (!p || busy) return; if (!await ask('略過不足的名額？', `「${p.name}」目前沒有符合資格的剩餘人員。略過後將保留空缺，不會放寬報名資格。`)) return; state.skipped.push(p.id); save(); renderStage(); };
$('back-setup').onclick = async () => {
  if (busy) return;
  if (state.winners.length && !await ask('返回設定並重設抽籤結果？', '請先下載得獎名單。確認後將清除本場結果，保留報名名單與設定。')) return;
  state.stage = false; state.winners = []; state.skipped = []; save(); renderStage(); renderPrizes(); renderParticipants(); updateSummary(); window.scrollTo(0, 0);
};
$('new-event').onclick = async () => { if (busy || !await ask('結束並建立新活動？', '請先下載得獎名單。確認後將清除這場活動的名單、聯絡資料與結果。設定範本會保留。')) return; state = fresh(); $('sheet-data').value = ''; $('exclusions').value = ''; $('event-title').value = state.title; $('show-contact').checked = false; $('export-contact').checked = false; save(); renderStage(); renderPrizes(); renderParticipants(); updateSummary(); window.scrollTo(0, 0); };
$('fullscreen').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { notice('此瀏覽器未支援全螢幕，仍可正常抽籤。'); } };
$('export').onclick = async () => { if (busy || !state.winners.length) return; const contact = $('export-contact').checked; if (contact && !await ask('匯出包含聯絡資料的檔案？', '檔案會包含得獎者電話、電子郵件與訂閱意願。請只在受信任的裝置下載並妥善保管。')) return; const blob = new Blob([resultsCSV(state.winners, state.participants, contact)], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob), a = node('a'); a.href = url; a.download = `得獎名單-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); notice('已下載得獎名單。'); };

function validPrize(p) { return p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.category === 'string' && Number.isSafeInteger(p.quota) && p.quota >= 0 && p.quota <= 10000; }
function restore() {
  try {
    const savedTemplates = JSON.parse(localStorage.getItem(templateKey) || '[]');
    if (Array.isArray(savedTemplates)) templates = savedTemplates.filter(t => t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.title === 'string' && Array.isArray(t.prizes) && t.prizes.length <= 30 && t.prizes.every(validPrize)).slice(0, 20);
    const saved = JSON.parse(localStorage.getItem(activityKey) || 'null'); if (!saved) return;
    const s = saved.state;
    if (saved.version !== 1 || !s || typeof s.title !== 'string' || typeof s.exclusions !== 'string' || typeof s.stage !== 'boolean' || !Array.isArray(s.participants) || s.participants.length > 2000 || !Array.isArray(s.prizes) || s.prizes.length > 30 || !s.prizes.every(validPrize) || !Array.isArray(s.winners) || s.winners.length > 300 || !Array.isArray(s.skipped)) throw new Error();
    if (!s.participants.every(p => p && ['id', 'name', 'phone', 'accountEmail', 'contactEmail', 'timestamp', 'channel', 'subscription'].every(k => typeof p[k] === 'string') && Array.isArray(p.categories) && p.categories.every(c => typeof c === 'string') && Array.isArray(p.sourceRows))) throw new Error();
    if (new Set(s.participants.map(p => p.id)).size !== s.participants.length || new Set(s.prizes.map(p => p.id)).size !== s.prizes.length || new Set(s.winners.map(w => w.participantId)).size !== s.winners.length) throw new Error();
    if (!s.winners.every(w => w && ['id', 'participantId', 'name', 'prizeId', 'prizeName', 'category', 'drawnAt'].every(k => typeof w[k] === 'string') && s.participants.some(p => p.id === w.participantId) && s.prizes.some(p => p.id === w.prizeId))) throw new Error();
    if (s.stage && (!s.participants.length || !s.prizes.length || s.prizes.some(p => !p.name.trim() || p.quota < 1) || s.prizes.reduce((n, p) => n + p.quota, 0) > 300)) throw new Error();
    state = s; $('persist').checked = true; $('event-title').value = state.title; $('exclusions').value = state.exclusions;
    if (state.winners.length) { const w = state.winners.at(-1); ['reel-one', 'rolling-name', 'reel-three'].forEach(id => { $(id).textContent = w.name; }); $('winner-code').textContent = '幸運得主 ' + w.participantId; }
    notice('已恢復本機活動與抽籤結果。');
  } catch { notice('本機紀錄格式不完整或儲存不可用，已使用空白活動。', true); }
}
restore(); renderPrizes(); renderParticipants(); updateSummary(); renderTemplates(); renderStage();
setTab('url');
let leverStart = null, suppressLeverClick = false;
$('lever-button').addEventListener('pointerdown', e => { if (busy || $('lever-button').disabled) return; leverStart = e.clientY; $('lever-button').setPointerCapture(e.pointerId); });
$('lever-button').addEventListener('pointermove', e => { if (leverStart !== null && e.clientY - leverStart > 12) $('lever-button').classList.add('pulling'); });
$('lever-button').addEventListener('pointerup', e => { const pulled = leverStart !== null && e.clientY - leverStart > 30; leverStart = null; $('lever-button').classList.remove('pulling'); if (pulled && !busy) { suppressLeverClick = true; $('draw-one').click(); } });
$('lever-button').addEventListener('pointercancel', () => { leverStart = null; $('lever-button').classList.remove('pulling'); });
$('lever-button').onclick = () => { if (suppressLeverClick) { suppressLeverClick = false; return; } $('draw-one').click(); };
const burst = node('div', undefined, 'leaf-burst'); burst.setAttribute('aria-hidden', 'true');
for (let i = 0; i < 12; i++) burst.append(node('span', '', 'bamboo-leaf'));
document.querySelector('.bamboo-machine').append(burst);
