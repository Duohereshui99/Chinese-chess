// 规则与引擎自检：node test.cjs
const make = require('./src/engine.js');
const X = make({ ttBits: 18 });
let bad = 0;
const ok = (name, got, want) => { const y = JSON.stringify(got) === JSON.stringify(want); if (!y) bad++; console.log(y ? '通过' : '失败', name, y ? '' : `得到 ${JSON.stringify(got)}，应为 ${JSON.stringify(want)}`); };
const sq = (r, c) => X.toSq(r, c), mv = (a, b, c, d) => sq(a, b) | sq(c, d) << 8;
const run = (fen, list) => { X.setFen(fen); for (const m of list) { if (!X.legalMoves().includes(m)) throw new Error('测试着法不合法 ' + X.moveText(m)); X.play(m); } };

// 走法数量与公开的 perft 数据一致
for (const [fen, want] of [
  [X.START_FEN, [44, 1920, 79666, 3290240]],
  ['r1ba1a3/4kn3/2n1b4/pNp1p1p1p/4c4/6P2/P1P2R2P/1CcC5/9/2BAKAB2 w', [38, 1128, 43929, 1339047]],
  ['CRN1k1b2/3ca4/4ba3/9/2nr5/9/9/4B4/4A4/4KA3 w', [28, 516, 14808, 395483]],
  ['C1nNk4/9/9/9/9/9/n1pp5/B3C4/9/3A1K3 w', [28, 222, 6241, 64971]]
]) { X.setFen(fen); ok('perft ' + fen.slice(0, 24), want.map((_, i) => X.perft(i + 1)), want); }

// 困毙算输
X.setFen('3k5/9/3P5/9/9/9/9/9/9/4K4 b');
let st = X.gameState(); ok('困毙', [st.over, st.winner, st.reason], [true, 0, '困毙']);

// 单方长将：第三次重复前禁止再走
const loop = [mv(5, 0, 5, 4), mv(0, 4, 0, 3), mv(5, 4, 5, 3), mv(0, 3, 0, 4), mv(5, 3, 5, 4), mv(0, 4, 0, 3), mv(5, 4, 5, 3), mv(0, 3, 0, 4)];
run('r3k4/9/9/9/9/R8/9/9/9/5K3 w', loop);
st = X.gameState(); ok('长将必须变着', [st.over, st.banned.map(X.moveText)], [false, ['车六平五']]);
ok('电脑不会走被禁的长将', X.think({ depth: 6 }).move !== st.banned[0], true);

// 单方长捉无根子
run('3k5/9/1c7/9/9/8R/9/9/9/5K3 w', [mv(5, 8, 5, 1), mv(2, 1, 2, 7), mv(5, 1, 5, 7), mv(2, 7, 2, 1), mv(5, 7, 5, 1), mv(2, 1, 2, 7), mv(5, 1, 5, 7), mv(2, 7, 2, 1)]);
st = X.gameState(); ok('长捉必须变着', [st.over, st.banned.map(X.moveText)], [false, ['车二平八']]);

// 双方都不违例的三次重复是和棋
const idle = [mv(9, 0, 8, 0), mv(0, 0, 1, 0), mv(8, 0, 9, 0), mv(1, 0, 0, 0)];
run(X.START_FEN, [...idle, ...idle]);
st = X.gameState(); ok('不变作和', [st.over, st.winner, st.reason], [true, null, '同一局面出现三次']);

// 双方无进攻子力
X.setFen('2bak4/4a4/4b4/9/9/9/9/4B4/4A4/2BAK4 w');
ok('无子可攻', X.gameState().reason, '双方都没有进攻子力');

// 记谱
const text = (fen, m) => { X.setFen(fen); return X.moveText(m); };
ok('前炮', text('3k5/9/1C7/9/9/9/9/1C7/9/5K3 w', mv(2, 1, 2, 4)), '前炮平五');
ok('后炮', text('3k5/9/1C7/9/9/9/9/1C7/9/5K3 w', mv(7, 1, 6, 1)), '后炮进一');
ok('黑方后车', text('3k5/r8/r8/9/9/9/9/9/9/5K3 b', mv(1, 0, 1, 4)), '后车平5');
ok('中兵', text('3k5/9/4P4/4P4/4P4/9/9/9/9/5K3 w', mv(3, 4, 3, 3)), '中兵平六');
ok('两线重兵', text('3k5/9/4P1P2/4P1P2/9/9/9/9/9/5K3 w', mv(3, 4, 3, 3)), '四兵平六');
ok('仕相用落点', text(X.START_FEN, mv(9, 5, 8, 4)), '仕四进五');

// 杀棋：双车错、马后炮
for (const [name, fen, n] of [['双车错', '3k5/9/9/R8/1R7/9/9/9/9/4K4 w', 3], ['马后炮', '4k4/9/4N4/9/9/9/9/7C1/9/3K5 w', 3]]) {
  X.setFen(fen); X.clear();
  const r = X.think({ depth: 12 });
  ok(name + `（${X.moveText(r.move)}，${X.MATE - r.score} 步内杀）`, X.MATE - r.score <= n, true);
}
// 开局谱全部合法（非法会抛错）
X.setFen(X.START_FEN); ok('开局谱', X.bookMove() > 0, true);
console.log(bad ? `${bad} 项失败` : '全部通过');
process.exit(bad ? 1 : 0);
