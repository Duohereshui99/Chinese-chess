/* ===== 中国象棋：规则、记谱与 AI 搜索 =====
   页面主线程用它判断规则和生成棋谱，Worker 里用同一份代码思考。
   棋盘是 16×16 的一维数组，有效区域为 3..12 行、3..11 列，四周是哨兵格，
   车炮沿直线扫描时不必判断越界。着法编码为 起点 | 终点<<8。 */
function createXiangqi(options) {
  'use strict';
  options = options || {};
  const RED = 0, BLACK = 1;
  const K = 0, A = 1, B = 2, N = 3, R = 4, C = 5, P = 6;   // 将 士 象 马 车 炮 兵
  const OUT = 64;                                          // 盘外哨兵
  const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w';

  const toSq = (r, c) => ((r + 3) << 4) + c + 3;
  const rowOf = s => (s >> 4) - 3;
  const colOf = s => (s & 15) - 3;
  const onBoard = (r, c) => r >= 0 && r < 10 && c >= 0 && c < 9;
  const inPalace = (r, c) => onBoard(r, c) && c >= 3 && c <= 5 && (r <= 2 || r >= 7);

  /* 棋子编号：红 16..31，黑 32..47；同一方 16 个槽位依次是 将 士士 象象 马马 车车 炮炮 兵×5 */
  const SLOT = [K, A, A, B, B, N, N, R, R, C, C, P, P, P, P, P];
  const SLOT_FROM = [0, 1, 3, 5, 7, 9, 11, 16];
  const TYPE = new Uint8Array(65).fill(7);
  const KIND = new Uint8Array(65);                         // 兵种 + 7×颜色
  for (let i = 0; i < 16; i++) {
    TYPE[16 + i] = TYPE[32 + i] = SLOT[i];
    KIND[16 + i] = SLOT[i];
    KIND[32 + i] = SLOT[i] + 7;
  }

  /* ---------- 预先算好的走法表（0 表示结束） ---------- */
  const kingTo = new Uint8Array(1024), advTo = new Uint8Array(1024);
  const eleTo = new Uint8Array(1024), eleEye = new Uint8Array(1024);
  const kniTo = new Uint8Array(2048), kniLeg = new Uint8Array(2048);
  const kniFrom = new Uint8Array(2048), kniFromLeg = new Uint8Array(2048);
  const pawnTo = new Uint8Array(2048);                     // 颜色<<10 | 格<<2
  const LEG = new Int8Array(512);                          // 终点-起点+256 → 马腿偏移
  const SQ90 = new Uint8Array(256);
  const KNIGHT = [[-33, -16], [-31, -16], [33, 16], [31, 16], [-18, -1], [14, -1], [18, 1], [-14, 1]];
  for (const [d, leg] of KNIGHT) LEG[d + 256] = leg;
  for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) {
    const s = toSq(r, c);
    SQ90[s] = r * 9 + c;
    let n = 0;
    for (const d of [-16, -1, 1, 16]) {
      const t = s + d;
      if (inPalace(r, c) && inPalace(rowOf(t), colOf(t))) kingTo[s * 4 + n++] = t;
    }
    n = 0;
    for (const d of [-17, -15, 15, 17]) {
      const t = s + d;
      if (inPalace(r, c) && inPalace(rowOf(t), colOf(t))) advTo[s * 4 + n++] = t;
    }
    n = 0;
    for (const d of [-34, -30, 30, 34]) {
      const t = s + d;
      if (onBoard(rowOf(t), colOf(t)) && (r < 5) === (rowOf(t) < 5)) {
        eleEye[s * 4 + n] = s + d / 2;
        eleTo[s * 4 + n++] = t;
      }
    }
    let a = 0, b = 0;
    for (const [d, leg] of KNIGHT) {
      if (onBoard(rowOf(s + d), colOf(s + d))) { kniLeg[s * 8 + a] = s + leg; kniTo[s * 8 + a++] = s + d; }
      if (onBoard(rowOf(s - d), colOf(s - d))) { kniFromLeg[s * 8 + b] = s - d + leg; kniFrom[s * 8 + b++] = s - d; }
    }
    for (const side of [RED, BLACK]) {
      const base = side << 10 | s << 2, f = side ? 1 : -1;
      n = 0;
      if (onBoard(r + f, c)) pawnTo[base + n++] = toSq(r + f, c);
      if (side ? r >= 5 : r <= 4) {
        if (c > 0) pawnTo[base + n++] = s - 1;
        if (c < 8) pawnTo[base + n++] = s + 1;
      }
    }
  }

  /* ---------- 局面哈希 ---------- */
  let seed = 20240607;
  const rand32 = () => {                                   // mulberry32
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return (t ^ t >>> 14) | 0;
  };
  const ZL = new Int32Array(14 * 256), ZH = new Int32Array(14 * 256);
  for (let i = 0; i < ZL.length; i++) { ZL[i] = rand32(); ZH[i] = rand32(); }
  const SIDE_L = rand32(), SIDE_H = rand32();

  /* ---------- 局面状态 ---------- */
  const MAX_GAME = 4096, MAX_PLY = 100;
  const board = new Uint8Array(256).fill(OUT);
  const sqOf = new Uint8Array(64);                         // 每枚棋子所在格，0 = 已被吃
  let side = RED, keyL = 0, keyH = 0, mg = 0, eg = 0, phase = 0, hn = 0;
  const hMove = new Int32Array(MAX_GAME), hCap = new Uint8Array(MAX_GAME);
  const hKeyL = new Int32Array(MAX_GAME), hKeyH = new Int32Array(MAX_GAME);
  const hMg = new Int32Array(MAX_GAME), hEg = new Int32Array(MAX_GAME), hPh = new Int32Array(MAX_GAME);
  const hChk = new Uint8Array(MAX_GAME);                   // 该局面下行棋方是否被将军
  const hRev = new Int32Array(MAX_GAME);                   // 距上次吃子的步数
  const hPc = new Uint8Array(MAX_GAME);                    // 走到该局面的那枚棋子

  /* ---------- 估值参数 ---------- */
  const PHASE_W = [0, 0, 0, 3, 6, 3, 1], PHASE_MAX = 58;
  const MG = new Int32Array(14 * 256), EG = new Int32Array(14 * 256);
  const SEE_VAL = new Int32Array([10000, 200, 200, 420, 950, 450, 120, 0]);

  function loadTables(tables) {                            // tables[兵种][0 中局 | 1 残局][90 格]，红方视角
    for (let t = 0; t < 7; t++) for (let i = 0; i < 90; i++) {
      const r = i / 9 | 0, c = i % 9;
      MG[t << 8 | toSq(r, c)] = tables[t][0][i];
      EG[t << 8 | toSq(r, c)] = tables[t][1][i];
      MG[t + 7 << 8 | toSq(9 - r, c)] = -tables[t][0][i];
      EG[t + 7 << 8 | toSq(9 - r, c)] = -tables[t][1][i];
    }
  }

  /* ---------- 布置局面 ---------- */
  const FEN_CHARS = 'KABNRCP';
  function put(id, s) {
    board[s] = id; sqOf[id] = s;
    const k = KIND[id] << 8 | s;
    keyL ^= ZL[k]; keyH ^= ZH[k]; mg += MG[k]; eg += EG[k]; phase += PHASE_W[TYPE[id]];
  }
  function setFen(fen) {
    for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) board[toSq(r, c)] = 0;
    sqOf.fill(0);
    keyL = keyH = mg = eg = phase = hn = 0;
    const [rows, turn] = fen.split(' ');
    const used = new Uint8Array(14);
    rows.split('/').forEach((row, r) => {
      let c = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '9') { c += +ch; continue; }
        const t = FEN_CHARS.indexOf(ch.toUpperCase()), s = ch === ch.toUpperCase() ? RED : BLACK;
        const slot = SLOT_FROM[t] + used[t + s * 7]++;
        if (slot < SLOT_FROM[t + 1]) put(16 + s * 16 + slot, toSq(r, c));
        c++;
      }
    });
    side = turn === 'b' ? BLACK : RED;
    if (side) { keyL ^= SIDE_L; keyH ^= SIDE_H; }
    hRev[0] = 0; hMove[0] = 0; hCap[0] = 0;
    hChk[0] = inCheck(side) ? 1 : 0;
  }
  function getFen() {
    const rows = [];
    for (let r = 0; r < 10; r++) {
      let row = '', gap = 0;
      for (let c = 0; c < 9; c++) {
        const id = board[toSq(r, c)];
        if (!id) { gap++; continue; }
        if (gap) { row += gap; gap = 0; }
        const ch = FEN_CHARS[TYPE[id]];
        row += id < 32 ? ch : ch.toLowerCase();
      }
      rows.push(row + (gap || ''));
    }
    return rows.join('/') + (side ? ' b' : ' w');
  }

  /* ---------- 走子与悔子 ---------- */
  function make(mv) {
    const from = mv & 255, to = mv >> 8, pc = board[from], cap = board[to];
    hKeyL[hn] = keyL; hKeyH[hn] = keyH; hMg[hn] = mg; hEg[hn] = eg; hPh[hn] = phase;
    const k = KIND[pc] << 8, a = k | from, b = k | to;
    keyL ^= ZL[a] ^ ZL[b] ^ SIDE_L; keyH ^= ZH[a] ^ ZH[b] ^ SIDE_H;
    mg += MG[b] - MG[a]; eg += EG[b] - EG[a];
    let rev = hRev[hn] + 1;
    if (cap !== 0) {
      const c = KIND[cap] << 8 | to;
      keyL ^= ZL[c]; keyH ^= ZH[c]; mg -= MG[c]; eg -= EG[c]; phase -= PHASE_W[TYPE[cap]];
      sqOf[cap] = 0; rev = 0;
    }
    board[from] = 0; board[to] = pc; sqOf[pc] = to;
    side ^= 1; hn++;
    hMove[hn] = mv; hCap[hn] = cap; hRev[hn] = rev; hPc[hn] = pc;
    if (accTop >= hn - accBase) accTop = hn - accBase - 1;
  }
  function unmake() {
    const mv = hMove[hn], cap = hCap[hn], from = mv & 255, to = mv >> 8, pc = board[to];
    hn--; side ^= 1;
    board[from] = pc; sqOf[pc] = from; board[to] = cap;
    if (cap !== 0) sqOf[cap] = to;
    keyL = hKeyL[hn]; keyH = hKeyH[hn]; mg = hMg[hn]; eg = hEg[hn]; phase = hPh[hn];
  }
  function makeNull() {
    hKeyL[hn] = keyL; hKeyH[hn] = keyH; hMg[hn] = mg; hEg[hn] = eg; hPh[hn] = phase;
    keyL ^= SIDE_L; keyH ^= SIDE_H; side ^= 1; hn++;
    hMove[hn] = 0; hCap[hn] = 0; hRev[hn] = 0; hChk[hn] = 0; hPc[hn] = 0;
    if (accTop >= hn - accBase) accTop = hn - accBase - 1;
  }
  function unmakeNull() { hn--; side ^= 1; keyL = hKeyL[hn]; keyH = hKeyH[hn]; }

  /* s 方的将是否正被攻击（含将帅对脸） */
  function inCheck(s) {
    const my = 16 + (s << 4), op = 48 - my, k = sqOf[my];
    const file = k & 15, rank = k >> 4;
    let x = board[s ? k + 16 : k - 16], t, p, step, n;
    if (x >= op + 11 && x < op + 16) return true;
    x = board[k - 1]; if (x >= op + 11 && x < op + 16) return true;
    x = board[k + 1]; if (x >= op + 11 && x < op + 16) return true;
    for (p = op + 5; p < op + 7; p++) {
      t = sqOf[p];
      if (t !== 0) { n = LEG[k - t + 256]; if (n !== 0 && board[t + n] === 0) return true; }
    }
    t = sqOf[op];
    if ((t & 15) === file) {
      step = t > k ? 16 : -16;
      for (x = k + step; x !== t && board[x] === 0; x += step);
      if (x === t) return true;
    }
    for (p = op + 7; p < op + 9; p++) {
      t = sqOf[p];
      if (t === 0) continue;
      if ((t & 15) === file) step = t > k ? 16 : -16;
      else if ((t >> 4) === rank) step = t > k ? 1 : -1;
      else continue;
      for (x = k + step; x !== t && board[x] === 0; x += step);
      if (x === t) return true;
    }
    for (p = op + 9; p < op + 11; p++) {
      t = sqOf[p];
      if (t === 0) continue;
      if ((t & 15) === file) step = t > k ? 16 : -16;
      else if ((t >> 4) === rank) step = t > k ? 1 : -1;
      else continue;
      n = 0;
      for (x = k + step; x !== t; x += step) if (board[x] !== 0) n++;
      if (n === 1) return true;
    }
    return false;
  }

  /* ---------- 走法生成（未排除送将） ---------- */
  const STRIDE = 128;
  const mvs = new Int32Array(STRIDE * (MAX_PLY + 4)), scs = new Int32Array(STRIDE * (MAX_PLY + 4));

  function genCaps(n) {
    const my = 16 + (side << 4), op = 48 - my;
    let from = sqOf[my], to, i, e, p;
    for (i = from << 2, e = i + 4; i < e && (to = kingTo[i]) !== 0; i++) if (board[to] & op) mvs[n++] = from | to << 8;
    for (p = my + 1; p < my + 3; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 2, e = i + 4; i < e && (to = advTo[i]) !== 0; i++) if (board[to] & op) mvs[n++] = from | to << 8;
    }
    for (p = my + 3; p < my + 5; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 2, e = i + 4; i < e && (to = eleTo[i]) !== 0; i++) if (board[to] & op && board[eleEye[i]] === 0) mvs[n++] = from | to << 8;
    }
    for (p = my + 5; p < my + 7; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 3, e = i + 8; i < e && (to = kniTo[i]) !== 0; i++) if (board[to] & op && board[kniLeg[i]] === 0) mvs[n++] = from | to << 8;
    }
    for (p = my + 7; p < my + 9; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (to = from - 16; board[to] === 0; to -= 16); if (board[to] & op) mvs[n++] = from | to << 8;
      for (to = from + 16; board[to] === 0; to += 16); if (board[to] & op) mvs[n++] = from | to << 8;
      for (to = from - 1; board[to] === 0; to--); if (board[to] & op) mvs[n++] = from | to << 8;
      for (to = from + 1; board[to] === 0; to++); if (board[to] & op) mvs[n++] = from | to << 8;
    }
    for (p = my + 9; p < my + 11; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (to = from - 16; board[to] === 0; to -= 16);
      if (board[to] !== OUT) { for (to -= 16; board[to] === 0; to -= 16); if (board[to] & op) mvs[n++] = from | to << 8; }
      for (to = from + 16; board[to] === 0; to += 16);
      if (board[to] !== OUT) { for (to += 16; board[to] === 0; to += 16); if (board[to] & op) mvs[n++] = from | to << 8; }
      for (to = from - 1; board[to] === 0; to--);
      if (board[to] !== OUT) { for (to--; board[to] === 0; to--); if (board[to] & op) mvs[n++] = from | to << 8; }
      for (to = from + 1; board[to] === 0; to++);
      if (board[to] !== OUT) { for (to++; board[to] === 0; to++); if (board[to] & op) mvs[n++] = from | to << 8; }
    }
    for (p = my + 11; p < my + 16; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = side << 10 | from << 2, e = i + 3; i < e && (to = pawnTo[i]) !== 0; i++) if (board[to] & op) mvs[n++] = from | to << 8;
    }
    return n;
  }

  function genQuiets(n) {
    const my = 16 + (side << 4);
    let from = sqOf[my], to, i, e, p;
    for (p = my + 7; p < my + 11; p++) {                   // 车和炮的不吃子走法相同
      if ((from = sqOf[p]) === 0) continue;
      for (to = from - 16; board[to] === 0; to -= 16) mvs[n++] = from | to << 8;
      for (to = from + 16; board[to] === 0; to += 16) mvs[n++] = from | to << 8;
      for (to = from - 1; board[to] === 0; to--) mvs[n++] = from | to << 8;
      for (to = from + 1; board[to] === 0; to++) mvs[n++] = from | to << 8;
    }
    for (p = my + 5; p < my + 7; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 3, e = i + 8; i < e && (to = kniTo[i]) !== 0; i++) if (board[to] === 0 && board[kniLeg[i]] === 0) mvs[n++] = from | to << 8;
    }
    for (p = my + 11; p < my + 16; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = side << 10 | from << 2, e = i + 3; i < e && (to = pawnTo[i]) !== 0; i++) if (board[to] === 0) mvs[n++] = from | to << 8;
    }
    for (p = my + 3; p < my + 5; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 2, e = i + 4; i < e && (to = eleTo[i]) !== 0; i++) if (board[to] === 0 && board[eleEye[i]] === 0) mvs[n++] = from | to << 8;
    }
    for (p = my + 1; p < my + 3; p++) {
      if ((from = sqOf[p]) === 0) continue;
      for (i = from << 2, e = i + 4; i < e && (to = advTo[i]) !== 0; i++) if (board[to] === 0) mvs[n++] = from | to << 8;
    }
    from = sqOf[my];
    for (i = from << 2, e = i + 4; i < e && (to = kingTo[i]) !== 0; i++) if (board[to] === 0) mvs[n++] = from | to << 8;
    return n;
  }

  /* 某一步在当前局面是否符合走子规则（置换表和杀手着法用） */
  function pseudo(mv) {
    const from = mv & 255, to = mv >> 8, pc = board[from], my = 16 + (side << 4);
    if ((pc & my) === 0 || (board[to] & my) !== 0) return false;
    let i, e, step, x;
    switch (TYPE[pc]) {
      case K: for (i = from << 2, e = i + 4; i < e; i++) if (kingTo[i] === to) return true; return false;
      case A: for (i = from << 2, e = i + 4; i < e; i++) if (advTo[i] === to) return true; return false;
      case B: for (i = from << 2, e = i + 4; i < e; i++) if (eleTo[i] === to) return board[eleEye[i]] === 0; return false;
      case N: { const leg = LEG[to - from + 256]; return leg !== 0 && board[from + leg] === 0; }
      case P: for (i = side << 10 | from << 2, e = i + 3; i < e; i++) if (pawnTo[i] === to) return true; return false;
    }
    if ((from & 15) === (to & 15)) step = to > from ? 16 : -16;
    else if ((from >> 4) === (to >> 4)) step = to > from ? 1 : -1;
    else return false;
    for (x = from + step; x !== to && board[x] === 0; x += step);
    if (TYPE[pc] === R) return x === to;
    if (x === to) return board[to] === 0;
    if (board[to] === 0) return false;
    for (x += step; x !== to && board[x] === 0; x += step);
    return x === to;
  }

  function legalMoves() {
    const base = STRIDE * (MAX_PLY + 2), out = [];
    const end = genQuiets(genCaps(base));
    const list = mvs.slice(base, end);
    for (const mv of list) {
      make(mv);
      if (!inCheck(side ^ 1)) out.push(mv);
      unmake();
    }
    return out;
  }

  function perft(d, ply = 0) {
    const base = ply * STRIDE, end = genQuiets(genCaps(base));
    let n = 0;
    for (let i = base; i < end; i++) {
      make(mvs[i]);
      if (!inCheck(side ^ 1)) n += d > 1 ? perft(d - 1, ply + 1) : 1;
      unmake();
    }
    return n;
  }

  /* ---------- 静态交换估值：在 to 格连续互吃后的得失 ---------- */
  const seeSq = new Int32Array(40), seePc = new Int32Array(40), gain = new Int32Array(40);

  function leastAttacker(to, s) {                          // s 方攻击 to 格的最廉价棋子所在格
    const my = 16 + (s << 4), end = my + 16;
    let x = s ? to - 16 : to + 16, i, e, f, pc, rook = 0, cannon = 0, king = 0, d, step;
    if (board[x] >= my + 11 && board[x] < end) return x;
    if (s ? to >= 128 : to < 128) {                        // 已过河的兵可以横着吃
      if (board[to - 1] >= my + 11 && board[to - 1] < end) return to - 1;
      if (board[to + 1] >= my + 11 && board[to + 1] < end) return to + 1;
    }
    for (i = to << 2, e = i + 4; i < e && (f = advTo[i]) !== 0; i++) { pc = board[f]; if (pc === my + 1 || pc === my + 2) return f; }
    for (i = to << 2, e = i + 4; i < e && (f = eleTo[i]) !== 0; i++) { pc = board[f]; if ((pc === my + 3 || pc === my + 4) && board[eleEye[i]] === 0) return f; }
    for (i = to << 3, e = i + 8; i < e && (f = kniFrom[i]) !== 0; i++) { pc = board[f]; if ((pc === my + 5 || pc === my + 6) && board[kniFromLeg[i]] === 0) return f; }
    for (d = 0; d < 4; d++) {
      step = d === 0 ? -16 : d === 1 ? 16 : d === 2 ? -1 : 1;
      for (f = to + step; board[f] === 0; f += step);
      pc = board[f];
      if (pc === OUT) continue;
      if (pc === my + 7 || pc === my + 8) rook = f;
      else if (pc === my && f === to + step) king = f;
      if (cannon === 0) {
        for (f += step; board[f] === 0; f += step);
        pc = board[f];
        if (pc === my + 9 || pc === my + 10) cannon = f;
      }
    }
    if (cannon !== 0) return cannon;
    if (rook !== 0) return rook;
    if (king !== 0) for (i = to << 2, e = i + 4; i < e; i++) if (kingTo[i] === king) return king;
    return 0;
  }

  function see(mv) {
    let from = mv & 255, s = side, n = 0;
    const to = mv >> 8, orig = board[to];
    gain[0] = orig ? SEE_VAL[TYPE[orig]] : 0;
    let on = board[from];
    seeSq[0] = from; seePc[0] = on;
    board[from] = 0; board[to] = on;
    for (;;) {
      s ^= 1;
      from = leastAttacker(to, s);
      if (from === 0) break;
      n++;
      gain[n] = SEE_VAL[TYPE[on]] - gain[n - 1];
      on = board[from];
      seeSq[n] = from; seePc[n] = on;
      board[from] = 0; board[to] = on;
      if (gain[n] < 0 && -gain[n - 1] < 0) break;
    }
    for (let i = n; i >= 0; i--) board[seeSq[i]] = seePc[i];
    board[to] = orig;
    while (n > 0) { if (-gain[n] < gain[n - 1]) gain[n - 1] = -gain[n]; n--; }
    return gain[0];
  }

  /* ---------- 静态估值（行棋方视角） ----------
     子力位置分（中局、残局两套按剩余子力插值）加一个小型神经网络的修正。
     网络：692 个“兵种×位置”输入，红黑两个视角各 H 个隐藏单元，输出层按剩余子力分 5 档。
     隐藏层随走子增量更新，只在需要估值时才补算。 */
  let salt = 0;                                            // 每局不同的微小扰动，让相同局面不总走同一着
  let H = 0, FW = null, OW = null, OB = null, ACC = null, accBase = 0, accTop = -1;   // ACC 第 0..accTop 层有效
  const FR = new Int32Array(14 * 256), FB = new Int32Array(14 * 256), BUCKET = new Uint8Array(64);
  const NF = 692, NB = 5, QA = 255, QO = 1000;
  function loadNet(d) {                                    // d: Int16Array，顺序为 H, 输入权重, 隐层偏置, 输出权重, 输出偏置, 位置分
    H = d[0];
    const at = (t, i) => {                                 // 该兵种能到的格子才有编号
      const r = i / 9 | 0, c = i % 9;
      if (t === K) return r >= 7 && c >= 3 && c <= 5;
      if (t === A) return r === 8 ? c === 4 : r >= 7 && (c === 3 || c === 5);
      if (t === B) return r === 7 ? c % 4 === 0 : (r === 9 || r === 5) && (c === 2 || c === 6);
      return t !== P || r <= 4 || r <= 6 && c % 2 === 0;
    };
    let n = 0;
    const pst = 1 + NF * H + H + NB * 2 * H + NB, tables = [];
    for (let t = 0; t < 7; t++) {
      tables.push([new Array(90).fill(0), new Array(90).fill(0)]);
      for (let i = 0; i < 90; i++) {
        if (!at(t, i)) continue;
        const s = toSq(i / 9 | 0, i % 9), f = toSq(9 - (i / 9 | 0), i % 9);
        FR[t << 8 | s] = FB[t + 7 << 8 | f] = n * H;
        FR[t + 7 << 8 | f] = FB[t << 8 | s] = (n + NF / 2) * H;
        tables[t][0][i] = d[pst + n]; tables[t][1][i] = d[pst + NF / 2 + n];
        n++;
      }
    }
    loadTables(tables);
    FW = Int16Array.from(d.subarray(1, 1 + NF * H + H));
    const o = 1 + NF * H + H;
    OW = new Float64Array(NB * 2 * H); OB = new Float64Array(NB);
    for (let i = 0; i < OW.length; i++) OW[i] = d[o + i] * 400 / QO / QA / QA;
    for (let i = 0; i < NB; i++) OB[i] = d[o + OW.length + i] * 400 / QO;
    for (let i = 0; i <= PHASE_MAX; i++) BUCKET[i] = i * NB / (PHASE_MAX + 1) | 0;
    ACC = new Int32Array((MAX_PLY + 8) * 2 * H);
  }
  function resetNet() {                                    // 从当前局面完整算一遍，作为之后增量更新的起点
    accBase = hn; accTop = 0;
    for (let i = 0; i < H; i++) ACC[i] = ACC[H + i] = FW[NF * H + i];
    for (let id = 16; id < 48; id++) {
      if (sqOf[id] === 0) continue;
      const k = KIND[id] << 8 | sqOf[id], a = FR[k], b = FB[k];
      for (let i = 0; i < H; i++) { ACC[i] += FW[a + i]; ACC[H + i] += FW[b + i]; }
    }
  }
  function advanceNet() {                                  // 由第 accTop 层推出下一层
    const h = accBase + accTop + 1, mv = hMove[h], cap = hCap[h];
    const p = accTop * 2 * H, q = p + 2 * H, p2 = p + H, q2 = q + H;
    accTop++;
    if (mv === 0) { ACC.copyWithin(q, p, q); return; }
    const k = KIND[hPc[h]] << 8, to = mv >> 8, a = FR[k | mv & 255], b = FR[k | to], c = FB[k | mv & 255], d = FB[k | to];
    if (cap === 0) {
      for (let i = 0; i < H; i++) ACC[q + i] = ACC[p + i] - FW[a + i] + FW[b + i];
      for (let i = 0; i < H; i++) ACC[q2 + i] = ACC[p2 + i] - FW[c + i] + FW[d + i];
    } else {
      const x = KIND[cap] << 8 | to, e = FR[x], f = FB[x];
      for (let i = 0; i < H; i++) ACC[q + i] = ACC[p + i] - FW[a + i] + FW[b + i] - FW[e + i];
      for (let i = 0; i < H; i++) ACC[q2 + i] = ACC[p2 + i] - FW[c + i] + FW[d + i] - FW[f + i];
    }
  }
  function evaluate() {
    let v = (mg * phase + eg * (PHASE_MAX - phase)) / PHASE_MAX;
    if (side !== RED) v = -v;
    if (H !== 0) {
      const top = hn - accBase, bk = BUCKET[phase];
      while (accTop < top) advanceNet();
      const own = top * 2 * H + (side === RED ? 0 : H), opp = top * 2 * H + (side === RED ? H : 0), o = bk * 2 * H, o2 = o + H;
      let sum = OB[bk];
      for (let i = 0; i < H; i++) {
        let x = ACC[own + i], y = ACC[opp + i];
        if (x > 0) { if (x > QA) x = QA; sum += x * x * OW[o + i]; }
        if (y > 0) { if (y > QA) y = QA; sum += y * y * OW[o2 + i]; }
      }
      v += sum;
    }
    if (salt !== 0) v += (Math.imul(keyL ^ salt, 0x9E3779B1) >>> 29) - 3.5;
    return v | 0;
  }
  if (options.net) loadNet(options.net);
  else if (createXiangqi.NET && !options.rulesOnly) {
    loadNet(new Int16Array(Uint8Array.from(atob(createXiangqi.NET), ch => ch.charCodeAt(0)).buffer));
  }

  /* ---------- 搜索 ---------- */
  const MATE = 30000, MATED = 29000, BAN = 28000, WIN = 27000, NONE = 32001;
  const EXACT = 1, LOWER = 2, UPPER = 3;
  const TT_BITS = options.rulesOnly ? 4 : options.ttBits || 20, TT_MASK = (1 << TT_BITS) - 1;
  const ttKey = new Int32Array(1 << TT_BITS), ttData = new Int32Array(1 << TT_BITS);
  const ttVal = new Int16Array(1 << TT_BITS), ttStat = new Int16Array(1 << TT_BITS);
  const hist = new Int32Array(14 * 256);
  const cont = new Int16Array(options.rulesOnly ? 1 : 1260 * 1260);                // 上一步 × 这一步 的历史得分
  const kill1 = new Int32Array(MAX_PLY + 4), kill2 = new Int32Array(MAX_PLY + 4);
  const evals = new Int32Array(MAX_PLY + 4), quietN = new Int32Array(MAX_PLY + 4);
  const tried = new Int32Array(STRIDE * (MAX_PLY + 4));
  const LMR = new Int32Array(64 * 128);
  for (let d = 1; d < 64; d++) for (let m = 1; m < 128; m++) LMR[d << 7 | m] = Math.floor(0.4 + Math.log(d) * Math.log(m) / 2.1);

  let nodes = 0, stopped = false, deadline = 0, maxNodes = 0, rootDepth = 0, contempt = 0;
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  function poll() {
    if (maxNodes && nodes >= maxNodes || deadline && now() >= deadline) stopped = true;
  }

  /* 与之前局面重复：单方长将算输，其余算和 */
  function repetition(ply) {
    const rev = hRev[hn];
    if (rev < 4) return NONE;
    if (rev >= 120) return ply & 1 ? contempt : -contempt;
    for (let i = hn - 4, end = hn - rev; i >= end; i -= 2) {
      if (hKeyL[i] === keyL && hKeyH[i] === keyH) {
        let mine = 1, theirs = 1;
        for (let j = hn; j > i; j -= 2) { theirs &= hChk[j]; mine &= hChk[j - 1]; }
        if (mine === theirs) return ply & 1 ? contempt : -contempt;
        return theirs ? BAN - ply : ply - BAN;
      }
    }
    return NONE;
  }

  function quiesce(alpha, beta, ply) {
    if ((++nodes & 1023) === 0) poll();
    if (stopped) return 0;
    const rep = repetition(ply);
    if (rep !== NONE) return rep;
    if (ply >= MAX_PLY) return evaluate();

    const idx = keyL & TT_MASK, chk = hChk[hn];
    let ttMove = 0, stat = NONE;
    if (ttKey[idx] === keyH) {
      const d = ttData[idx], flag = d >> 24 & 3;
      let v = ttVal[idx];
      if (v > WIN) v -= ply; else if (v < -WIN) v += ply;
      if (flag === EXACT || flag === LOWER && v >= beta || flag === UPPER && v <= alpha) return v;
      ttMove = d & 0xffff; stat = ttStat[idx];
    }
    const alpha0 = alpha, base = ply << 7;
    let best, end, bestMove = 0, i;
    if (chk !== 0) {
      best = ply - MATE; stat = NONE;
      end = genQuiets(genCaps(base));
      for (i = base; i < end; i++) {
        const mv = mvs[i], cap = board[mv >> 8], pc = board[mv & 255];
        scs[i] = mv === ttMove ? 1 << 30 : cap ? (1 << 20) + SEE_VAL[TYPE[cap]] * 16 - TYPE[pc] : hist[KIND[pc] << 8 | mv >> 8];
      }
    } else {
      if (stat === NONE) stat = evaluate();
      best = stat;
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
      end = genCaps(base);
      for (i = base; i < end; i++) {
        const mv = mvs[i];
        scs[i] = mv === ttMove ? 1 << 30 : SEE_VAL[TYPE[board[mv >> 8]]] * 16 - TYPE[board[mv & 255]];
      }
    }
    for (i = base; i < end; i++) {
      let b = i, sb = scs[i];
      for (let j = i + 1; j < end; j++) if (scs[j] > sb) { sb = scs[j]; b = j; }
      const mv = mvs[b];
      mvs[b] = mvs[i]; scs[b] = scs[i];
      if (chk === 0) {
        const victim = SEE_VAL[TYPE[board[mv >> 8]]];
        if (stat + victim + 180 <= alpha) { if (stat + victim + 180 > best) best = stat + victim + 180; continue; }
        if (SEE_VAL[TYPE[board[mv & 255]]] > victim && see(mv) < 0) continue;
      }
      make(mv);
      if (inCheck(side ^ 1)) { unmake(); continue; }
      hChk[hn] = inCheck(side) ? 1 : 0;
      const v = -quiesce(-beta, -alpha, ply + 1);
      unmake();
      if (stopped) return 0;
      if (v > best) {
        best = v;
        if (v > alpha) { bestMove = mv; alpha = v; if (v >= beta) break; }
      }
    }
    if (best < WIN && best > -WIN || best > MATED || best < -MATED) {
      ttKey[idx] = keyH;
      ttData[idx] = bestMove | (best >= beta ? LOWER : best > alpha0 ? EXACT : UPPER) << 24;
      ttVal[idx] = best > MATED ? best + ply : best < -MATED ? best - ply : best;
      ttStat[idx] = stat;
    }
    return best;
  }

  function bump(table, i, bonus) { table[i] += bonus - (table[i] * (bonus < 0 ? -bonus : bonus) / 16384 | 0); }

  function search(depth, alpha, beta, ply, cut) {
    if (depth <= 0) return quiesce(alpha, beta, ply);
    if ((++nodes & 1023) === 0) poll();
    if (stopped) return 0;
    const rep = repetition(ply);
    if (rep !== NONE) return rep;
    if (ply >= MAX_PLY) return evaluate();
    if (alpha < ply - MATE) alpha = ply - MATE;            // 已有更短的杀棋就不必再找
    if (beta > MATE - ply - 1) beta = MATE - ply - 1;
    if (alpha >= beta) return alpha;

    const pv = beta - alpha > 1, idx = keyL & TT_MASK, chk = hChk[hn];
    let ttMove = 0, stat = NONE;
    if (ttKey[idx] === keyH) {
      const d = ttData[idx], flag = d >> 24 & 3;
      let v = ttVal[idx];
      if (v > WIN) v -= ply; else if (v < -WIN) v += ply;
      if (!pv && (d >> 16 & 255) >= depth && hRev[hn] < 90 &&
          (flag === EXACT || (flag === LOWER ? v >= beta : v <= alpha))) return v;
      ttMove = d & 0xffff; stat = ttStat[idx];
    }
    if (chk !== 0) stat = NONE;
    else if (stat === NONE) stat = evaluate();
    evals[ply] = stat;
    const improving = chk === 0 && ply > 1 && (evals[ply - 2] === NONE || stat > evals[ply - 2]) ? 1 : 0;

    if (!pv && chk === 0) {
      if (depth <= 7 && stat - 70 * (depth - improving) >= beta && stat < WIN) return stat;
      if (depth <= 3 && stat + 220 * depth < alpha) {
        const v = quiesce(alpha, alpha + 1, ply);
        if (v <= alpha) return v;
      }
      const my = 16 + (side << 4);
      if (depth >= 3 && stat >= beta && hMove[hn] !== 0 && beta > -WIN &&
          (sqOf[my + 5] | sqOf[my + 6] | sqOf[my + 7] | sqOf[my + 8] | sqOf[my + 9] | sqOf[my + 10]) !== 0) {
        let r = 3 + (depth >> 2) + Math.min(3, (stat - beta) / 160 | 0);
        makeNull();
        let v = -search(depth - 1 - r, -beta, 1 - beta, ply + 1, !cut);
        unmakeNull();
        if (stopped) return 0;
        if (v >= beta) {
          if (v > WIN) v = beta;
          if (depth < 9 && phase > 16) return v;
          if (search(depth - 1 - r, beta - 1, beta, ply, false) >= beta) return v;   // 残局或深层时复核，防止“无着可走”误判
          if (stopped) return 0;
        }
      }
    }
    if (ttMove === 0 && depth >= 4) depth--;

    const base = ply << 7, me = side, alpha0 = alpha;
    const prev = hMove[hn], prevIdx = prev ? (KIND[board[prev >> 8]] * 90 + SQ90[prev >> 8]) * 1260 : -1;
    const prev2 = ply > 1 ? hMove[hn - 1] : 0, pc2 = prev2 ? board[prev2 >> 8] : 0;
    const prev2Idx = pc2 & 63 ? (KIND[pc2] * 90 + SQ90[prev2 >> 8]) * 1260 : -1;
    let i = base, end = base, badEnd = base, capEnd = base, stage = 0, legal = 0, nq = 0, nt = 0, best = -NONE, bestMove = 0;
    kill1[ply + 1] = kill2[ply + 1] = 0;

    for (;;) {
      let mv = 0, quiet = false, sv = 0;
      if (stage === 0) {
        stage = 1;
        if (ttMove === 0 || !pseudo(ttMove)) { ttMove = 0; continue; }
        mv = ttMove; quiet = board[mv >> 8] === 0;
      } else if (stage === 1) {
        end = capEnd = genCaps(base); i = base; stage = 2;
        for (let j = base; j < end; j++) scs[j] = SEE_VAL[TYPE[board[mvs[j] >> 8]]] * 16 - TYPE[board[mvs[j] & 255]];
        continue;
      } else if (stage === 2) {
        if (i >= end) { stage = 3; continue; }
        let b = i, sb = scs[i];
        for (let j = i + 1; j < end; j++) if (scs[j] > sb) { sb = scs[j]; b = j; }
        mv = mvs[b]; mvs[b] = mvs[i]; scs[b] = scs[i]; i++;
        if (mv === ttMove) continue;
        if (SEE_VAL[TYPE[board[mv & 255]]] > SEE_VAL[TYPE[board[mv >> 8]]]) {
          sv = see(mv);
          if (sv < 0) { mvs[badEnd] = mv; scs[badEnd++] = sv; continue; }
        }
      } else if (stage === 3) {
        stage = 4; mv = kill1[ply]; quiet = true;
        if (mv === 0 || mv === ttMove || board[mv >> 8] !== 0 || !pseudo(mv)) continue;
      } else if (stage === 4) {
        stage = 5; mv = kill2[ply]; quiet = true;
        if (mv === 0 || mv === ttMove || board[mv >> 8] !== 0 || !pseudo(mv)) continue;
      } else if (stage === 5) {
        i = capEnd; end = genQuiets(capEnd); stage = 6;
        for (let j = i; j < end; j++) {
          const m = mvs[j], k = KIND[board[m & 255]], to = m >> 8, x = k * 90 + SQ90[to];
          scs[j] = hist[k << 8 | to] + (prevIdx >= 0 ? cont[prevIdx + x] : 0) + (prev2Idx >= 0 ? cont[prev2Idx + x] : 0);
        }
        continue;
      } else if (stage === 6) {
        if (i >= end || !pv && chk === 0 && depth <= 6 && best > -WIN && nq > (improving ? 4 + 2 * depth * depth : 3 + depth * depth)) { stage = 7; i = base; continue; }
        let b = i, sb = scs[i];
        for (let j = i + 1; j < end; j++) if (scs[j] > sb) { sb = scs[j]; b = j; }
        mv = mvs[b]; mvs[b] = mvs[i]; scs[b] = scs[i]; i++;
        if (mv === ttMove || mv === kill1[ply] || mv === kill2[ply]) continue;
        quiet = true; sv = sb;
        if (!pv && chk === 0 && depth <= 4 && best > -WIN && see(mv) < -40 * depth) continue;
      } else {
        if (i >= badEnd) break;
        mv = mvs[i]; sv = scs[i++];
        if (!pv && chk === 0 && depth <= 6 && best > -WIN && sv < -70 * depth) continue;
      }

      const k = KIND[board[mv & 255]], to = mv >> 8;
      make(mv);
      if (inCheck(me)) { unmake(); continue; }
      const gives = inCheck(side) ? 1 : 0;
      hChk[hn] = gives;
      if (quiet && gives === 0 && !pv && chk === 0 && depth <= 6 && best > -WIN && stat + 90 + 80 * depth <= alpha) { unmake(); nq++; continue; }
      legal++;
      const nd = depth - 1 + (gives !== 0 && ply < rootDepth * 2 ? 1 : 0);
      let v;
      if (legal === 1) v = -search(nd, -beta, -alpha, ply + 1, pv ? false : !cut);
      else {
        let r = 0;
        if (depth >= 3 && legal > (pv ? 3 : 2) && (quiet || stage === 7)) {
          r = LMR[(depth < 63 ? depth : 63) << 7 | legal];
          if (pv) r--;
          if (cut) r++;
          if (!improving) r++;
          if (gives !== 0 || chk !== 0) r--;
          if (stage === 6) r -= sv / 9000 | 0;
          if (stage < 6 || stage === 7) r--;
          if (r < 0) r = 0; else if (r > nd - 1) r = nd - 1;
        }
        v = -search(nd - r, -alpha - 1, -alpha, ply + 1, true);
        if (v > alpha && r > 0) v = -search(nd, -alpha - 1, -alpha, ply + 1, !cut);
        if (v > alpha && v < beta) v = -search(nd, -beta, -alpha, ply + 1, false);
      }
      unmake();
      if (stopped) return 0;
      if (v > best) {
        best = v;
        if (v > alpha) {
          bestMove = mv;
          if (v >= beta) {
            if (quiet) {
              const bonus = Math.min(1800, 24 * depth * depth + 60 * depth), x = k * 90 + SQ90[to];
              if (kill1[ply] !== mv) { kill2[ply] = kill1[ply]; kill1[ply] = mv; }
              bump(hist, k << 8 | to, bonus);
              if (prevIdx >= 0) bump(cont, prevIdx + x, bonus);
              if (prev2Idx >= 0) bump(cont, prev2Idx + x, bonus);
              for (let j = base, e = base + nt; j < e; j++) {
                const m = tried[j], kk = KIND[board[m & 255]], t = m >> 8, y = kk * 90 + SQ90[t];
                bump(hist, kk << 8 | t, -bonus);
                if (prevIdx >= 0) bump(cont, prevIdx + y, -bonus);
                if (prev2Idx >= 0) bump(cont, prev2Idx + y, -bonus);
              }
            }
            break;
          }
          alpha = v;
        }
      }
      if (quiet) { nq++; tried[base + nt++] = mv; }
    }
    if (legal === 0) return best > -NONE ? best : ply - MATE;   // 被将死或困毙都算输
    if (best < WIN && best > -WIN || best > MATED || best < -MATED) {
      ttKey[idx] = keyH;
      ttData[idx] = (bestMove || ttMove) | depth << 16 | (best >= beta ? LOWER : best > alpha0 ? EXACT : UPPER) << 24;
      ttVal[idx] = best > MATED ? best + ply : best < -MATED ? best - ply : best;
      ttStat[idx] = stat;
    }
    return best;
  }

  function rootSearch(list, depth, alpha, beta) {
    let best = -NONE;
    kill1[1] = kill2[1] = 0;
    for (let i = 0; i < list.length; i++) {
      const mv = list[i], quiet = board[mv >> 8] === 0;
      make(mv);
      const gives = hChk[hn] = inCheck(side) ? 1 : 0, nd = depth - 1 + gives;
      let v;
      if (i === 0) v = -search(nd, -beta, -alpha, 1, false);
      else {
        let r = depth >= 3 && i > 3 && quiet && !gives ? LMR[Math.min(depth, 63) << 7 | i] - 1 : 0;
        r = Math.max(0, Math.min(r, nd - 1));
        v = -search(nd - r, -alpha - 1, -alpha, 1, true);
        if (v > alpha && r > 0) v = -search(nd, -alpha - 1, -alpha, 1, true);
        if (v > alpha && v < beta) v = -search(nd, -beta, -alpha, 1, false);
      }
      unmake();
      if (stopped) break;
      if (v > best) {
        best = v;
        if (v > alpha) {
          alpha = v;
          list.splice(i, 1); list.unshift(mv);             // 目前最好的着法提到最前
          if (v >= beta) break;
        }
      }
    }
    return best;
  }

  /* 思考。opt: { depth, nodes, time, contempt }，onInfo 每完成一层回调一次 */
  function think(opt, onInfo) {
    const t0 = now(), list = allowedMoves();
    if (!list.length) return null;
    if (H) resetNet();
    nodes = 0; stopped = false; contempt = opt.contempt === undefined ? 15 : opt.contempt;
    maxNodes = opt.nodes || 0; deadline = opt.time ? t0 + opt.time : 0;
    for (let i = 0; i < hist.length; i++) hist[i] >>= 2;
    kill1.fill(0); kill2.fill(0);
    evals[0] = hChk[hn] ? NONE : evaluate();
    const maxDepth = Math.min(opt.depth || 64, 64);
    let score = 0, done = 0, move = list[0];
    for (let d = 1; d <= maxDepth; d++) {
      rootDepth = d;
      let w = 18, lo = d > 4 ? score - w : -MATE, hi = d > 4 ? score + w : MATE, v;
      for (;;) {
        v = rootSearch(list, d, lo, hi);
        if (stopped) break;
        if (v <= lo && lo > -MATE) lo = Math.max(-MATE, v - w);
        else if (v >= hi && hi < MATE) hi = Math.min(MATE, v + w);
        else break;
        w *= 3; if (w > 600) { lo = -MATE; hi = MATE; }
      }
      move = list[0];
      if (stopped) break;
      score = v; done = d;
      if (onInfo) onInfo({ depth: d, score, nodes, time: now() - t0, move });
      if (list.length === 1 && !opt.full || Math.abs(v) > MATED && MATE - Math.abs(v) <= d) break;
      if (opt.time && now() - t0 > opt.time * 0.55) break;
    }
    return { move, score, depth: done, nodes, time: now() - t0 };
  }

  /* 低难度用：给每个着法打分，再按“温度” temp 挑一个不一定最好的着法。
     slip 是这一回合走神的概率：走神时只看自己走完的样子，不看对方怎么应，于是会漏看威胁、误吃有根的子。 */
  function thinkLoose(opt, random) {
    const t0 = now(), list = allowedMoves(), rnd = random || Math.random;
    if (!list.length) return null;
    if (H) resetNet();
    nodes = 0; stopped = false; contempt = 15; maxNodes = 0; deadline = t0 + (opt.time || 3000);
    evals[0] = hChk[hn] ? NONE : evaluate();
    rootDepth = opt.depth;
    const slip = rnd() < opt.slip, scored = [];
    let top = -MATE;
    for (const mv of list) {
      make(mv);
      hChk[hn] = inCheck(side) ? 1 : 0;
      kill1[1] = kill2[1] = 0;
      const v = slip ? -evaluate() : -search(opt.depth - 1, -MATE, MATE, 1, false);
      unmake();
      if (stopped) break;
      if (v > top) top = v;
      scored.push([mv, v]);
    }
    if (!scored.length) scored.push([list[0], 0]);
    top = Math.max(-2000, Math.min(2000, top));
    let sum = 0;
    for (const x of scored) sum += x[2] = Math.exp((Math.max(-2000, Math.min(2000, x[1])) - top) / opt.temp);
    let pick = rnd() * sum, chosen = scored[scored.length - 1];
    for (const x of scored) if ((pick -= x[2]) <= 0) { chosen = x; break; }
    return { move: chosen[0], score: chosen[1], depth: opt.depth, nodes, time: now() - t0 };
  }

  /* ---------- 对局规则：长将、长捉、和棋 ---------- */
  function play(mv) { make(mv); hChk[hn] = inCheck(side) ? 1 : 0; }

  /* s 方此刻“捉”着对方哪些子，返回 攻击子<<8|被捉子 的集合。
     将、兵可以长捉；未过河的兵被捉不算；同兵种互相能吃算兑子，不算捉；
     有根的子一般不算被捉，但马炮捉车、士象捉车马炮仍算。 */
  function threats(s) {
    const out = new Set(), flip = side !== s, base = STRIDE * (MAX_PLY + 1);
    if (flip) makeNull();
    const list = mvs.slice(base, genCaps(base));
    for (const mv of list) {
      const from = mv & 255, to = mv >> 8, a = board[from], v = board[to], ta = TYPE[a], tv = TYPE[v];
      if (ta === K || ta === P || tv === K || tv === P && (v < 32 ? to >= 128 : to < 128)) continue;
      make(mv);
      let real = !inCheck(s), guarded = false;
      if (real) {
        const back = mvs.slice(base, genCaps(base)).filter(m => m >> 8 === to);
        for (const m of back) { make(m); if (!inCheck(s ^ 1)) guarded = true; unmake(); }
      }
      unmake();
      if (!real) continue;
      if (guarded && !(tv === R && (ta === N || ta === C)) && !((ta === A || ta === B) && (tv === R || tv === N || tv === C))) continue;
      if (ta === tv) {
        const back = to | from << 8;
        makeNull();
        let trade = pseudo(back);
        if (trade) { make(back); if (inCheck(s ^ 1)) trade = false; unmake(); }
        unmakeNull();
        if (trade) continue;
      }
      out.add(a << 8 | v);
    }
    if (flip) unmakeNull();
    return out;
  }

  /* 当前局面第三次出现时的裁决：null 未满三次，'draw' 和棋，RED/BLACK 为违例方 */
  function repetitionVerdict() {
    let count = 1, first = 0;
    for (let i = hn - 4; i >= hn - hRev[hn] && count < 3; i -= 2) {
      if (hKeyL[i] === keyL && hKeyH[i] === keyH) { count++; first = i; }
    }
    if (count < 3) return null;
    let mover = true, other = true;
    for (let j = hn; j > first; j -= 2) { mover = mover && hChk[j] === 1; other = other && hChk[j - 1] === 1; }
    if (mover !== other) return mover ? side ^ 1 : side;
    if (mover) return 'draw';
    const line = Array.from(hMove.subarray(first + 1, hn + 1)), chased = [null, null];
    for (let j = 0; j < line.length; j++) unmake();
    for (const mv of line) {
      const s = side, before = threats(s);
      play(mv);
      const fresh = new Set();
      for (const x of threats(s)) if (!before.has(x)) fresh.add(x & 255);
      chased[s] = chased[s] ? new Set([...chased[s]].filter(x => fresh.has(x))) : fresh;
    }
    const red = chased[RED].size > 0, black = chased[BLACK].size > 0;
    return red === black ? 'draw' : red ? RED : BLACK;
  }
  function isBanned(mv) {                                  // 走完会造成己方长将/长捉的第三次重复
    if (hRev[hn] < 7 || board[mv >> 8] !== 0) return false;
    const s = side;
    play(mv);
    const v = repetitionVerdict();
    unmake();
    return v === s;
  }
  function allowedMoves() { return legalMoves().filter(mv => !isBanned(mv)); }

  function gameState() {
    const legal = legalMoves(), check = hChk[hn] === 1;
    const end = (winner, reason) => ({ over: true, winner, reason, check, legal: [], banned: [] });
    if (!legal.length) return end(side ^ 1, check ? '绝杀' : '困毙');
    let force = 0;
    for (const s of [16, 32]) for (let i = 5; i < 16; i++) force |= sqOf[s + i];
    if (!force) return end(null, '双方都没有进攻子力');
    if (hRev[hn] >= 120) return end(null, '连续 60 回合没有吃子');
    if (repetitionVerdict() === 'draw') return end(null, '同一局面出现三次');
    const banned = legal.filter(isBanned), ok = legal.filter(mv => !banned.includes(mv));
    if (!ok.length) return end(side ^ 1, '长打不变');
    return { over: false, winner: null, reason: '', check, legal: ok, banned };
  }

  /* ---------- 中文记谱 ---------- */
  const NAMES = ['帅仕相马车炮兵', '将士象马车炮卒'], CN = '一二三四五六七八九';
  function moveText(mv) {
    const from = mv & 255, to = mv >> 8, id = board[from], s = id < 32 ? RED : BLACK, t = TYPE[id];
    const num = n => s === RED ? CN[n - 1] : String(n);
    const file = q => s === RED ? 9 - colOf(q) : colOf(q) + 1;
    const ahead = q => s === RED ? -rowOf(q) : rowOf(q);   // 越大越靠前
    const step = ahead(to) - ahead(from);
    const tail = step === 0 ? '平' + num(file(to))
      : (step > 0 ? '进' : '退') + num(t === N || t === A || t === B ? file(to) : Math.abs(step));
    let head = NAMES[s][t] + num(file(from));
    if (t === R || t === N || t === C || t === P) {
      const mates = [];
      for (let i = SLOT_FROM[t]; i < SLOT_FROM[t + 1]; i++) if (sqOf[16 + s * 16 + i]) mates.push(sqOf[16 + s * 16 + i]);
      const same = mates.filter(q => colOf(q) === colOf(from)).sort((a, b) => ahead(b) - ahead(a));
      if (same.length > 1) {
        const crowded = mates.filter(q => mates.filter(x => colOf(x) === colOf(q)).length > 1);
        const files = new Set(crowded.map(colOf));
        if (files.size > 1) {                              // 两条纵线上都有重兵：从右到左、从前到后编号
          crowded.sort((a, b) => file(a) - file(b) || ahead(b) - ahead(a));
          head = CN[crowded.indexOf(from)] + NAMES[s][t];
        } else {
          const i = same.indexOf(from);
          head = (same.length === 2 ? '前后' : same.length === 3 ? '前中后' : CN)[i] + NAMES[s][t];
        }
      }
    }
    return head + tail;
  }

  /* ---------- 查开局谱 ---------- */
  let book = null;
  const mirror = mv => { const f = s => toSq(rowOf(s), 8 - colOf(s)); return f(mv & 255) | f(mv >> 8) << 8; };
  function loadBook() {
    const keep = Array.from(hMove.subarray(1, hn + 1)), fen = (() => { for (let i = hn; i > 0; i--) unmake(); return getFen(); })();
    book = new Map();
    for (const line of createXiangqi.BOOK) for (const side of [0, 1]) {
      const played = [];
      setFen(START_FEN);
      for (const text of line) {
        const mv = legalMoves().find(m => moveText(m) === text);
        if (!mv) throw new Error('开局谱有误：' + line.join(' ') + ' @ ' + text);
        played.push(mv); play(mv);
      }
      setFen(START_FEN);
      for (const m of played) {
        const mv = side ? mirror(m) : m, key = keyL + ':' + keyH;
        if (!book.has(key)) book.set(key, []);
        book.get(key).push(mv); play(mv);
      }
    }
    setFen(fen);
    for (const mv of keep) play(mv);
  }
  function bookMove(random) {
    if (!book) loadBook();
    const list = book.get(keyL + ':' + keyH);
    return list ? list[Math.floor((random || Math.random)() * list.length)] : 0;
  }

  return {
    START_FEN, MATE, setFen, play, legalMoves, gameState, moveText, pseudo, toSq, rowOf, colOf, perft,
    think, thinkLoose, bookMove, setSalt(v) { salt = v | 0; },
    get side() { return side; },
    get check() { return hChk[hn] === 1; },
    pieceAt: s => board[s], typeOf: id => TYPE[id], squares: () => sqOf,
    clear() { ttKey.fill(0); ttData.fill(0); hist.fill(0); cont.fill(0); }
  };
}

/* ===== 开局谱 =====
   每行是一条常见布局，照中文记谱写。程序启动思考时逐步核对成合法着法，
   局面左右镜像也认得；同一局面有几条线经过，被选中的机会就有几份。 */
createXiangqi.BOOK = `
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵七进一 卒7进1 车二进六 炮8平9 车二平三 炮9退1 马八进七 士4进5 炮八平九 炮9平7 车三平四 马7进8 车九平八 车1平2
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵七进一 卒7进1 车二进六 炮8平9 车二平三 炮9退1 兵五进一 士4进5 兵五进一 炮9平7 车三平四
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵七进一 卒7进1 车二进六 马7进6 马八进七 象3进5 兵五进一 卒7进1 车二平四
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵七进一 卒7进1 马八进七 炮2进4 兵五进一 炮8进4
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵三进一 卒3进1 马八进九 卒1进1 炮八平七 马3进2 车九进一 卒1进1 兵九进一 车1进5 车二进四 象7进5 车九平四
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 兵三进一 卒3进1 马八进九 卒1进1 炮八平七 马3进2 车九进一 象3进5 车二进六
炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3 马八进九 卒7进1 炮八平七 车1平2 车九平八
炮二平五 马8进7 马二进三 马2进3 车一平二 车9平8 兵七进一 卒7进1 车二进六 炮8平9 车二平三 炮9退1
炮二平五 马2进3 马二进三 马8进7 车一平二 车9平8 兵七进一 卒7进1 马八进七 炮2进4 兵五进一 炮8进4
炮二平五 马2进3 马二进三 炮8平6 车一平二 马8进7 兵三进一 卒3进1 马八进九 象7进5 炮八平七 车1平2 车九平八 炮2进4
炮二平五 马2进3 马二进三 炮8平6 车一平二 马8进7 炮八平六 车1平2 马八进七 炮2平1 兵七进一 卒7进1 车二进六 士6进5 车二平三 车9进2
炮二平五 炮8平5 马二进三 马8进7 车一平二 车9进1 马八进七 车9平4 兵三进一 马2进3 兵七进一 车1进1
炮二平五 炮8平5 马二进三 马8进7 车一平二 卒7进1 马八进七 马2进3 兵七进一 炮2进4 马七进八 炮2平7 车九平八 车9进1
炮二平五 炮8平5 马二进三 马8进7 车一进一 车9平8 车一平六 车8进4 马八进七 马2进3
炮二平五 炮2平5 马二进三 马2进3 车一平二
兵七进一 炮2平3 炮二平五 象3进5 马二进三 卒3进1 车一平二 卒3进1 马八进九
兵七进一 炮2平3 炮二平五 象7进5 马二进三
兵七进一 卒7进1 炮二平三 炮8平5 炮八平五 马8进7 马八进七
兵七进一 卒7进1 马八进七 马8进7 相三进五 象3进5 马二进四 马2进3
兵七进一 马8进7 马八进七 卒7进1 炮二平五 马2进3 马二进三 车9平8 车一平二
兵七进一 炮8平5 马八进七 马8进7 马二进三 车9平8
相三进五 炮8平5 马八进七 马8进7 兵七进一 车9平8
相三进五 炮2平4 兵七进一 马2进1 马八进七 车1平2 车九平八 车2进4 炮八平九 车2平4
相三进五 炮8平4 兵三进一 马8进7 马二进三 车9平8 车一平二
相三进五 卒7进1 兵七进一 马8进7 马八进七 马2进3 马二进四 象3进5
相三进五 马8进7 兵三进一 卒3进1 马二进三 马2进3 马八进九
马八进七 卒3进1 兵三进一 马2进3 马二进三 象7进5 相七进五
马八进七 卒7进1 兵七进一 马8进7 相三进五 象3进5
炮二平六 马8进7 马二进三 车9平8 车一平二 卒7进1 兵七进一 马2进3 马八进七 象3进5
炮二平六 炮8平5 马二进三 马8进7 车一平二 车9平8
炮二平四 马8进7 马二进三 车9平8 车一平二 卒7进1 兵七进一 马2进3
兵三进一 炮8平7 炮八平五 象7进5 马八进七
兵三进一 卒3进1 炮八平七 炮2平5 炮二平五 马2进3 马二进三
炮八平四 马2进3 马八进七 车1平2 车九平八 卒3进1
马二进三 卒7进1 兵七进一 马8进7 马八进七 马2进3
`.trim().split('\n').map(line => line.split(' '));

/* ===== 难度 =====
   loose：浅算，按 temp 随机挑稍差的着法，每回合有 slip 的概率走神看漏；
   think：正常搜索，按层数、局面数或时间（毫秒）封顶。book 是照开局谱走的步数上限。
   piece 是界面上代表这一档的棋子（兵种编号）。 */
createXiangqi.LEVELS = [
  { name: '入门', piece: 6, book: 2, loose: { depth: 1, temp: 130, slip: .6 }, tip: '只看眼前一步，约 7 步就白丢一个大子。' },
  { name: '初级', piece: 1, book: 4, loose: { depth: 1, temp: 50, slip: .2 }, tip: '会吃送到嘴边的子，约 10 步丢一个大子。' },
  { name: '进阶', piece: 2, book: 8, loose: { depth: 2, temp: 28, slip: .08 }, tip: '看两步，约 20 步失手一次，简单的陷阱骗得到它。' },
  { name: '中级', piece: 3, book: 20, loose: { depth: 3, temp: 12, slip: .03 }, tip: '看三步，约 50 步才失手一次，要靠连续的战术取胜。' },
  { name: '高级', piece: 5, book: 20, think: { nodes: 2500 }, tip: '通常看六步左右，不会随机失手，只输在深处的计算。' },
  { name: '专家', piece: 4, book: 20, think: { nodes: 30000 }, tip: '通常看十步左右，短战术基本骗不到它。' },
  { name: '最强', piece: 0, book: 20, think: { time: 6000 }, tip: '用满棋力，每着最多想 6 秒。' }
];

/* 回答一次“该怎么走”。job: { fen, moves, level }，level 为 -1 表示给玩家提示 */
createXiangqi.answer = function (X, job, onInfo, cap) {
  const L = job.level < 0 ? { book: 20, think: { time: 1500 } } : createXiangqi.LEVELS[job.level];
  X.setFen(job.fen);
  for (const mv of job.moves) X.play(mv);
  if (job.level < 0) X.setSalt(0); else if (job.salt) X.setSalt(job.salt);
  if (job.moves.length < L.book && job.fen === X.START_FEN) {
    const mv = X.bookMove();
    if (mv) return { move: mv, book: true, score: 0, depth: 0, nodes: 0 };
  }
  if (L.loose) return X.thinkLoose(L.loose);
  const opt = Object.assign({}, L.think);
  if (cap) opt.time = Math.min(opt.time || cap, cap);
  else if (!opt.time) opt.time = 8000;                     // 慢设备上的保险
  return X.think(opt, onInfo);
};

/* ===== 估值网络 =====
   权重由本引擎自我对弈的局面训练得到，Int16 小端再转 base64，格式见 loadNet。 */
createXiangqi.NET = '/*NET*/';

if (typeof module !== 'undefined') {                       // 在 Node 里直接测试时从文件读权重
  module.exports = createXiangqi;
  createXiangqi.NET = require('fs').readFileSync(__dirname + '/net.txt', 'utf8').trim();
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const X = createXiangqi();
  self.onmessage = ({ data }) => postMessage(Object.assign({}, createXiangqi.answer(X, data, info => postMessage({ id: data.id, info })), { id: data.id }));
}
