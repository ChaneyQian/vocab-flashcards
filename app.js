(() => {
  const TOPICS = window.VOCAB_DATA || [];
  // tag groups used by the seating rules: a student holds at most one tag per group, stored under the group's key
  const TAG_GROUPS = [
    { key: 'gender', tags: [['M', '男'], ['F', '女']], rule: '男女互斥' },
    { key: 'focus', tags: [['sleep', '睡觉'], ['listen', '听课']], rule: '睡觉的互不相邻，并尽量和听课的同桌' },
    { key: 'pos', tags: [['front', '前两排'], ['back', '后两排']], rule: '按标签坐前排 / 后排' }
  ];
  // height presets. The 睡觉 / 听课 tags are set per browser only and are never part of the published data
  const DEFAULT_POS = { 'Kane Huang': 'back', 'Freya Zheng': 'back', 'Aria Zheng': 'front' };
  const DEFAULT_ROSTER = (window.STUDENT_DATA || []).map(s => ({ name: s.name, cn: s.cn || '', gender: s.gender || '', focus: '', pos: DEFAULT_POS[s.name] || '', score: s.score, excluded: false }));
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // big Chinese name with the English name underneath (or just one name when there is no English name)
  function nameHTML(name) {
    const r = (state.roster || []).find(x => x.name === name), cn = r && r.cn ? r.cn : '';
    return cn && cn !== name ? `<span class="big">${esc(cn)}</span><span class="small">${esc(name)}</span>` : `<span class="big">${esc(cn || name)}</span>`;
  }
  const LS_KEY = 'vocab-flash-v1';

  // ---------- state ----------
  const defaults = () => ({
    cutoff: 30,
    topics: TOPICS.map(t => t.name),
    dir: 'en',
    perCard: 1,
    noRepeat: true,
    roster: DEFAULT_ROSTER.map(s => ({ ...s })),
    drawn: [],
    log: [],
    seats: [],
    seatFlip: false,
    seatRules: { apart: 'Zane Xu / Kevin Jiang', posOn: true, genderOn: false, focusOn: false }
  });
  let state = defaults(), savedVersion = window.ROSTER_VERSION;
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    // a saved copy without a version predates versioning, so it always counts as stale
    if (saved && Array.isArray(saved.roster)) { state = { ...defaults(), ...saved }; savedVersion = saved.rosterVersion || ''; }
  } catch (e) { /* ignore */ }
  state.rosterVersion = savedVersion;
  // earlier versions kept a "special" flag and typed name lists for the front / back rows: turn both into tags
  (() => {
    const r = state.seatRules = state.seatRules || {};
    const find = tok => {
      const t = tok.trim().toLowerCase(); if (!t) return null;
      const hit = state.roster.find(s => s.name && (s.name.toLowerCase() === t || s.cn === tok.trim())); if (hit) return hit;
      const pre = state.roster.filter(s => s.name && s.name.toLowerCase().startsWith(t));
      return pre.length === 1 ? pre[0] : null;
    };
    ['front', 'back'].forEach(k => {
      if (typeof r[k] !== 'string') return;
      r[k].split(/[,，;；\n]/).forEach(tok => { const s = find(tok); if (s && !s.pos) s.pos = k; });
      delete r[k];
    });
    if ('specialOn' in r) { r.focusOn = !!r.specialOn; delete r.specialOn; }
    state.roster.forEach(s => { if (s.special && !s.focus) s.focus = 'sleep'; delete s.special; s.focus = s.focus || ''; s.pos = s.pos || ''; s.gender = s.gender || ''; });
  })();
  // the bundled roster changed since this browser last saved: adopt it, keeping what still applies
  const rosterChanged = !!window.ROSTER_VERSION && savedVersion !== window.ROSTER_VERSION;
  if (rosterChanged) {
    const d = defaults(), old = {};
    (state.roster || []).forEach(s => { old[s.name] = s; });
    // tags set in this browser stay with the students who are still in the class
    d.roster.forEach(s => { const o = old[s.name]; if (o) { s.focus = o.focus; if (o.pos) s.pos = o.pos; if (!s.gender && o.gender) s.gender = o.gender; } });
    // the seating chart survives too: leavers free their seat, newcomers take the first empty ones
    const names = d.roster.map(s => s.name), keep = n => names.includes(n);
    const seats = (state.seats || []).map(n => (n && keep(n) ? n : null));
    if (seats.some(Boolean)) names.filter(n => !old[n]).forEach(n => { const k = seats.indexOf(null); if (k >= 0) seats[k] = n; });
    Object.assign(state, {
      roster: d.roster, seats, drawn: (state.drawn || []).filter(keep), seatLocks: (state.seatLocks || []).filter(keep), seatOut: (state.seatOut || []).filter(keep),
      seatRules: { ...d.seatRules, ...state.seatRules }, rosterVersion: window.ROSTER_VERSION
    });
  }
  // older saved rosters have no Chinese names: fill them in from the bundled data by English name
  state.roster.forEach(s => { if (!s.cn) { const d = DEFAULT_ROSTER.find(x => x.name === s.name); if (d && d.cn) s.cn = d.cn; } });
  const save = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } };
  if (rosterChanged) save();

  const $ = id => document.getElementById(id);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const scoreOf = s => (typeof s.score === 'number' ? s.score : 0);

  // ---------- deck ----------
  let deck = [], deckPos = 0;
  function buildDeck() {
    deck = [];
    TOPICS.forEach(t => { if (state.topics.includes(t.name)) t.words.forEach(w => deck.push({ ...w, topic: t.name })); });
    shuffle(deck); deckPos = 0;
    $('poolInfo').textContent = deck.length ? `词库 ${deck.length} 词` : '未选择主题';
  }
  function nextWord() {
    if (!deck.length) return null;
    if (deckPos >= deck.length) { shuffle(deck); deckPos = 0; }
    return deck[deckPos++];
  }
  // a group of `perCard` words shown together on one card
  function nextWords() {
    const n = Math.min(state.perCard, deck.length), out = [];
    for (let i = 0; i < n; i++) { const w = nextWord(); if (w) out.push(w); }
    return out.length ? out : null;
  }

  // ---------- card component ----------
  function makeCard(container) {
    container.innerHTML = `
      <div class="card empty">
        <div class="face front"><span class="tag"></span><span class="side"></span><div class="word">点击「下一张」开始</div><div class="hint">点击卡片 / 空格 翻转</div></div>
        <div class="face back"><span class="tag"></span><span class="side"></span><div class="word"></div><div class="hint">→ 下一张</div></div>
      </div>`;
    const el = container.querySelector('.card');
    let current = null;
    el.addEventListener('click', () => api.flip());
    const api = {
      get word() { return current; },
      // ws: array of words shown together on this card (or null)
      show(ws) {
        current = ws && ws.length ? ws : null;
        el.classList.remove('flipped');
        if (!current) { el.classList.add('empty'); return; }
        el.classList.remove('empty');
        const dir = state.dir === 'mix' ? (Math.random() < 0.5 ? 'en' : 'zh') : state.dir;
        const topics = [...new Set(current.map(w => w.topic))].join(' · ');
        el.querySelectorAll('.tag').forEach(t => t.textContent = topics);
        el.querySelector('.front .side').textContent = dir === 'en' ? 'English' : '中文';
        el.querySelector('.back .side').textContent = dir === 'en' ? '中文' : 'English';
        const fill = (node, key) => {
          node.className = 'word' + (current.length > 1 ? ` multi n${current.length}` : '');
          node.innerHTML = '';
          current.forEach(w => { const s = document.createElement('span'); s.textContent = w[key]; node.appendChild(s); });
        };
        fill(el.querySelector('.front .word'), dir === 'en' ? 'en' : 'zh');
        fill(el.querySelector('.back .word'), dir === 'en' ? 'zh' : 'en');
      },
      flip() { if (current) el.classList.toggle('flipped'); }
    };
    return api;
  }
  const cardA = makeCard($('cardA'));
  const cardB = makeCard($('cardB'));

  // ---------- topics / direction ----------
  function renderTopics() {
    const box = $('topics'); box.innerHTML = '';
    TOPICS.forEach(t => {
      const b = document.createElement('button');
      b.className = 'chip' + (state.topics.includes(t.name) ? ' on' : '');
      b.innerHTML = `${t.name}<small>${t.words.length}</small>`;
      b.onclick = () => {
        state.topics = state.topics.includes(t.name) ? state.topics.filter(n => n !== t.name) : [...state.topics, t.name];
        save(); renderTopics(); buildDeck();
      };
      box.appendChild(b);
    });
    const all = document.createElement('button');
    all.className = 'chip util';
    const allOn = state.topics.length === TOPICS.length;
    all.textContent = allOn ? '清空' : '全选';
    all.onclick = () => { state.topics = allOn ? [] : TOPICS.map(t => t.name); save(); renderTopics(); buildDeck(); };
    box.appendChild(all);
  }
  $('dir').querySelectorAll('button').forEach(b => {
    b.classList.toggle('active', b.dataset.dir === state.dir);
    b.onclick = () => {
      state.dir = b.dataset.dir; save();
      $('dir').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    };
  });

  // ---------- modes ----------
  let mode = 'cards';
  $('modes').querySelectorAll('button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  function setMode(m) {
    mode = m;
    $('modes').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
    document.querySelectorAll('.mode').forEach(s => s.classList.toggle('active', s.id === 'mode-' + m));
    $('toolbar').style.display = (m === 'settings' || m === 'seats') ? 'none' : '';
    if (m === 'seats') renderSeats();
    if (m === 'pick') renderProb();
    if (m === 'settings') renderRoster();
  }

  // ---------- admin mode ----------
  // SHA-256 of the admin password; the flag lives in sessionStorage (cleared when the tab closes)
  const ADMIN_HASH = '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9';
  const ADMIN_KEY = 'vocab-flash-admin';
  let admin = false;
  try { admin = sessionStorage.getItem(ADMIN_KEY) === '1'; } catch (e) { /* ignore */ }
  async function sha256(str) {
    if (!window.crypto || !crypto.subtle) return null;
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function applyAdmin() {
    document.body.classList.toggle('admin', admin);
    $('adminBtn').textContent = admin ? '退出 Admin' : 'Admin';
    try { sessionStorage.setItem(ADMIN_KEY, admin ? '1' : '0'); } catch (e) { /* ignore */ }
    if (!admin && mode === 'settings') setMode('cards');
  }
  function openAdminModal() {
    $('adminErr').textContent = ''; $('adminPw').value = '';
    $('adminModal').hidden = false; setTimeout(() => $('adminPw').focus(), 0);
  }
  function closeAdminModal() { $('adminModal').hidden = true; }
  $('adminBtn').onclick = () => { if (admin) { admin = false; applyAdmin(); } else openAdminModal(); };
  $('adminCancel').onclick = closeAdminModal;
  $('adminModal').addEventListener('click', e => { if (e.target === $('adminModal')) closeAdminModal(); });
  $('adminForm').onsubmit = async e => {
    e.preventDefault();
    const h = await sha256($('adminPw').value);
    if (h === null) { $('adminErr').textContent = '此环境不支持密码校验（需 https 或 localhost）'; return; }
    if (h === ADMIN_HASH) { admin = true; applyAdmin(); closeAdminModal(); }
    else { $('adminErr').textContent = '密码错误'; $('adminPw').select(); }
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('adminModal').hidden) closeAdminModal(); });

  // ---------- weighting ----------
  function eligible() {
    return state.roster.filter(s => s.name && !s.excluded && scoreOf(s) < state.cutoff);
  }
  // rank-based weight: number of eligible students whose score is >= mine
  // lowest score -> weight N, highest -> weight 1, ties share a weight
  function weights(list) {
    return list.map(s => list.filter(o => scoreOf(o) >= scoreOf(s)).length);
  }
  function pickStudent() {
    let pool = eligible();
    if (!pool.length) return null;
    if (state.noRepeat) {
      const left = pool.filter(s => !state.drawn.includes(s.name));
      if (!left.length) { state.drawn = []; } else pool = left;
    }
    const w = weights(pool), total = w.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r < 0) return pool[i]; }
    return pool[pool.length - 1];
  }

  let rolling = false, lastPicked = null;
  function doPick() {
    if (rolling) return;
    const chosen = pickStudent();
    const nameEl = $('pickName');
    if (!chosen) { nameEl.textContent = '没有可抽的学生'; return; }
    const names = eligible().map(s => s.name);
    rolling = true; nameEl.classList.add('rolling'); nameEl.classList.remove('landed');
    let i = 0; const steps = 16;
    const tick = () => {
      if (i < steps) {
        nameEl.textContent = names[Math.floor(Math.random() * names.length)];
        i++; setTimeout(tick, 50 + i * i * 1.6);
      } else {
        nameEl.innerHTML = nameHTML(chosen.name);
        nameEl.classList.remove('rolling'); nameEl.classList.add('landed');
        rolling = false; lastPicked = chosen.name;
        if (state.noRepeat && !state.drawn.includes(chosen.name)) state.drawn.push(chosen.name);
        save(); renderProb();
        cardB.show(nextWords());
      }
    };
    tick();
  }

  function renderProb() {
    const el = eligible(), w = weights(el), total = w.reduce((a, b) => a + b, 0) || 1;
    const rows = state.roster.filter(s => s.name).map(s => {
      const idx = el.indexOf(s);
      return { s, weight: idx >= 0 ? w[idx] : 0, p: idx >= 0 ? w[idx] / total : 0 };
    }).sort((a, b) => scoreOf(a.s) - scoreOf(b.s));
    const maxP = Math.max(...rows.map(r => r.p), 0.0001);
    let html = '<tr><th>学生</th><th>分数</th><th>权重</th><th>概率</th></tr>';
    rows.forEach(r => {
      const out = r.weight === 0;
      const drawn = state.noRepeat && state.drawn.includes(r.s.name);
      const cls = [out ? 'out' : '', drawn ? 'drawn' : '', r.s.name === lastPicked ? 'hot' : ''].join(' ');
      const why = r.s.excluded ? '手动排除' : scoreOf(r.s) >= state.cutoff ? `≥${state.cutoff}` : '';
      const sc = typeof r.s.score === 'number' ? r.s.score : '—';
      html += `<tr class="${cls}"><td>${esc(r.s.cn || r.s.name)}</td><td class="num">${sc}</td><td class="num">${out ? why : r.weight}</td>` +
        `<td class="num">${out ? '' : `<span class="bar" style="width:${Math.round(r.p / maxP * 48)}px"></span>${(r.p * 100).toFixed(1)}%`}</td></tr>`;
    });
    $('probTable').innerHTML = html;
    $('roundInfo').textContent = `${state.noRepeat ? state.drawn.filter(n => el.some(s => s.name === n)).length : '-'} / ${el.length}`;
    $('cutoffEcho').textContent = state.cutoff;
    $('noRepeat').checked = state.noRepeat;
  }
  $('noRepeat').onchange = e => { state.noRepeat = e.target.checked; if (!state.noRepeat) state.drawn = []; save(); renderProb(); };

  // ---------- log ----------
  function record(ok) {
    const ws = cardB.word;
    if (!lastPicked || !ws) return;
    state.log.push({ t: Date.now(), name: lastPicked, en: ws.map(w => w.en).join(' / '), zh: ws.map(w => w.zh).join(' / '), ok });
    if (state.log.length > 500) state.log.shift();
    save(); renderLog();
    $('okBtn').disabled = $('badBtn').disabled = true;
  }
  function renderLog() {
    const ok = state.log.filter(l => l.ok).length;
    $('logStats').textContent = state.log.length ? `（${state.log.length} 次，答对 ${ok}）` : '';
    $('log').innerHTML = state.log.slice().reverse().map(l =>
      `<li><span class="${l.ok ? 'r-ok' : 'r-bad'}">${l.ok ? '✓' : '✗'}</span> ${l.name} · ${l.en} — ${l.zh}</li>`).join('');
  }
  $('copyLog').onclick = () => {
    const txt = state.log.map(l => `${new Date(l.t).toLocaleString()}\t${l.name}\t${l.en}\t${l.zh}\t${l.ok ? '对' : '错'}`).join('\n');
    navigator.clipboard && navigator.clipboard.writeText(txt).then(() => { $('copyLog').textContent = '已复制'; setTimeout(() => $('copyLog').textContent = '复制', 1200); });
  };
  $('clearLog').onclick = () => { if (confirm('清空本次记录？')) { state.log = []; state.drawn = []; save(); renderLog(); renderProb(); } };

  // ---------- roster settings ----------
  function renderRoster() {
    const t = $('roster');
    let html = '<tr><th>#</th><th>英文名</th><th>中文名</th><th>分数</th><th>手动排除</th><th>状态</th><th></th></tr>';
    state.roster.forEach((s, i) => {
      const out = s.excluded || scoreOf(s) >= state.cutoff;
      const status = s.excluded ? '手动排除' : scoreOf(s) >= state.cutoff ? `≥${state.cutoff}，不参与` : (typeof s.score !== 'number' ? '无分数，按 0' : '参与');
      html += `<tr class="${out ? 'out' : ''}"><td>${i + 1}</td>` +
        `<td><input type="text" data-i="${i}" data-k="name" value="${esc(s.name)}"></td>` +
        `<td><input type="text" data-i="${i}" data-k="cn" value="${esc(s.cn || '')}" style="width:90px"></td>` +
        `<td><input type="number" data-i="${i}" data-k="score" value="${typeof s.score === 'number' ? s.score : ''}" style="width:80px"></td>` +
        `<td><input type="checkbox" data-i="${i}" data-k="excluded" ${s.excluded ? 'checked' : ''}></td>` +
        `<td class="status">${status}</td><td><button class="del" data-del="${i}" title="删除">✕</button></td></tr>`;
    });
    t.innerHTML = html;
    $('cutoff').value = state.cutoff;
    t.querySelectorAll('input,select').forEach(inp => inp.onchange = () => {
      const s = state.roster[+inp.dataset.i], k = inp.dataset.k;
      if (k === 'name') s.name = inp.value.trim();
      else if (k === 'cn') s.cn = inp.value.trim();
      else if (k === 'score') s.score = inp.value === '' ? null : Number(inp.value);
      else s.excluded = inp.checked;
      save(); renderRoster();
    });
    t.querySelectorAll('.del').forEach(b => b.onclick = () => { state.roster.splice(+b.dataset.del, 1); save(); renderRoster(); });
  }
  $('cutoff').onchange = e => { state.cutoff = Number(e.target.value) || 0; save(); renderRoster(); };
  $('addRow').onclick = () => { state.roster.push({ name: '', cn: '', gender: '', focus: '', pos: '', score: null, excluded: false }); save(); renderRoster(); };
  $('resetRoster').onclick = () => {
    if (confirm('恢复为默认名单和分数？')) { state.roster = DEFAULT_ROSTER.map(s => ({ ...s })); state.cutoff = 30; state.drawn = []; save(); renderRoster(); }
  };

  // ---------- roster import ----------
  const isNum = v => typeof v === 'number' ? isFinite(v) : /^-?\d+(\.\d+)?$/.test(String(v).trim());
  const isText = v => v !== null && v !== undefined && String(v).trim() !== '' && !isNum(v);

  // minimal CSV/TSV parser (quotes supported); delimiter auto-detected
  function parseDelimited(text) {
    const first = text.split(/\r?\n/).find(l => l.trim()) || '';
    const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
  }

  // a header row is a first row containing no numbers at all
  const headerOf = rows => (rows[0] && rows[0].some(isText) && !rows[0].some(isNum)) ? rows[0] : null;
  const SCORE_KEYS = /quiz|score|mark|test|grade|point|分|成绩|得分/i;

  // name column = most distinct text values; score column = a numeric column to its right,
  // preferring a header that looks like a score, otherwise the one with the most numbers
  function detectColumns(rows) {
    const width = Math.max(...rows.map(r => r.length));
    const header = headerOf(rows), body = header ? rows.slice(1) : rows;
    const col = c => body.map(r => r[c]);
    const numCount = Array.from({ length: width }, (_, c) => col(c).filter(isNum).length);
    const keyed = Array.from({ length: width }, (_, c) => !!(header && SCORE_KEYS.test(String(header[c]))));
    let best = null;
    for (let c = 0; c < width; c++) {
      const distinct = new Set(col(c).filter(isText).map(v => String(v).trim())).size;
      if (distinct < 2) continue;
      let sc = -1;
      for (let d = c + 1; d < width; d++) {
        if (!numCount[d]) continue;
        if (sc < 0 || (keyed[d] && !keyed[sc]) || (keyed[d] === keyed[sc] && numCount[d] > numCount[sc])) sc = d;
      }
      if (sc < 0) continue;
      // ties: prefer the text column closest to the numbers (usually the English name next to the score)
      if (!best || distinct > best.distinct || (distinct === best.distinct && c > best.name)) best = { name: c, score: sc, distinct };
    }
    return best;
  }

  let imported = null, importRows = null, importCols = null, importWb = null;
  const colLabel = (header, c) => header && String(header[c]).trim() ? `${String(header[c]).trim()}（第 ${c + 1} 列）` : `第 ${c + 1} 列`;

  function fillColSelect(sel, width, header, chosen) {
    sel.innerHTML = '';
    for (let c = 0; c < width; c++) { const o = document.createElement('option'); o.value = c; o.textContent = colLabel(header, c); sel.appendChild(o); }
    sel.value = chosen;
  }
  // optional Chinese-name column: the text column (other than the name column) with the most CJK values
  const hasCJK = v => /[㐀-鿿]/.test(String(v));
  function detectCnColumn(rows, nameCol) {
    const width = Math.max(...rows.map(r => r.length)), header = headerOf(rows), body = header ? rows.slice(1) : rows;
    let best = -1, bestN = 0;
    for (let c = 0; c < width; c++) {
      if (c === nameCol) continue;
      const vals = body.map(r => r[c]).filter(isText), cjk = vals.filter(hasCJK).length;
      if (cjk >= 2 && cjk > vals.length / 2 && new Set(vals).size >= 2 && cjk > bestN) { best = c; bestN = cjk; }
    }
    return best;
  }
  // optional gender column: every non-empty value is 男/女/M/F (found automatically, no selector)
  const toGender = v => { const t = String(v ?? '').trim().toUpperCase(); return ['男', 'M', 'MALE', 'BOY'].includes(t) ? 'M' : ['女', 'F', 'FEMALE', 'GIRL'].includes(t) ? 'F' : ''; };
  function detectGenderColumn(rows) {
    const width = Math.max(...rows.map(r => r.length)), header = headerOf(rows), body = header ? rows.slice(1) : rows;
    for (let c = 0; c < width; c++) {
      const vals = body.map(r => r[c]).filter(v => String(v ?? '').trim() !== '');
      if (vals.length >= 2 && vals.every(v => toGender(v))) return c;
    }
    return -1;
  }
  function renderImportPreview() {
    const rows = importRows, cols = importCols, header = headerOf(rows), body = header ? rows.slice(1) : rows;
    const gcol = detectGenderColumn(rows);
    imported = body.filter(r => isText(r[cols.name])).map(r => ({
      name: String(r[cols.name]).replace(/​|‌/g, '').trim(),
      cn: cols.cn >= 0 && isText(r[cols.cn]) ? String(r[cols.cn]).trim() : '',
      gender: gcol >= 0 ? toGender(r[gcol]) : '',
      focus: '', pos: '',
      score: isNum(r[cols.score]) ? Number(r[cols.score]) : null
    }));
    const noScore = imported.filter(s => s.score === null).length;
    $('importInfo').textContent = `共 ${imported.length} 人` + (noScore ? `（${noScore} 人无分数，按 0 计）` : '') + (gcol >= 0 ? '，已识别性别列' : '') + '，确认列选择后再导入';
    $('importTable').innerHTML = '<tr><th>#</th><th>姓名</th><th>中文名</th><th>分数</th></tr>' + imported.map((s, i) =>
      `<tr><td>${i + 1}</td><td>${esc(s.name)}</td><td class="${s.cn ? '' : 'skip'}">${esc(s.cn) || '—'}</td><td class="num ${s.score === null ? 'skip' : ''}">${s.score === null ? '—' : s.score}</td></tr>`).join('');
    $('importPreview').hidden = false;
  }
  function parseImportRows(rows) {
    importRows = rows;
    const cols = detectColumns(rows);
    if (!cols) { $('importInfo').textContent = '没找到「姓名列 + 右侧数字列」的组合'; $('importPreview').hidden = true; imported = null; return; }
    cols.cn = detectCnColumn(rows, cols.name);
    importCols = cols;
    const width = Math.max(...rows.map(r => r.length)), header = headerOf(rows);
    fillColSelect($('importNameCol'), width, header, cols.name);
    fillColSelect($('importScoreCol'), width, header, cols.score);
    fillColSelect($('importCnCol'), width, header, cols.cn);
    const none = document.createElement('option'); none.value = -1; none.textContent = '无'; $('importCnCol').prepend(none); $('importCnCol').value = cols.cn;
    renderImportPreview();
  }
  $('importNameCol').onchange = e => { importCols.name = +e.target.value; renderImportPreview(); };
  $('importScoreCol').onchange = e => { importCols.score = +e.target.value; renderImportPreview(); };
  $('importCnCol').onchange = e => { importCols.cn = +e.target.value; renderImportPreview(); };

  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
      s.onload = res; s.onerror = () => rej(new Error('无法加载 xlsx 解析库（需联网）')); document.head.appendChild(s);
    });
  }
  const sheetRows = (wb, name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' })
    .filter(r => r.some(c => String(c).trim() !== ''));
  async function parseFile(file) {
    importWb = null; $('importSheetWrap').hidden = true;
    if (/\.xlsx?$/i.test(file.name)) {
      await loadSheetJS();
      importWb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      if (importWb.SheetNames.length > 1) {
        const sel = $('importSheet'); sel.innerHTML = '';
        importWb.SheetNames.forEach(n => { const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); });
        $('importSheetWrap').hidden = false;
      }
      return sheetRows(importWb, importWb.SheetNames[0]);
    }
    return parseDelimited(await file.text());
  }
  $('importSheet').onchange = e => { if (importWb) parseImportRows(sheetRows(importWb, e.target.value)); };
  $('importFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    $('importInfo').textContent = '解析中…';
    try { parseImportRows(await parseFile(f)); } catch (err) { $('importInfo').textContent = err.message; }
  };
  $('importParse').onclick = () => {
    const t = $('importText').value;
    if (t.trim()) { importWb = null; $('importSheetWrap').hidden = true; parseImportRows(parseDelimited(t)); }
    else if ($('importFile').files[0]) $('importFile').onchange({ target: $('importFile') });
    else $('importInfo').textContent = '请先选择文件或粘贴内容';
  };
  function applyImport(replace) {
    if (!imported || !imported.length) return;
    if (replace) state.roster = imported.map(s => ({ ...s, excluded: false }));
    else imported.forEach(s => {
      const hit = state.roster.find(r => r.name.toLowerCase() === s.name.toLowerCase());
      if (hit) { hit.score = s.score; if (s.cn) hit.cn = s.cn; if (s.gender) hit.gender = s.gender; } else state.roster.push({ ...s, excluded: false });
    });
    state.drawn = []; save(); renderRoster();
    $('importInfo').textContent = replace ? `已替换为 ${imported.length} 人` : `已合并，当前 ${state.roster.length} 人`;
    $('importPreview').hidden = true; imported = null; $('importText').value = ''; $('importFile').value = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $('importReplace').onclick = () => { if (confirm(`用导入的 ${imported.length} 人替换当前名单？`)) applyImport(true); };
  $('importMerge').onclick = () => applyImport(false);

  // ---------- reset current round ----------
  $('resetRound').onclick = () => {
    if (rolling) return;
    state.drawn = []; lastPicked = null; save(); renderProb();
    $('pickName').textContent = '—'; $('pickName').classList.remove('landed');
    $('okBtn').disabled = $('badBtn').disabled = true;
  };

  // ---------- random seating: 6 columns x 5 rows, every two columns share a desk ----------
  const SEAT_COLS = 6, SEAT_ROWS = 5, SEAT_N = SEAT_COLS * SEAT_ROWS;
  let seatSel = null, seatRolling = false, dragFrom = null;
  const rosterNames = () => state.roster.map(s => s.name).filter(Boolean);
  // students dropped into the bin are left out of the seating chart (the roster itself is untouched)
  const seatOut = () => (state.seatOut = (state.seatOut || []).filter(n => rosterNames().includes(n)));
  const seatNames = () => { const out = seatOut(); return rosterNames().filter(n => !out.includes(n)); };
  const locks = () => (state.seatLocks = state.seatLocks || []);
  const isLocked = name => !!name && locks().includes(name);
  function renderSeats(tmp) {
    const seats = tmp || state.seats;
    const box = $('seatRows'); box.innerHTML = '';
    $('room').classList.toggle('flip', !!state.seatFlip);
    for (let r = 0; r < SEAT_ROWS; r++) {
      const row = document.createElement('div'); row.className = 'seat-row';
      const no = document.createElement('div'); no.className = 'rno'; no.textContent = `${r + 1} 排`; row.appendChild(no);
      for (let d = 0; d < SEAT_COLS / 2; d++) {
        const desk = document.createElement('div'); desk.className = 'desk';
        for (let k = 0; k < 2; k++) {
          const i = r * SEAT_COLS + d * 2 + k, name = seats[i] || '';
          const b = document.createElement('button');
          b.className = 'seat' + (name ? '' : ' empty') + (tmp ? ' rolling' : '') + (seatSel === i ? ' sel' : '') +
            (!tmp && seatWarn.has(i) ? ' warn' : '') + (!tmp && isLocked(name) ? ' locked' : '');
          b.innerHTML = name ? nameHTML(name) + (isLocked(name) ? '<span class="lock" title="已锁定，重新排座时不动">🔒</span>' : '') : '空';
          b.title = name ? '单击选中后再点另一座位可互换；拖拽可互换；双击锁定/解锁' : '';
          b.onclick = () => clickSeat(i);
          b.ondblclick = () => toggleLock(i);
          // drag & drop swap
          b.draggable = !tmp && !!name;
          b.ondragstart = e => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch (x) { /* ignore */ } b.classList.add('dragging'); $('seatBin').classList.add('armed'); };
          b.ondragend = () => { dragFrom = null; box.querySelectorAll('.dragover,.dragging').forEach(x => x.classList.remove('dragover', 'dragging')); $('seatBin').classList.remove('armed', 'dragover'); };
          b.ondragover = e => { if (dragFrom !== null && dragFrom !== i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; b.classList.add('dragover'); } };
          b.ondragleave = () => b.classList.remove('dragover');
          b.ondrop = e => { e.preventDefault(); if (dragFrom !== null && dragFrom !== i) swapSeats(dragFrom, i); dragFrom = null; };
          desk.appendChild(b);
        }
        row.appendChild(desk);
      }
      box.appendChild(row);
    }
    const n = seatNames().length, placed = (state.seats || []).filter(Boolean).length, lk = locks().length, out = seatOut().length;
    const outTxt = out ? `，移出 ${out} 人` : '';
    $('seatInfo').textContent = placed ? `已安排 ${placed} 人 / 参与排座 ${n} 人` + (lk ? `，锁定 ${lk} 人` : '') + outTxt + (n > SEAT_N ? `（超过 ${SEAT_N} 个座位，多出的未安排）` : '')
      : `参与排座 ${n} 人${outTxt}，点击「随机排座」开始`;
    renderSeatOut(); renderTags();
  }
  // removed students, shown beside the bin; click one to put them back
  function renderSeatOut() {
    const box = $('seatOut'), out = seatOut(); box.innerHTML = '';
    if (!out.length) { box.textContent = '移出的学生不参与排座，名单和抽人不受影响。'; return; }
    const label = document.createElement('span'); label.textContent = '已移出（点击恢复）：'; box.appendChild(label);
    out.forEach(name => {
      const r = state.roster.find(x => x.name === name), b = document.createElement('button');
      b.className = 'chip-out'; b.title = '恢复到座位表';
      b.innerHTML = esc(r && r.cn ? r.cn : name) + (r && r.cn && r.cn !== name ? ` <small>${esc(name)}</small>` : '') + ' ↩';
      b.onclick = () => restoreSeat(name);
      box.appendChild(b);
    });
  }
  function removeFromSeats(i) {
    if (seatRolling) return;
    const s = (state.seats || []).slice(); while (s.length < SEAT_N) s.push(null);
    const name = s[i]; if (!name) return;
    s[i] = null; state.seats = s;
    state.seatLocks = locks().filter(n => n !== name);
    if (!seatOut().includes(name)) state.seatOut.push(name);
    seatSel = null; seatWarn = ruleViolations(s, resolveRules()); save(); renderSeats();
  }
  function restoreSeat(name) {
    state.seatOut = seatOut().filter(n => n !== name);
    // back into the first empty seat when a chart exists; otherwise the next shuffle seats them
    const s = (state.seats || []).slice();
    if (s.some(Boolean) && !s.includes(name)) {
      while (s.length < SEAT_N) s.push(null);
      const k = s.indexOf(null); if (k >= 0) s[k] = name;
      state.seats = s; seatWarn = ruleViolations(s, resolveRules());
    }
    save(); renderSeats();
  }
  (() => {
    const bin = $('seatBin');
    bin.ondragover = e => { if (dragFrom !== null) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; bin.classList.add('dragover'); } };
    bin.ondragleave = () => bin.classList.remove('dragover');
    bin.ondrop = e => { e.preventDefault(); const i = dragFrom; dragFrom = null; bin.classList.remove('dragover', 'armed'); if (i !== null && admin) removeFromSeats(i); };
  })();
  function swapSeats(a, b) {
    const s = (state.seats || []).slice(); while (s.length < SEAT_N) s.push(null);
    [s[a], s[b]] = [s[b], s[a]]; state.seats = s; seatSel = null; seatWarn = ruleViolations(s, resolveRules()); save(); renderSeats();
  }
  function clickSeat(i) {
    if (seatRolling) return;
    if (seatSel === null) { seatSel = i; renderSeats(); }
    else if (seatSel === i) { seatSel = null; renderSeats(); }
    else swapSeats(seatSel, i);
  }
  function toggleLock(i) {
    if (seatRolling) return;
    const name = (state.seats || [])[i]; if (!name) return;
    const l = locks(), k = l.indexOf(name);
    if (k >= 0) l.splice(k, 1); else l.push(name);
    seatSel = null; save(); renderSeats();
  }
  const randomSeating = () => { const s = shuffle(seatNames()).slice(0, SEAT_N); while (s.length < SEAT_N) s.push(null); return s; };

  // --- seating rules: tag groups (boys/girls, sleeping/listening, front/back rows) and pairs to keep apart ---
  const rowOf = i => Math.floor(i / SEAT_COLS);
  // resolve a typed token ("Kevin J") to one roster name by case-insensitive prefix; null if none/ambiguous
  function resolveName(token, names) {
    const t = token.toLowerCase().replace(/\s+/g, ' ');
    const exact = names.find(n => n.toLowerCase() === t); if (exact) return exact;
    // a Chinese name typed in a rule maps to that student's key
    const byCn = state.roster.find(s => s.cn && s.cn === token.trim() && names.includes(s.name)); if (byCn) return byCn.name;
    const hits = names.filter(n => n.toLowerCase().startsWith(t));
    return hits.length === 1 ? hits[0] : null;
  }
  const ruleOn = k => { const r = state.seatRules || {}; return k === 'pos' ? r.posOn !== false : !!r[k + 'On']; };
  // "back two rows" are the last two rows actually in use, so a small class is not sent to empty rows at the back
  const backFrom = () => Math.max(0, Math.min(SEAT_ROWS, Math.max(2, Math.ceil(seatNames().length / SEAT_COLS))) - 2);
  function resolveRules() {
    // resolve against the whole roster so a rule naming a removed student is not reported as unknown
    const names = rosterNames(), r = state.seatRules || {}, bad = [];
    const apart = String(r.apart || '').split(/\n/).map(line => {
      const pair = line.split(/[\/、,，;；]/).map(x => x.trim()).filter(Boolean);
      if (pair.length < 2) return null;
      const a = resolveName(pair[0], names), b = resolveName(pair[1], names);
      if (!a) bad.push(pair[0]); if (!b) bad.push(pair[1]);
      return a && b && a !== b ? [a, b] : null;
    }).filter(Boolean);
    // tag rules, each switched on by its checkbox; a student with no tag in a group is not bound by that group
    const tagged = (k, v) => (ruleOn(k) ? state.roster.filter(s => s.name && s[k] === v).map(s => s.name) : []);
    const gender = {}; if (ruleOn('gender')) state.roster.forEach(s => { if (s.name && s.gender) gender[s.name] = s.gender; });
    const sleep = new Set(tagged('focus', 'sleep')), listen = new Set(tagged('focus', 'listen'));
    return { back: tagged('pos', 'back'), front: tagged('pos', 'front'), backFrom: backFrom(), apart, bad, gender, sleep, listen };
  }
  // neighbours that count as "next to": the desk mate, and the seat directly behind (the aisle separates desks)
  const NEIGHBOURS = [];
  for (let i = 0; i < SEAT_N; i++) {
    if (i % 2 === 0) NEIGHBOURS.push([i, i + 1]);
    if (i + SEAT_COLS < SEAT_N) NEIGHBOURS.push([i, i + SEAT_COLS]);
  }
  const clash = (a, b, rules) => !!a && !!b &&
    ((rules.sleep.has(a) && rules.sleep.has(b)) || (rules.gender[a] && rules.gender[b] && rules.gender[a] !== rules.gender[b]));
  // seat indices that break a rule for the given arrangement
  function ruleViolations(seats, rules) {
    const pos = {}; seats.forEach((n, i) => { if (n) pos[n] = i; });
    const v = new Set();
    rules.back.forEach(n => { if (n in pos && rowOf(pos[n]) < rules.backFrom) v.add(pos[n]); });
    rules.front.forEach(n => { if (n in pos && rowOf(pos[n]) > 1) v.add(pos[n]); });
    rules.apart.forEach(([a, b]) => { if (a in pos && b in pos && rowOf(pos[a]) === rowOf(pos[b])) { v.add(pos[a]); v.add(pos[b]); } });
    NEIGHBOURS.forEach(([a, b]) => { if (clash(seats[a], seats[b], rules)) { v.add(a); v.add(b); } });
    return v;
  }
  // cost used by the annealer: broken rules dominate; a small pull towards the front-left keeps the room compact
  function seatingCost(seats, rules, backSet, frontSet) {
    let hard = 0, soft = 0; const row = {};
    for (let i = 0; i < SEAT_N; i++) {
      const n = seats[i]; if (!n) continue;
      const r = rowOf(i); row[n] = r;
      soft += r * 0.1 + (i % SEAT_COLS) * 0.004;
      if (r < rules.backFrom && backSet.has(n)) hard++;
      if (r > 1 && frontSet.has(n)) hard++;
    }
    for (const [a, b] of rules.apart) if (a in row && b in row && row[a] === row[b]) hard++;
    for (const [a, b] of NEIGHBOURS) if (clash(seats[a], seats[b], rules)) hard++;
    // a preference, not a rule: a sleeper is better off sharing a desk with someone tagged as listening
    if (rules.sleep.size && rules.listen.size) for (let i = 0; i < SEAT_N; i += 2) {
      const a = seats[i], b = seats[i + 1];
      if ((rules.sleep.has(a) && !rules.listen.has(b)) || (rules.sleep.has(b) && !rules.listen.has(a))) soft += 0.3;
    }
    return { hard, total: hard * 10 + soft };
  }
  // simulated annealing over seat swaps (empty seats included, locked seats never move)
  function annealSeating(start, rules, fixed) {
    const backSet = new Set(rules.back), frontSet = new Set(rules.front);
    const movable = []; for (let i = 0; i < SEAT_N; i++) if (!(i in fixed)) movable.push(i);
    let best = { seats: start.slice(), ...seatingCost(start, rules, backSet, frontSet) };
    for (let run = 0; run < 4 && (run === 0 || best.hard > 0); run++) {
      const cur = run === 0 ? start.slice() : best.seats.slice();
      let c = seatingCost(cur, rules, backSet, frontSet);
      const STEPS = 30000;
      for (let k = 0; k < STEPS; k++) {
        const T = 3 * Math.pow(0.01 / 3, k / STEPS);
        const a = movable[Math.floor(Math.random() * movable.length)], b = movable[Math.floor(Math.random() * movable.length)];
        if (a === b || (!cur[a] && !cur[b])) continue;
        [cur[a], cur[b]] = [cur[b], cur[a]];
        const n = seatingCost(cur, rules, backSet, frontSet), d = n.total - c.total;
        if (d <= 0 || Math.random() < Math.exp(-d / T)) {
          c = n;
          if (c.total < best.total) best = { seats: cur.slice(), ...c };
        } else [cur[a], cur[b]] = [cur[b], cur[a]];
      }
    }
    return best.seats;
  }
  // place rule groups into their allowed seats first, everyone else at random; retry until no violations
  function constrainedSeating(rules) {
    const all = seatNames();
    // locked people keep their current seat; everyone else is dealt into the remaining front-most seats
    const fixed = {}; (state.seats || []).forEach((nm, i) => { if (nm && isLocked(nm) && all.includes(nm)) fixed[i] = nm; });
    const fixedNames = new Set(Object.values(fixed));
    const names = all.filter(x => !fixedNames.has(x)).slice(0, SEAT_N - fixedNames.size), n = names.length;
    const used = []; for (let i = 0; used.length < n && i < SEAT_N; i++) if (!(i in fixed)) used.push(i);
    let best = null;
    for (let attempt = 0; attempt < 400; attempt++) {
      const seats = Array(SEAT_N).fill(null), free = new Set(used), placed = new Set();
      Object.entries(fixed).forEach(([i, nm]) => { seats[+i] = nm; });
      const put = (name, allowed) => {
        const opts = shuffle(allowed.filter(i => free.has(i)));
        const i = opts.length ? opts[0] : shuffle([...free])[0];
        seats[i] = name; free.delete(i); placed.add(name);
      };
      shuffle(rules.back.filter(x => names.includes(x))).forEach(x => put(x, used.filter(i => rowOf(i) >= rules.backFrom)));
      shuffle(rules.front.filter(x => names.includes(x) && !placed.has(x))).forEach(x => put(x, used.filter(i => rowOf(i) <= 1)));
      const rest = shuffle(names.filter(x => !placed.has(x))), slots = shuffle([...free]);
      rest.forEach((x, k) => seats[slots[k]] = x);
      const v = ruleViolations(seats, rules);
      if (!best || v.size < best.v.size) best = { seats, v };
      if (!v.size) break;
    }
    // neighbour rules rarely fall out of random dealing, and the desk-mate preference never does: search for them
    if (best.v.size || (rules.sleep.size && rules.listen.size)) {
      const seats = annealSeating(best.seats, rules, fixed);
      best = { seats, v: ruleViolations(seats, rules) };
    }
    return best;
  }
  let seatWarn = new Set();
  $('seatShuffle').onclick = () => {
    if (seatRolling) return;
    if (!seatNames().length) { $('seatInfo').textContent = '名单为空，请先在「名单设置」里添加或导入学生'; return; }
    seatRolling = true; seatSel = null;
    let i = 0;
    const tick = () => {
      if (i++ < 10) { renderSeats(randomSeating()); setTimeout(tick, 70 + i * 12); }
      else {
        const rules = resolveRules(), best = constrainedSeating(rules);
        state.seats = best.seats; seatWarn = best.v; seatRolling = false; save(); renderSeats();
        const msg = [];
        if (best.v.size) msg.push(`有 ${best.v.size} 个座位无法满足规则（红框）`);
        if (rules.bad.length) msg.push(`规则里没找到：${rules.bad.join('、')}`);
        $('ruleInfo').textContent = msg.length ? msg.join('；') : '规则全部满足';
        if (msg.length) $('seatInfo').textContent += '　' + msg.join('；');
      }
    };
    tick();
  };
  // after a rule or tag change: show at once whether the chart on screen still passes
  function recheckSeats() {
    const rules = resolveRules();
    seatWarn = (state.seats || []).some(Boolean) ? ruleViolations(state.seats, rules) : new Set();
    renderSeats();
    $('ruleInfo').textContent = rules.bad.length ? `规则里没找到：${rules.bad.join('、')}`
      : seatWarn.size ? `当前座位有 ${seatWarn.size} 个不满足规则（红框），重新排座可解决` : '已保存';
  }
  $('ruleApart').value = (state.seatRules || {}).apart || '';
  $('ruleApart').onchange = () => { state.seatRules = { ...(state.seatRules || {}), apart: $('ruleApart').value }; save(); recheckSeats(); };
  // tag panel: one switch per group, and one row of tags per student
  function renderTags() {
    const out = seatOut(), list = state.roster.filter(s => s.name), inChart = list.filter(s => !out.includes(s.name));
    $('tagRules').innerHTML = TAG_GROUPS.map(g => {
      const counts = g.tags.map(([v, l]) => `${l} ${inChart.filter(s => s[g.key] === v).length}`);
      const none = inChart.filter(s => !g.tags.some(([v]) => v === s[g.key])).length;
      if (none) counts.push(`未贴 ${none}`);
      const extra = g.key === 'pos' ? `（后两排 = 有人坐的最后两排，现在从第 ${backFrom() + 1} 排起）` : '';
      return `<label class="chk"><input type="checkbox" data-rule="${g.key}"${ruleOn(g.key) ? ' checked' : ''}> <b>${g.tags.map(t => t[1]).join(' / ')}</b>${g.rule}${extra}<small>${counts.join(' · ')}</small></label>`;
    }).join('');
    $('tagList').innerHTML = list.map(s =>
      `<div class="tag-row${out.includes(s.name) ? ' out' : ''}"><span class="who">${esc(s.cn || s.name)}${s.cn && s.cn !== s.name ? `<small>${esc(s.name)}</small>` : ''}</span>` +
      TAG_GROUPS.map(g => '<span class="tag-set">' + g.tags.map(([v, l]) =>
        `<button class="tag${s[g.key] === v ? ' on' : ''}" data-name="${esc(s.name)}" data-k="${g.key}" data-v="${v}">${l}</button>`).join('') + '</span>').join('') + '</div>').join('');
  }
  $('tagRules').onchange = e => {
    const k = e.target.dataset.rule; if (!k) return;
    state.seatRules = { ...(state.seatRules || {}), [k + 'On']: e.target.checked }; save(); recheckSeats();
  };
  // click a tag to set it, click it again to clear it
  $('tagList').onclick = e => {
    const b = e.target.closest('.tag'); if (!b) return;
    const s = state.roster.find(x => x.name === b.dataset.name); if (!s) return;
    s[b.dataset.k] = s[b.dataset.k] === b.dataset.v ? '' : b.dataset.v; save(); recheckSeats();
  };
  $('seatFlip').onclick = () => { state.seatFlip = !state.seatFlip; save(); renderSeats(); };
  $('seatClear').onclick = () => { if (confirm('清空当前座位表（包括锁定）？')) { state.seats = []; state.seatLocks = []; seatSel = null; seatWarn = new Set(); save(); renderSeats(); } };
  $('seatCopy').onclick = () => {
    const rows = [];
    for (let r = 0; r < SEAT_ROWS; r++) rows.push(Array.from({ length: SEAT_COLS }, (_, c) => state.seats[r * SEAT_COLS + c] || '').join('\t'));
    navigator.clipboard && navigator.clipboard.writeText('讲台\n' + rows.join('\n')).then(() => {
      $('seatCopy').textContent = '已复制'; setTimeout(() => $('seatCopy').textContent = '复制座位表', 1200);
    });
  };

  // ---------- buttons / keys ----------
  $('flipA').onclick = () => cardA.flip();
  $('nextA').onclick = () => cardA.show(nextWords());
  $('flipB').onclick = () => cardB.flip();
  $('nextB').onclick = () => { cardB.show(nextWords()); $('okBtn').disabled = $('badBtn').disabled = !lastPicked; };
  // slider: words per card
  const perCardEl = $('perCard');
  perCardEl.value = state.perCard; $('perCardVal').textContent = state.perCard;
  perCardEl.oninput = () => { state.perCard = Number(perCardEl.value); $('perCardVal').textContent = state.perCard; save(); };
  perCardEl.onchange = () => { perCardEl.blur(); (mode === 'cards' ? cardA : cardB).show(nextWords()); };
  $('pickBtn').onclick = () => { doPick(); $('okBtn').disabled = $('badBtn').disabled = false; };
  $('okBtn').onclick = () => record(true);
  $('badBtn').onclick = () => record(false);

  document.addEventListener('keydown', e => {
    const t = e.target;
    if (!$('adminModal').hidden || mode === 'settings' || mode === 'seats' || (t && t.matches && t.matches('input,textarea,select'))) return;
    // a focused button would also fire click on space/enter keyup; drop focus first
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
    const k = e.key;
    if (k === ' ' || k === 'Enter') { e.preventDefault(); (mode === 'cards' ? cardA : cardB).flip(); }
    else if (k === 'ArrowRight' || k.toLowerCase() === 'n') { e.preventDefault(); (mode === 'cards' ? $('nextA') : $('nextB')).click(); }
    else if (mode === 'pick' && k.toLowerCase() === 'p') { e.preventDefault(); $('pickBtn').click(); }
    else if (mode === 'pick' && k === '1') { $('okBtn').click(); }
    else if (mode === 'pick' && k === '2') { $('badBtn').click(); }
  });

  // ---------- init ----------
  applyAdmin(); renderTopics(); buildDeck(); renderLog(); renderProb();
  $('okBtn').disabled = $('badBtn').disabled = true;
  cardA.show(nextWords());
})();
