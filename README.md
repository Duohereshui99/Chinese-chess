# 中国象棋

在浏览器里下中国象棋：和电脑下，有七档难度；也可以两个人用一台设备对下。

整个程序就是一个 `index.html`。下载后双击打开就能玩，不用安装，也不联网。

![开始界面](docs/start.webp)

![对局画面](docs/game.webp)

## 功能

- **人机对战**：七档难度，对局中也能换；可以执红或执黑，还可以让电脑让你单马、双马或一车。
- **双人对战**：并排看，或者面对面坐，这时对面的棋子会倒过来显示。
- **对局**：悔棋、提示、求和、认输；没下完就退出，下次可以继续；按难度记录胜负。
- **棋谱**：中文记谱，可以回看任意一步并从那里重下，也可以复制成文字。
- **规则**：困毙判负；长将、长捉必须变着；同一局面出现三次，或连续 60 回合没有吃子，判和。

## 难度

| 难度 | 电脑的表现 |
|---|---|
| 入门 | 只看眼前一步，约 7 步就白丢一个大子 |
| 初级 | 会吃送到嘴边的子，约 10 步丢一个大子 |
| 进阶 | 看两步，约 20 步失手一次 |
| 中级 | 看三步，约 50 步失手一次 |
| 高级 | 通常看六步左右，不会随机失手 |
| 专家 | 通常看十步左右 |
| 最强 | 每着最多想 6 秒 |

失手频率来自电脑自己对局的统计，没有和真人对局校准过。

## 修改

需要 Node.js，没有别的依赖。改完 `src/` 里的文件后重新拼装：

```bash
node build.mjs
```

检查规则和引擎：

```bash
node test.cjs
```

| 文件 | 内容 |
|---|---|
| `index.html` | 拼装好的成品，不要直接改它 |
| `src/engine.js` | 规则、记谱和电脑的搜索；难度参数在 `LEVELS` |
| `src/net.txt` | 局面评估网络的权重，由本引擎自我对弈的局面训练得到 |
| `src/app.js` | 开始界面、棋盘、走子和音效 |
| `src/page.html`、`src/style.css` | 页面结构和样式 |
| `src/glyphs.json`、`src/brush.woff2.b64`、`src/sounds.json` | 棋子字形、标题字体、落子声 |

浏览器需要 Chrome 或 Edge 105、Safari 16、Firefox 110 以上。目前只在 Chromium 里测试过。

## 第三方素材

- 标题字体取自 [Ma Shan Zheng](https://github.com/googlefonts/mashanzheng) 的子集，棋子字形取自 [Yuji Syuku](https://github.com/Kinutafontfactory/Yuji)，都按 SIL Open Font License 1.1 授权，原文在 `licenses/`。
- 落子声由 [Kenney](https://kenney.nl) 的 Impact Sounds 和 RPG Audio 里的木头撞击录音混合制成，原录音为 CC0。
