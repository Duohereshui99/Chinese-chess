{
/* ===== 界面 ===== */
const $ = id => document.getElementById(id);
const CELL = 100, MX = 62, MY = 92, BW = 924, BH = 1084, SAVE = 'xiangqi.game.1', TALLY = 'xiangqi.tally.1', SETUP = 'xiangqi.setup.1';
const LEVELS = createXiangqi.LEVELS;
const X = createXiangqi({ rulesOnly: true });              // 主线程这份只管规则和记谱
const GLYPH = /*GLYPHS*/{};
const SOUND = /*SOUNDS*/{};                                // 落子声：22050 Hz 单声道 16 位，move 有三种轮着用
const CHARS = '帥仕相馬車炮兵將士象馬車砲卒';               // 下标 = 兵种 + 7×颜色
const COLOR = '红黑', MODES = ['人机对战', '双人对战'], SIDES = ['红棋，先走', '黑棋，后走'], SEATS = ['并排看', '面对面'], ODDS = ['不让', '单马', '双马', '一车'];
const SEAT_TIP = ['两个人用这台设备轮流走，棋子的字都朝下。', '两个人用这台设备轮流走，对面那方的棋子倒过来显示。'];
const HOW = ['将帅只在九宫里走，每次直走一格', '士只在九宫里斜走一格', '象走田字，不能过河，田心有子就走不了', '马走日字，紧挨着的直路上有子就会被别住',
  '车直走不限格数，但不能越子', '炮走法像车，吃子必须隔一个子', '兵过河前只能向前，过河后可以横走，不能后退'];

/* P 是开始界面上的选择，S 是当前这一局。duo：0 人机、1 双人；me：屏幕下方那一方，0 红、1 黑；seat：1 为面对面坐 */
const P = { duo: 0, me: 0, level: 3, odds: 0, seat: 0, sound: true, dots: true };
const S = { duo: 0, me: 0, level: 3, odds: 0, seat: 0, moves: [], ended: null, counted: false };
let tally = {};                                            // 战绩 { 难度: [胜, 负, 和], duo: [红胜, 黑胜, 和] }
/* 由状态推出来的 */
let playing = false, snaps = [], texts = [], state = null, view = -1, sel = 0, arrow = 0, lastScore = 0, cursor = 0;
const colorOf = id => id > 31 ? 1 : 0;
const human = side => S.duo === 1 || side === S.me;

/* ---------- 棋子与棋盘 ---------- */
const g = (ch, fill, dx, dy, k) => `<path transform="translate(${dx} ${dy}) scale(${k})" d="${GLYPH[ch]}" fill="${fill}"/>`;
$('pieces').innerHTML = [...CHARS].map((ch, i) => `<path id="g${i}" d="${GLYPH[ch]}"/>`).join('') +
  [...'pq'].map(k => [...CHARS].map((ch, i) => {           // p 正放，q 的字倒过来，给坐在对面的人看
    const ink = i < 7 ? '#b01a10' : '#1d1814', s = k === 'q' ? -1 : 1;
    return `<g id="${k}${i}"><use href="#disc"/><circle cx=".8" cy="1.2" r="36.5" fill="none" stroke="#fff6de" stroke-width="2.4"/><circle r="36.5" fill="none" stroke="${ink}" stroke-width="2.4"/>` +
      `<use href="#g${i}" transform="translate(1.1 1.6) scale(${s * .152})" fill="#fff6de"/><use href="#g${i}" transform="scale(${s * .15})" fill="${ink}" stroke="${ink}" stroke-width="7" stroke-linejoin="round"/></g>`;
  }).join('')).join('');

const px = c => MX + c * CELL, py = r => MY + r * CELL;
const flip = () => S.me === 1;
const xy = s => { const r = X.rowOf(s), c = X.colOf(s); return flip() ? [px(8 - c), py(9 - r)] : [px(c), py(r)]; };

function drawBoard() {
  let d = '';
  for (let r = 0; r < 10; r++) d += `M${px(0)} ${py(r)}H${px(8)}`;
  for (let c = 0; c < 9; c++) d += c % 8 ? `M${px(c)} ${py(0)}V${py(4)}M${px(c)} ${py(5)}V${py(9)}` : `M${px(c)} ${py(0)}V${py(9)}`;
  for (const r of [0, 7]) d += `M${px(3)} ${py(r)}L${px(5)} ${py(r + 2)}M${px(5)} ${py(r)}L${px(3)} ${py(r + 2)}`;
  const spots = [[2, 1], [2, 7], [7, 1], [7, 7]];
  for (const c of [0, 2, 4, 6, 8]) spots.push([3, c], [6, c]);
  for (const [r, c] of spots) for (const a of [-1, 1]) for (const b of [-1, 1]) {
    if (c === 0 && a < 0 || c === 8 && a > 0) continue;
    const x = px(c) + a * 9, y = py(r) + b * 9;
    d += `M${x + a * 17} ${y}H${x}V${y + b * 17}`;
  }
  const facing = S.duo && S.seat, num = (y, list, turned) => [...list].map((t, i) => `<text class="num" x="${px(i)}" y="${y}"${turned ? ` transform="rotate(180 ${px(i)} ${y - 10})"` : ''}>${t}</text>`).join('');
  const river = (ch, x) => `<g opacity=".72">${g(ch, '#5a3110', x, py(4.5), .17)}</g>`;
  $('svg').innerHTML = `<path class="grid" d="${d}"/><rect class="grid" x="${px(0) - 12}" y="${py(0) - 12}" width="824" height="924" style="stroke-width:6"/>` +
    river('楚', px(1.35)) + river('河', px(2.45)) + river('漢', px(5.55)) + river('界', px(6.65)) +
    num(34, flip() ? '一二三四五六七八九' : '123456789', facing) + num(BH - 12, flip() ? '987654321' : '九八七六五四三二一') +
    '<g id="under"></g><g id="men"></g><g id="over"></g><rect class="cursor" id="cur" width="92" height="92" rx="10"/>';
  let men = '';
  for (let id = 16; id < 48; id++) {
    const side = colorOf(id), kind = X.typeOf(id) + 7 * side;
    men += `<g class="pc off${human(side) ? ' of' + side : ''}" id="m${id}"><use href="#shade"/><g class="body"><use href="#${facing && side !== S.me ? 'q' : 'p'}${kind}"/></g></g>`;
  }
  $('men').innerHTML = men;
}

const noise = (() => {
  const T = new Float32Array(65536); let q = 7;
  for (let i = 0; i < T.length; i++) { q = Math.imul(q, 1664525) + 1013904223 | 0; T[i] = (q >>> 8 & 0xffff) / 65535; }
  const at = (i, j) => T[(i & 255) | (j & 255) << 8];
  return (x, y) => {
    const a = Math.floor(x), b = Math.floor(y); let u = x - a, v = y - b; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    return (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
  };
})();
function grain(cv, w, h, color) {                          // color(x, y) 返回 [r, g, b]
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(w, h), D = im.data;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const c = color(x, y); D[i] = c[0]; D[i + 1] = c[1]; D[i + 2] = c[2]; D[i + 3] = 255; }
  ctx.putImageData(im, 0, 0);
  return cv;
}
let wooden = false;
function paintWood() {                                     // 棋盘：程序生成的横向木纹
  if (wooden) return;
  wooden = true;
  const w = 616, h = 712;
  grain($('wood'), w, h, (x, y) => {
    const bend = noise(x * .005, y * .011) * 7 + noise(x * .013, y * .02 + 40) * 1.6;
    const ring = Math.sin((y * .045 + bend) * 3.1), fine = noise(x * .02, y * .9 + 90) - .5, pore = noise(x * .05, y * 2.1) > .8 ? -.1 : 0;
    const t = .5 + ring * .13 + fine * .3 + pore, glow = 1.05 - .13 * Math.hypot(x / w - .42, y / h - .36);
    return [(196 + 34 * t) * glow, (143 + 40 * t) * glow, (80 + 38 * t) * glow];
  });
}

/* 开始界面上的大棋子：木纹、倒角、刻字都画在 canvas 上。kind 是 CHARS 的下标 */
let slab = null;
function paintPiece(cv, kind) {
  if (cv.dataset.kind === String(kind)) return;
  cv.dataset.kind = kind;
  slab = slab || grain(document.createElement('canvas'), 480, 480, (x, y) => {
    const bend = noise(x * .0057, y * .01 + 7) * 6 + noise(x * .014, y * .021 + 70) * 1.5;
    const t = .5 + Math.sin((y * .024 + bend) * 3) * .2 + (noise(x * .021, y * .62 + 30) - .5) * .34;
    return [226 + 24 * t, 188 + 34 * t, 128 + 44 * t];
  });
  const n = 640, K = 880 / n, c = cv.getContext('2d'), R = 262, x = n / 2, y = 286, deep = 38, ink = kind < 7 ? '#ab190f' : '#211a15';
  cv.width = cv.height = n * K;
  const base = () => c.setTransform(K, 0, 0, K, 0, 0), shadow = (color, blur, dx, dy) => { c.shadowColor = color; c.shadowBlur = blur * K; c.shadowOffsetX = dx * K; c.shadowOffsetY = dy * K; };
  base();
  const slope = (...stops) => { const s = c.createLinearGradient(x - R * .7, y - R * .7, x + R * .7, y + R * .7); stops.forEach((k, i) => s.addColorStop(i / (stops.length - 1), k)); return s; };
  const ring = (r, w, style) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.lineWidth = w; c.strokeStyle = style; c.stroke(); };
  const wall = c.createLinearGradient(x - R, 0, x + R, 0);
  [[0, '#7a4d20'], [.22, '#c8965a'], [.5, '#b17f45'], [.8, '#8a5a29'], [1, '#573312']].forEach(([a, k]) => wall.addColorStop(a, k));
  c.save(); shadow('#000b', 46, 12, 30);
  c.fillStyle = wall; c.beginPath(); c.arc(x, y + deep, R, 0, Math.PI); c.arc(x, y, R, Math.PI, 0); c.closePath(); c.fill(); c.restore();
  c.save(); c.beginPath(); c.arc(x, y, R, 0, 7); c.clip();
  c.translate(x, y); c.rotate(kind * .7 - .3); c.drawImage(slab, -R, -R, 2 * R, 2 * R); base();
  const glow = c.createRadialGradient(x - R * .4, y - R * .5, 10, x - R * .3, y - R * .4, R * 1.5);
  glow.addColorStop(0, '#fffaf0a8'); glow.addColorStop(.5, '#fffaf020'); glow.addColorStop(1, '#5a310a70');
  c.fillStyle = glow; c.fillRect(0, 0, n, n); c.restore();
  ring(R - 7, 14, slope('#fffaf0', '#e9cb95', '#9c6b32')); ring(R - 15, 2, '#8a5a2966');
  ring(R * .805 + 2, 17, slope('#e0b77a00', '#fff6e0')); ring(R * .805, 14, ink); ring(R * .805 - 5, 4, slope('#0008', '#0000'));
  const glyph = new Path2D(GLYPH[CHARS[kind]]), k = R / 45 * .15;
  const cut = (dx, dy, style) => { c.setTransform(K * k, 0, 0, K * k, K * (x + dx), K * (y + dy)); c.lineJoin = 'round'; c.lineWidth = 8; c.fillStyle = c.strokeStyle = style; c.fill(glyph); c.stroke(glyph); };
  cut(5, 7, '#fff8e6'); cut(0, 0, ink);
  c.save(); c.clip(glyph); shadow('#000c', 9, 5, 8);      // 刻痕里的阴影
  c.lineWidth = 9; c.strokeStyle = ink; c.stroke(glyph); c.restore();
}

/* ---------- 画出某一刻的局面 ---------- */
const shown = () => view < 0 ? snaps.length - 1 : view;
const myTurn = () => state && !state.over && !S.ended && human(X.side) && view < 0;
const corner = (s, cls) => {
  const [x, y] = xy(s), a = 47, b = 27;
  return `<path class="mark ${cls}" d="M${x - a} ${y - b}V${y - a}H${x - b}M${x + b} ${y - a}H${x + a}V${y - b}M${x + a} ${y + b}V${y + a}H${x + b}M${x - b} ${y + a}H${x - a}V${y + b}"/>`;
};
function render() {
  const n = shown(), sn = snaps[n], mv = n ? S.moves[n - 1] : 0;
  for (let id = 16; id < 48; id++) {
    const el = $('m' + id), s = sn.sq[id];
    el.classList.toggle('off', !s);
    el.classList.toggle('up', !!s && s === sel && view < 0);
    if (!s) continue;
    const [x, y] = xy(s), t = `translate(${x}px,${y}px)`;
    if (el.style.transform !== t) {
      if (s === mv >> 8 && el.style.transform) {           // 走动的这枚棋子提起来，盖在别的棋子上面
        el.classList.remove('hop');
        if (el.nextSibling) $('men').append(el);
        el.getBoundingClientRect();
        if (hop) el.classList.add('hop');
      }
      el.style.transform = t;
    }
  }
  let under = '', over = '';
  if (mv) under += corner(mv & 255, 'old') + corner(mv >> 8, '');
  if (sn.check) { const [x, y] = xy(sn.sq[16 + 16 * sn.side]); under += `<circle class="alarm" cx="${x}" cy="${y}" r="52"/>`; }
  if (sel && view < 0 && P.dots) for (const m of state.legal) if ((m & 255) === sel) {
    const [x, y] = xy(m >> 8);
    over += X.pieceAt(m >> 8) ? `<circle class="ring" cx="${x}" cy="${y}" r="49"/>` : `<circle class="dot" cx="${x}" cy="${y}" r="13"/>`;
  }
  if (arrow && view < 0) {
    const [a, b] = xy(arrow & 255), [c, d] = xy(arrow >> 8), l = Math.hypot(c - a, d - b), deg = Math.atan2(d - b, c - a) * 180 / Math.PI;
    over += `<path class="arrow" transform="translate(${a} ${b}) rotate(${deg})" d="M26-9H${l - 48}V-27L${l - 8} 0L${l - 48} 27V9H26Z"/>`;
  }
  $('under').innerHTML = under; $('over').innerHTML = over;
  if (cursor) { const [x, y] = xy(cursor); $('cur').setAttribute('x', x - 46); $('cur').setAttribute('y', y - 46); }
  const live = view < 0 && !state.over && !S.ended;
  $('svg').dataset.turn = live ? X.side : '';
  $('mySide').classList.toggle('turn', live && X.side === S.me); $('foeSide').classList.toggle('turn', live && X.side !== S.me);
  const lost = side => sn.gone.filter(id => colorOf(id) === side).map((id, i, all) =>      // 同一种棋子叠在一起
    `<i${all[i + 1] && X.typeOf(all[i + 1]) === X.typeOf(id) ? ' class="same"' : ''}><svg viewBox="-46 -46 92 96" aria-hidden="true"><use href="#p${X.typeOf(id) + 7 * side}"/></svg></i>`).join('');
  $('myLost').innerHTML = lost(S.me ^ 1); $('foeLost').innerHTML = lost(S.me);
}

function speak(note) {                                     // 状态栏：一句话说清现在该干什么
  const n = shown(), over = S.ended || state.over && state, who = COLOR[X.side] + '方';
  let say, sub = note || '';
  if (view >= 0) { say = n ? `回看第${n}步` : '回看开局'; sub = n ? texts[n - 1] : ''; }
  else if (over) {
    say = over.winner === null ? '和棋' : S.duo ? COLOR[over.winner] + '方胜' : over.winner === S.me ? '你赢了' : '你输了';
    sub = note || over.reason;
  } else if (job && job.kind === 'move') say = '电脑思考中';
  else { say = state.check ? '将军' : S.duo ? who + '走' : '轮到你走'; if (state.check && !note) sub = S.duo ? who + '要先解将' : '先解将，再作打算'; }
  $('say').textContent = say; $('note').textContent = sub;
  if (S.duo) $('info').textContent = !S.seat || over || view >= 0 || X.side === S.me ? '' : state.check ? '被将军，该你走' : '该你走了';   // 对面的人看不清状态栏，写在他的名牌旁
  $('live').hidden = view < 0;
  $('fork').hidden = view < 0 || view === snaps.length - 1;
  $('again').hidden = view >= 0 || !over;
  const undoable = S.duo ? S.moves.length > 0 : S.moves.length > (S.me === 1 ? 1 : 0) && (S.moves.length > 1 || X.side !== S.me);
  $('undo').disabled = !undoable || view >= 0;
  $('hint').disabled = !myTurn() || !!job;
  $('draw').disabled = $('resign').disabled = !!over || view >= 0 || !S.moves.length;
  $('prev').disabled = n === 0; $('next').disabled = n === snaps.length - 1;
}

function listMoves() {
  $('empty').hidden = S.moves.length > 0;
  let h = '';
  for (let i = 0; i < texts.length; i += 2)
    h += `<li><i>${i / 2 + 1}</i><button data-n="${i + 1}">${texts[i]}</button>${texts[i + 1] ? `<button data-n="${i + 2}">${texts[i + 1]}</button>` : ''}</li>`;
  $('moves').innerHTML = h;
  markMove();
}
function markMove() {
  const n = shown(), box = $('moves');
  for (const b of box.querySelectorAll('button')) {
    const on = +b.dataset.n === n;
    b.classList.toggle('on', on);
    if (!on || box.scrollHeight <= box.clientHeight + 4) continue;
    const r = b.getBoundingClientRect(), q = box.getBoundingClientRect();
    if (r.bottom > q.bottom) box.scrollTop += r.bottom - q.bottom;
    if (r.top < q.top) box.scrollTop -= q.top - r.top;
  }
}
function flash(text, slow) {                               // 印章：将军一闪而过，终局多停一会儿
  const st = $('stamp'); st.firstChild.textContent = text;
  st.classList.remove('flash'); void st.offsetWidth; st.classList.add('flash');
  st.style.animationDuration = slow ? '2.6s' : '';
}
function seal() {
  const r = S.ended || state;
  if (!S.counted) {                                        // 一局只记一次，悔棋后再赢不重复算
    S.counted = true;
    const k = S.duo ? 'duo' : S.level, t = tally[k] = tally[k] || [0, 0, 0];
    t[r.winner === null ? 2 : S.duo ? r.winner : r.winner === S.me ? 0 : 1]++;
    store(TALLY, tally);
    dress();
  }
  flash(r.winner === null ? '和棋' : /绝杀|困毙/.test(r.reason) ? r.reason : COLOR[r.winner] + '胜', true);
}
function refresh(note) { render(); speak(note); }

/* ---------- 对局进程 ---------- */
function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }
const save = () => store(SAVE, S), keep = () => store(SETUP, P);
function startFen() {                                      // 让子：拿掉让子方的马或车。人机由电脑让，双人由红方让
  const giver = S.duo ? 0 : S.me ^ 1, rows = X.START_FEN.split(' ')[0].split('/'), k = giver ? 0 : 9, back = [...rows[k]];
  for (const c of [[], [1], [1, 7], [0]][S.odds]) back[giver ? 8 - c : c] = '1';
  rows[k] = back.join('');
  return rows.join('/') + ' w';
}
function snap() {
  const sq = X.squares().slice(), gone = [];
  if (snaps.length) for (let id = 16; id < 48; id++) if (snaps[0].sq[id] && !sq[id]) gone.push(id);
  snaps.push({ sq, gone, check: X.check, side: X.side });
}
function push(mv) { texts.push(X.moveText(mv)); X.play(mv); snap(); }
function rebuild() {
  X.setFen(startFen()); snaps = []; texts = []; snap();
  S.moves = S.moves.filter((mv, i) => {                    // 存档若有问题，保留合法的前半段
    if (i !== texts.length || !X.legalMoves().includes(mv)) return false;
    push(mv); return true;
  });
  state = X.gameState();
}

const GLIDE = matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : .2;   // 棋子滑到落点要多久（秒），落子声对准它
let hop = false;
function commit(mv, dropped) {                             // dropped：拖过来放下的，已经在落点上
  const take = X.pieceAt(mv >> 8) !== 0, wait = dropped ? 0 : GLIDE;
  sel = arrow = 0; view = -1; push(mv); S.moves.push(mv);
  state = X.gameState();
  if (state.over || state.check) knock('check', wait); else if (take) knock('take', Math.max(0, wait - .06)); else knock('move', wait);
  if (state.over) seal(); else if (state.check) flash('将军');
  hop = wait > 0;
  save(); listMoves(); turn();
  hop = false;
}
function turn(note) {
  if (!state.over && !S.ended && !human(X.side)) ask('move');
  refresh(note);
}
function finish(winner, reason) { drop(); S.ended = { winner, reason }; sel = arrow = 0; knock('check'); seal(); save(); refresh(); }
function undo() {
  drop(); sel = arrow = 0; view = -1;
  if (S.ended) { S.ended = null; save(); return turn('接着下'); }   // 认输或议和后反悔，只撤销结果
  if (S.duo) S.moves.pop(); else do S.moves.pop(); while (S.moves.length && (S.moves.length & 1) !== S.me);
  rebuild(); save(); listMoves(); turn('已退回，重新走吧'); knock('move', GLIDE, .6);
}
function look(n) {                                         // 回看；n 为最后一步时回到对局
  n = Math.max(0, Math.min(snaps.length - 1, n));
  view = n === snaps.length - 1 ? -1 : n; sel = arrow = 0; markMove(); refresh();
}
function fork() {
  drop(); S.moves.length = view; S.ended = null; view = -1; rebuild(); save(); listMoves(); turn();
}

/* ---------- 开始界面与对局画面 ---------- */
function newGame() {
  drop();
  Object.assign(S, { duo: P.duo, me: P.me, level: P.level, odds: P.odds, seat: P.seat, moves: [], ended: null, counted: false });
  salt = Math.random() * 2 ** 31 | 1; lastScore = 0;
  rebuild(); save(); enter();
}
function enter() {
  playing = true; $('app').dataset.screen = 'game'; $('app').scrollTop = 0;
  sel = arrow = 0; view = -1; cursor = X.toSq(S.me ? 0 : 9, 4);
  $('info').textContent = ''; $('stamp').classList.remove('flash'); calm($('draw')); calm($('resign'));
  paintWood(); dress(); drawBoard(); turn(); listMoves();   // 先摆好棋子再算棋谱的滚动位置，否则棋子会从角落飞进来
  svg.focus({ preventScroll: true });
}
function leave() {                                         // 回到开始界面；这一局留着，可以接着下
  drop(); playing = false;
  for (const k of ['duo', 'me', 'level', 'odds', 'seat']) P[k] = S[k];
  keep(); $('app').dataset.screen = 'home'; $('app').scrollTop = 0; dressHome();
  $('start').focus({ preventScroll: true });
}

/* ---------- 电脑 ---------- */
let worker = null, code = '', job = null, count = 0, spare = null, salt = Math.random() * 2 ** 31 | 1;
function hire() {
  try {
    code = code || URL.createObjectURL(new Blob([$('engine').textContent], { type: 'text/javascript' }));
    worker = new Worker(code);
    worker.onmessage = e => reply(e.data);
    worker.onerror = () => { worker = null; if (job) ask(job.kind); };
  } catch { worker = null; }
}
function drop() { if (job) { job = null; if (worker) { worker.terminate(); hire(); } } }
function ask(kind) {
  drop();
  job = { id: ++count, kind, at: performance.now() };
  const msg = { id: job.id, fen: startFen(), moves: S.moves.slice(), level: kind === 'hint' ? -1 : S.level, salt };
  if (worker) worker.postMessage(msg);
  else setTimeout(() => {                                  // 浏览器不给开 Worker 时退回主线程，缩短思考时间
    if (!job || job.id !== msg.id) return;
    spare = spare || createXiangqi({ ttBits: 18 });
    reply(Object.assign(createXiangqi.answer(spare, msg, null, 1200), { id: msg.id }));
  }, 60);
}
function reply(m) {
  if (!job || m.id !== job.id) return;
  if (m.info) { if (job.kind === 'move') $('info').textContent = `正在看第 ${m.info.depth + 1} 层`; return; }
  const kind = job.kind, wait = kind === 'move' ? Math.max(0, 640 - (performance.now() - job.at)) : 0, id = job.id;
  setTimeout(() => {
    if (!job || job.id !== id) return;
    job = null;
    if (!m.move) return refresh();
    if (kind === 'hint') { arrow = m.move; sel = 0; refresh('可以考虑 ' + X.moveText(m.move)); return; }
    lastScore = m.score;
    const nodes = m.nodes >= 1e4 ? (m.nodes / 1e4).toFixed(m.nodes < 1e5 ? 1 : 0) + ' 万' : m.nodes + ' ';
    $('info').textContent = m.book ? '按开局谱走' : `看了 ${m.depth} 层，${nodes}个局面`;
    commit(m.move);
  }, wait);
}

/* ---------- 走子操作 ---------- */
function explain(mv) {
  const id = X.pieceAt(mv & 255);
  if (!X.pseudo(mv)) return HOW[X.typeOf(id)];
  if (state.banned.includes(mv)) return '长将或长捉到第三次重复，按规则必须变着';
  return state.check ? '正被将军，这样走解不了将' : '这样走会让自己的将帅被吃';
}
const own = s => { const id = X.pieceAt(s); return id !== 0 && colorOf(id) === X.side; };   // 轮到走的一方自己的子
function tap(s) {
  if (view >= 0) return look(snaps.length - 1);
  if (!s || !myTurn()) return;
  if (own(s)) { sel = sel === s ? 0 : s; arrow = 0; return refresh(); }
  if (!sel) return;
  const mv = sel | s << 8;
  if (state.legal.includes(mv)) return commit(mv);
  const why = explain(mv); refresh(why);
}
const svg = $('svg');
function locate(e) {
  const b = svg.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * BW, y = (e.clientY - b.top) / b.height * BH;
  let c = Math.round((x - MX) / CELL), r = Math.round((y - MY) / CELL);
  if (c < 0 || c > 8 || r < 0 || r > 9) return { s: 0, x, y };
  if (flip()) { c = 8 - c; r = 9 - r; }
  return { s: X.toSq(r, c), x, y };
}
let grab = null, touch = false;
svg.addEventListener('pointerdown', e => {
  touch = e.pointerType !== 'mouse';
  if (touch || e.button) return;                           // 触屏等抬手成为点击再处理，免得滑动页面时误落子
  const p = locate(e);
  cursor = p.s || cursor;
  if (p.s && myTurn() && own(p.s)) {
    grab = { id: X.pieceAt(p.s), s: p.s, x: e.clientX, y: e.clientY, was: sel === p.s, moved: false };
    sel = p.s; arrow = 0; svg.setPointerCapture(e.pointerId); refresh();
  } else tap(p.s);
});
svg.addEventListener('click', e => { if (touch) { const p = locate(e); cursor = p.s || cursor; tap(p.s); } });
svg.addEventListener('pointermove', e => {
  if (!grab) return;
  if (!grab.moved && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 7) return;
  const p = locate(e), el = $('m' + grab.id);
  if (!grab.moved) { grab.moved = true; $('men').append(el); el.classList.add('drag'); }
  el.style.transform = `translate(${p.x}px,${p.y}px)`;
});
const release = e => {
  if (!grab) return;
  const { id, s, was, moved } = grab, el = $('m' + id); grab = null;
  if (!moved) { if (was) { sel = 0; refresh(); } return; }
  const p = e.type === 'pointerup' ? locate(e) : { s: 0 }, mv = s | p.s << 8;
  if (p.s && state.legal.includes(mv)) { const [x, y] = xy(p.s); el.style.transform = `translate(${x}px,${y}px)`; void el.getBoundingClientRect(); el.classList.remove('drag'); commit(mv, true); }
  else { el.classList.remove('drag'); refresh(p.s && p.s !== s && !own(p.s) ? explain(mv) : ''); }
};
svg.addEventListener('pointerup', release);
svg.addEventListener('pointercancel', release);
svg.addEventListener('keydown', e => {
  const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
  if (d) {
    const k = flip() ? -1 : 1, r = X.rowOf(cursor) + d[0] * k, c = X.colOf(cursor) + d[1] * k;
    if (r >= 0 && r < 10 && c >= 0 && c < 9) cursor = X.toSq(r, c);
    render();
  } else if (e.key === 'Enter' || e.key === ' ') tap(cursor);
  else if (e.key === 'Escape') { sel = arrow = 0; refresh(); }
  else return;
  e.preventDefault();
});

// 只有在用键盘时才显示棋盘光标
addEventListener('keydown', () => document.body.dataset.input = 'keys', true);
addEventListener('pointerdown', () => document.body.dataset.input = 'mouse', true);

/* ---------- 音效：棋子落在木棋盘上 ----------
   move 走子；take 吃子，先碰子、62 毫秒后落盘；check 将军或终局，重重一拍 */
let ac = null, clips = null, lastClip = -1;
function speaker() {
  if (ac) return ac;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  clips = {};
  for (const kind in SOUND) clips[kind] = SOUND[kind].map(text => {
    const raw = new Int16Array(Uint8Array.from(atob(text), ch => ch.charCodeAt(0)).buffer), clip = ac.createBuffer(1, raw.length, 22050), out = clip.getChannelData(0);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] / 32768;
    return clip;
  });
  return ac;
}
function knock(kind, delay = 0, volume = 1) {
  if (!P.sound || navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    const a = speaker(), list = clips[kind];
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === lastClip) i = (i + 1) % list.length;
    if (list.length > 1) lastClip = i;
    const play = () => {
      const src = a.createBufferSource(), v = a.createGain();
      src.buffer = list[i]; src.playbackRate.value = .97 + Math.random() * .06;   // 每一下略有不同，像真的手落子
      v.gain.value = volume * (.9 + Math.random() * .1);
      src.connect(v).connect(a.destination); src.start(a.currentTime + delay);
    };
    if (a.state === 'running') play(); else a.resume().then(play, () => {});
  } catch {}
}

/* ---------- 对局画面的控件 ---------- */
function dress() {                                         // 随对局方式、执子颜色和难度变化的外观
  const L = LEVELS[S.level], foe = S.me ^ 1, t = tally[S.duo ? 'duo' : S.level], gift = S.odds ? ' · 让' + ODDS[S.odds] : '';
  Object.assign($('app').dataset, { me: S.me, duo: S.duo, seat: S.duo && S.seat });
  $('myName').textContent = S.duo ? COLOR[S.me] + '方' + (S.me ? '' : gift) : `你（${COLOR[S.me]}）`;
  $('foeName').textContent = S.duo ? COLOR[foe] + '方' + (foe ? '' : gift) : `电脑（${COLOR[foe]}）${gift}`;
  $('myFace').setAttribute('href', '#p' + 7 * S.me);
  $('foeFace').setAttribute('href', '#p' + (7 * foe + (S.duo ? 0 : L.piece)));
  $('level' + S.level).checked = true;
  $('levels').querySelectorAll('use').forEach((el, i) => el.setAttribute('href', '#p' + (LEVELS[i].piece + 7 * foe)));
  $('about').textContent = L.tip;
  $('tally').innerHTML = !t ? '' : S.duo ? `红胜 ${t[0]} 黑胜 ${t[1]}${t[2] ? ` 和 ${t[2]}` : ''}` : `<span class="wide">对${L.name}：</span>${t[0]} 胜 ${t[1]} 负${t[2] ? ` ${t[2]} 和` : ''}`;
  $('hint').hidden = !!S.duo; $('turnBoard').hidden = !S.duo;
  $('draw').textContent = S.duo ? '和棋' : '求和';
  $('sound').textContent = '音效：' + (P.sound ? '开' : '关'); $('sound').setAttribute('aria-pressed', P.sound);
}
function levelRow(id, name, pick) {
  $(id).insertAdjacentHTML('beforeend', LEVELS.map((L, i) =>
    `<label><input type="radio" name="${name}" id="${name}${i}" value="${i}" aria-label="难度 ${i + 1}：${L.name}"><svg viewBox="-47 -47 94 98" aria-hidden="true"><use/></svg><b>${L.name}</b></label>`).join(''));
  $(id).addEventListener('change', e => pick(+e.target.value));
}
levelRow('levels', 'level', v => {
  S.level = P.level = v; dress(); save(); keep();
  if (job && job.kind === 'move') ask('move');             // 正在想就按新难度重想
});
const calm = b => { clearTimeout(b.timer); if (b.classList.contains('ask')) { b.classList.remove('ask'); b.textContent = b.dataset.text; } };
function twice(b, question, run) {                         // 要连按两下才生效的按钮，问题写在状态栏里
  if (b.classList.contains('ask')) { calm(b); return run(); }
  b.dataset.text = b.textContent; b.textContent = '确定？'; b.classList.add('ask');
  refresh(question);
  b.timer = setTimeout(() => { calm(b); if ($('note').textContent === question) refresh(); }, 3500);
}
$('again').onclick = () => { for (const k of ['duo', 'me', 'level', 'odds', 'seat']) P[k] = S[k]; knock('move'); newGame(); };
$('exit').onclick = leave;
$('undo').onclick = undo;
$('hint').onclick = () => { if (myTurn() && !job) { sel = 0; ask('hint'); refresh('正在帮你想…'); } };
$('turnBoard').onclick = () => { S.me = P.me = S.me ^ 1; sel = 0; save(); keep(); dress(); drawBoard(); refresh(); };
$('draw').onclick = () => {
  if (S.duo) return twice($('draw'), '双方都同意和棋，就再按一次', () => finish(null, '双方同意和棋'));
  if (S.moves.length >= 60 && lastScore <= 40 || lastScore < -250) finish(null, '电脑同意和棋');
  else refresh(S.moves.length < 60 && lastScore >= -250 ? '电脑不同意：棋才刚下开' : '电脑不同意：它觉得自己占优');
};
$('resign').onclick = () => twice($('resign'), S.duo ? `${COLOR[X.side]}方认输？再按一次确认` : '认输？再按一次确认', () => S.duo ? finish(X.side ^ 1, COLOR[X.side] + '方认输') : finish(S.me ^ 1, '你认输了'));
$('live').onclick = () => look(snaps.length - 1);
$('fork').onclick = fork;
$('prev').onclick = () => look(shown() - 1);
$('next').onclick = () => look(shown() + 1);
$('moves').onclick = e => { const b = e.target.closest('button'); if (b) look(+b.dataset.n); };
$('sound').onclick = () => { P.sound = !P.sound; dress(); keep(); knock('move'); };
$('copy').onclick = async () => {
  const r = S.ended || state.over && state, res = r ? r.winner === null ? '和棋' : COLOR[r.winner] + '胜' : '未完', gift = S.odds ? '让' + ODDS[S.odds] : '';
  const text = (S.duo ? `中国象棋 双人对局${gift ? ' 红方' + gift : ''}` : `中国象棋 ${S.me ? '电脑' : '你'}（红）对 ${S.me ? '你' : '电脑'}（黑） 难度：${LEVELS[S.level].name}${gift ? ' 电脑' + gift : ''}`) + '\n' +
    texts.reduce((a, t, i) => a + (i % 2 ? ' ' + t : `${i ? '\n' : ''}${i / 2 + 1}. ${t}`), '') + `\n结果：${res}`;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = '已复制'; } catch { $('copy').textContent = '复制失败'; }
  setTimeout(() => $('copy').textContent = '复制', 1600);
};

/* ---------- 开始界面的控件 ---------- */
function dressHome(landed) {
  const L = LEVELS[P.level], foe = P.me ^ 1, left = S.moves.length > 0, over = S.ended || state.over && state;
  Object.assign($('app').dataset, { me: P.me, duo: P.duo, seat: 0 });
  for (const id of ['mode' + P.duo, 'pick' + P.level, 'seat' + P.seat, 'side' + P.me, 'odds' + P.odds]) $(id).checked = true;
  $('pickLevel').querySelectorAll('use').forEach((el, i) => el.setAttribute('href', '#p' + (LEVELS[i].piece + 7 * foe)));
  $('tip').textContent = P.duo ? SEAT_TIP[P.seat] : L.tip;
  $('oddsLabel').textContent = P.duo ? '红方让子' : '电脑让子';
  $('sideLabel').textContent = P.duo ? '下方' : '你执';
  $('optSound').checked = P.sound; $('optDots').checked = P.dots;
  paintPiece($('foeBig'), 7 * foe + (P.duo ? 0 : L.piece)); paintPiece($('myBig'), 7 * P.me);
  for (const id of landed || []) { const el = $(id); el.classList.remove('land'); void el.offsetWidth; el.classList.add('land'); }
  $('start').textContent = left && !over ? '开始新局' : '开始对局';
  const b = $('resume');
  b.hidden = !left; b.firstChild.textContent = over ? '回看上局' : '继续上局';
  b.lastChild.textContent = `${S.duo ? '双人' : LEVELS[S.level].name} · 第 ${Math.ceil(S.moves.length / 2)} 回合`;
}
function choose(id, items, key, landed) {                  // 一排单选按钮，选中的值写进 P[key]
  $(id).innerHTML = items.map((t, i) => `<label><input type="radio" name="${id}" id="${id}${i}" value="${i}"><span>${t}</span></label>`).join('');
  $(id).addEventListener('change', e => { P[key] = +e.target.value; keep(); dressHome(landed); if (landed) knock('move', GLIDE && .1); });
}
const pair = turned => `<svg viewBox="-48 -48 196 98" aria-hidden="true"><use href="#${turned ? 'q' : 'p'}7"/><use href="#p0" x="100"/></svg>`;
choose('mode', MODES, 'duo', ['foeBig']);
choose('seat', SEATS.map((t, i) => pair(i) + t), 'seat');
choose('side', SIDES, 'me', ['foeBig', 'myBig']);
choose('odds', ODDS, 'odds');
levelRow('pickLevel', 'pick', v => { P.level = v; keep(); dressHome(['foeBig']); knock('move', GLIDE && .1); });
$('optSound').onchange = e => { P.sound = e.target.checked; keep(); dressHome(); knock('move'); };
$('optDots').onchange = e => { P.dots = e.target.checked; keep(); dressHome(); };
$('start').onclick = () => { knock('move'); newGame(); };
$('resume').onclick = () => { knock('move'); enter(); };

/* ---------- 启动：先到开始界面，上次的对局可以继续 ---------- */
function open(hotData) {
  const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const at = (list, v, other) => list[v] ? +v : other, d = hotData || {};
  const game = d.game || (Array.isArray(d.moves) ? d : read(SAVE)), setup = d.setup || read(SETUP) || game || {};
  tally = read(TALLY) || {};
  for (const [to, from] of [[S, game || {}], [P, setup]])
    Object.assign(to, { duo: from.duo ? 1 : 0, me: from.me ? 1 : 0, level: at(LEVELS, from.level, 3), odds: at(ODDS, from.odds, 0), seat: from.seat ? 1 : 0 });
  P.sound = setup.sound !== false; P.dots = setup.dots !== false;
  if (game && Array.isArray(game.moves)) Object.assign(S, { moves: game.moves.map(Number), ended: game.ended || null, counted: !!game.counted });
  hire(); rebuild();
  if (d.playing) enter();                                  // 页面更新后自动重载时，正在下的棋不打断
  else { dressHome(); setTimeout(paintWood, 400); }
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ game: S, setup: P, playing }));
if (hot?.ready) hot.ready(open); else open(hot?.data);
}
