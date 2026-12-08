# Rich File Viewer（增强文件预览）

一个零外部 npm 依赖的 **Google Antigravity** Sidecar UI 插件，在右侧辅助面板中提供增强的文件与文件夹预览体验，解决内置文件链接预览无法缩放图片、文件夹只显示纯文本列表、表格/文档展示受限等问题。

## 安装方式

### 方式 1：通过 Antigravity CLI 一键安装（推荐）

```bash
agy plugin install https://github.com/mofinnear/rich-file-viewer
```

### 方式 2：手动安装

将本仓库克隆或复制到全局插件目录，Antigravity 会自动发现并启用（无需重启）：

```bash
git clone https://github.com/mofinnear/rich-file-viewer.git ~/.gemini/config/plugins/rich-file-viewer
```

## 核心功能

- **文件夹画廊（Folder Gallery）**
  - 点击文件夹即可在右侧画布平铺懒加载图片缩略图，支持 `小 / 中 / 大` 尺寸切换、实时搜索筛选与分类过滤（全部 / 图片 / 文档 / 文件夹）。
  - 支持在缩略图右上角勾选 2 张图片，一键进入双图卷帘/并排对比。
  - 首页自动列出当前工作区及常见输出目录中最新修改的文件夹，一键直达画廊。
- **图片增强查看（PNG / JPG / WebP / GIF / SVG / BMP / AVIF / ICO）**
  - 鼠标滚轮以光标为中心缩放（`5%`–`1600%`）、触控板双指缩放、左键拖拽平移、双击切换「适应 / 1:1 原图」。
  - 左旋 / 右旋 90°、水平镜像、像素锐利模式、棋盘格 / 深色 / 浅色背景切换。
  - 同目录 `←` / `→` 切图、底部可折叠胶片缩略图条、`Esc` 一键返回画廊。
  - **双图对比**：支持「卷帘对比（左右拖动分割线）」和「并排同步缩放平移」。
- **表格查看（XLSX / XLSM / CSV / TSV）**
  - 纯 Node.js 原生 `zlib` 解析 OOXML，无需任何第三方依赖，支持多工作表切换、冻结表头、行号显示。
  - 关键字筛选高亮、点击表头升/降序排序、顶部单元格检视栏（查看/复制长文本）、导出筛选结果为 CSV。
- **PDF**：内嵌浏览器原生 PDF 阅读器（缩放、目录、搜索、翻页），支持一键系统默认应用打开。
- **Word 文档（DOCX）**：零依赖解析标题层级、正文（粗体/斜体）、列表与表格，支持字号调节与关键字搜索高亮。
- **Markdown / JSON / 代码 / 音视频**
  - Markdown 支持渲染与源码切换、目录跳转、本地相对路径图片加载。
  - JSON 支持「格式化 / 折叠树形」视图切换；代码与文本支持行号、自动换行、搜索高亮。
- **对话直达联动**
  - 内置 `rules/AGENTS.md` 与 `skills/rich-file-viewer/SKILL.md`：Agent 在回复中提及本地图片、文件夹、表格、PDF 或 DOCX 时会自动附带 `[🔍 增强预览]` / `[🔍 画廊预览]` 一键弹出按钮。

## 跨平台支持

- 支持 macOS、Windows 和 Linux（依赖 Antigravity 自带 Node.js 运行时与 `sidecar_sdk`，零额外安装）。
- 支持点击「系统打开」或「目录定位」调用当前系统的默认应用和文件管理器。
