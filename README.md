# 晴人 Haruto — Live2D Web Rig & Interactive Studio

由角色拆件圖完成**透明圖層拆分**、**15 節點階層骨架綁定**、**WebGL 2D 網格變形引擎**與**彈簧物理晃動系統**打造的純前端免費開源 Live2D 互動展示網站。無需 `.moc3` 專有編譯格式或任何外部付費 SDK，直接部署於 GitHub Pages 即可於電腦與手機瀏覽器即時互動。

🔗 **線上展示（GitHub Pages）**：`https://gord992001.github.io/live2d-character-web/`

---

## 核心特色

- **56 個去背透明 PNG 圖層包**（[`assets/layers/`](assets/layers/)）
  - 利用原始 PNG Alpha 通道搭配邊界洪氾填色（BFS Flood-Fill）、主連通分量降噪與深色髮絲去白邊（Defringing），精準拆出前髮／側髮／後髮、無五官臉部基底、左右耳、頸部、眼白遮罩／獨立瞳孔／睫毛／笑眼／閉眼、眉毛、鼻子、雙層腮紅、9 種口型（含 A/E/O/U 嘴型）、西裝外套（前身＋後領＋左右袖分離）、內搭 T 恤、項鍊、手錶、4 種手勢以及 9 種表情符號特效。
  - 附帶可重複執行的拆件腳本 [`scripts/extract_layers.py`](scripts/extract_layers.py)。
- **純 WebGL 2D 變形網格與遮罩引擎**（[`js/engine/WebGLMeshRenderer.js`](js/engine/WebGLMeshRenderer.js)）
  - 零相依原生 WebGL1 實作，支援任意 `M×N` 細分三角網格變形（Warp Deformer），並利用 Stencil Buffer 實現與 Live2D Cubism 相同的**眼白遮罩瞳孔裁切**（視線大幅移動或眨眼時瞳孔絕不溢出眼眶），另內建 Canvas 2D 降級備援。
- **15 節點階層骨架與 5 組彈簧物理系統**（[`model/rig.json`](model/rig.json)、[`js/engine/SkeletonRig.js`](js/engine/SkeletonRig.js)、[`js/engine/PhysicsEngine.js`](js/engine/PhysicsEngine.js)）
  - 完整前向運動學骨架樹（`Root → Torso → Chest → Neck → Head → Face / HairFront / HairSideL / HairSideR / HairBack` 與 `Shoulder → Elbow → Wrist`）。
  - 22 組標準 Live2D 參數（`ParamAngleX/Y/Z`、`ParamEyeLOpen/ROpen`、`ParamEyeBallX/Y`、`ParamBrowLY/RY`、`ParamMouthForm/OpenY`、`ParamBodyAngleX/Y/Z`、`ParamBreath` 等）。
  - 二階阻尼彈簧物理擺錘驅動瀏海、側髮、後髮、項鍊與西裝下擺的自然慣性搖晃。
- **完整互動工作室介面**
  - **10 種表情切換**（支援快捷鍵 `1–9, 0`）：微笑、開心、大笑、驚訝、思考、認真、害羞、眨眼、生氣、瞌睡。
  - **5 種互動動作與手勢**：揮手打招呼、比 V 眨眼、點頭同意、搖頭困惑、開心閃耀。
  - **即時口型同步（Lip Sync）**：支援瀏覽器 Web Audio API 麥克風即時收音分頻辨識母音，以及一鍵「語音對嘴展示」模式。
  - **專業檢視工具列**：即時顯示 **骨架樹（Skeleton）**、**變形三角網格（Mesh）**、**2.5D 圖層爆炸拆解視圖（Exploded View）**、**OBS 綠幕背景切換**與**透明 PNG 截圖下載**。

---

## 專案結構

```text
live2d-character-web/
├── index.html                      # Live2D 互動展示站主頁
├── css/styles.css                  # 暖調攝影棚風格響應式樣式表
├── model/rig.json                  # 宣告式骨架、圖層 Z-Order、變形網格、物理與表情定義
├── js/
│   ├── main.js                     # 主迴圈與工作室面板互動邏輯
│   └── engine/
│       ├── WebGLMeshRenderer.js    # WebGL 2D 變形網格與 Stencil 眼白遮罩渲染器
│       ├── SkeletonRig.js          # 15 節點前向運動學骨架與 5 種 Warp Deformer
│       ├── PhysicsEngine.js        # 二階阻尼彈簧物理系統
│       ├── MotionController.js     # 自動眨眼、呼吸、滑鼠追蹤、表情與動作狀態機
│       ├── LipSyncEngine.js        # 麥克風即時對嘴與展示語音對嘴引擎
│       └── DebugOverlay.js         # 即時骨架樹、網格線框與選中圖層高亮疊層
├── assets/layers/                  # 56 個拆分後的透明 PNG 圖層與 manifest.json
└── scripts/extract_layers.py       # Python 自動拆層與去背腳本
```

---

## 本機預覽

本專案為純靜態 ES Module 網站，無需編譯打包即可直接啟動任何靜態伺服器預覽：

```bash
python3 -m http.server 8000
# 開啟 http://localhost:8000
```

## License

MIT
