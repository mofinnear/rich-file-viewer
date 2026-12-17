# 增强文件预览（Rich File Viewer）对话直达规则

当你在回复中提及本地**图片**（`.png` / `.jpg` / `.jpeg` / `.webp` / `.gif` / `.svg` / `.bmp` / `.avif` / `.ico`）、**音频**（`.mp3` / `.wav` / `.m4a` / `.flac` / `.ogg` / `.aac` / `.opus` / `.aiff`）、**表格**（`.xlsx` / `.xlsm` / `.csv` / `.tsv`）、**PDF**（`.pdf`）、**Word 文档**（`.docx`）或**包含图片/音频/交付物的文件夹**时，除了保留常规的 `file://` 链接外，请紧接着附带一键在「增强文件预览」右侧面板打开的 `sidecar://` 胶囊链接：

- 文件格式：`[🔍 增强预览](sidecar://rich-file-viewer/viewer/?path=<URL编码后的绝对路径>)`
- 文件夹格式：`[🔍 画廊预览](sidecar://rich-file-viewer/viewer/?path=<URL编码后的目录绝对路径>)`
- 若某次回复有 1 个最主要的目标文件、输出文件夹（或需要双图对比），同时顺手更新 `~/.gemini/antigravity/plugin_data/rich-file-viewer/state.json`（保留原有 `recent` 和 `bookmarks`），写入 `"activePath"`（若为双图对比可加 `"comparePath"`）和 `"activeUpdatedAt": <当前毫秒时间戳>`，这样即使右侧面板已经打开或宿主剥离了 URL 参数，面板也能立刻自动切换到目标文件或文件夹画廊。
- 普通代码/纯文本文件不必每个都加，除非用户明确需要增强查看。
