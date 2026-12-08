---
name: rich-file-viewer
description: Open, zoom, pan, rotate, or compare images, folder galleries, spreadsheets (XLSX/CSV/TSV), PDFs, DOCX documents, Markdown, JSON, and code files in the Rich File Viewer auxiliary pane. Trigger when the user wants to view a file or folder with thumbnails/zoom/pan/comparison, inspect a spreadsheet or document in the side pane, or open the enhanced file viewer panel.
---

# 增强文件预览 (Rich File Viewer)

当用户希望放大查看图片、浏览文件夹内图片缩略图画廊、对比两张图片、查看 Excel/CSV 表格、阅读 PDF/DOCX/Markdown 文档，或打开「增强文件预览」面板时使用本技能。

## 使用步骤

1. **如果有明确目标文件或文件夹（或需要双图对比）**，先把路径写入持久化状态文件 `~/.gemini/antigravity/plugin_data/rich-file-viewer/state.json`（保留原有的 `recent` 和 `bookmarks` 字段）：
   - 读取 `~/.gemini/antigravity/plugin_data/rich-file-viewer/state.json`（若不存在则初始化为 `{"recent":[],"bookmarks":[]}`）。
   - 设置 `"activePath": "<绝对路径>"`（支持文件绝对路径，也支持文件夹绝对路径——打开文件夹时会自动渲染缩略图画廊）。
   - 若用户要求双图对比，同时设置 `"comparePath": "<第二张图的绝对路径>"`。
   - 设置 `"activeUpdatedAt": <当前毫秒时间戳>`。
   - 写回 `state.json`。

2. **在回复中提供一键打开胶囊链接**（如果通过 URL 传参，注意对路径进行 URL 编码）：
   - 通用入口：`[🔍 增强预览](sidecar://rich-file-viewer/viewer/)`
   - 直达指定文件：`[🔍 增强预览 <文件名>](sidecar://rich-file-viewer/viewer/?path=<URL编码后的绝对路径>)`
   - 直达文件夹画廊：`[🔍 画廊预览 <目录名>](sidecar://rich-file-viewer/viewer/?path=<URL编码后的目录绝对路径>)`

## 注意事项

- 打开右侧面板后，面板会自动读取 `?path=` 参数或 `state.json` 中的 `activePath`（以及 `comparePath`）并立即加载预览或文件夹画廊。
- 如果用户只是需要预览且面板已经开着，也可以提示用户直接在面板顶部路径框粘贴路径、从左侧工作区文件树点击文件夹，或直接把文件拖进面板。
