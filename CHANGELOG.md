# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-25

MiruKiku 見聴 重要体验升级版本：自动获取 DLsite 资料（含云端已购）、标题编辑与永久锁定、macOS 风格左右分栏设置、Windows 无边框沉浸标题栏、三档液态玻璃材质与全套 Apple 舒展档动效系统。

### Added

#### 自动获取 DLsite 资料与云端作品补全
- 新增单队列后台限速任务（默认开启，启动 1.5s 后静默续跑，并在扫描本地目录、全部扫描、同步已购清单及 DLsite 下载完成后自动触发），同时覆盖本地作品与 DLsite 云端已购作品。
- 云端已购作品表（`dlsite_purchases`）扩展 `metadata_fetched`、`custom_title`、`original_title`、`description`、`series_name`、`dlsite_rating`、`dlsite_review_count`、`illustrators_json`、`scenarios_json`、`sample_images_json` 字段并支持幂等迁移；获取到的标签、CV、社团与评分同步汇总至全资料库统计与筛选视图。
- 新增 `get_metadata_fetch_progress`、`start_metadata_fetch_queue`、`cancel_metadata_fetch_queue`、`scrape_dlsite_purchase_metadata` 命令与 `metadata:fetch-progress` 实时事件；侧边栏底部新增运行中进度胶囊（点击直达「设置 → 媒体管理」）。
- DLsite 已购详情页新增「获取 DLsite 资料」按钮，展示已补全的发售日、评分与评价数、画师、剧本与可折叠简介；卡片右键菜单同步支持「获取 DLsite 资料」。

#### 本地与云端标题编辑与永久锁定
- 为本地 `works` 表新增 `title_locked` 列，新增 `update_work_title` 与 `update_dlsite_purchase_title` 命令。
- 本地作品详情页与 DLsite 已购详情页标题旁新增行内编辑按钮，任意作品卡片（本地/云端）右键菜单新增「编辑标题」弹窗。
- 手动修改标题后自动保存原标题并永久锁定，后续获取 DLsite 资料、重新扫描或重同步已购均不会覆盖；标题锁定后可随时点击「恢复原标题」一键还原。

#### 左右分栏「设置」重构与三档液态玻璃
- 全新 macOS / Apple System Settings 风格左右分栏设置弹窗：支持 `Ctrl + ,` 快捷键打开、顶部跨分页实时搜索、`常规 / 外观 / 媒体管理 / 快捷键与热键` 分类导航、左下角 DLsite 账号状态卡片及底部固定「取消 / 保存设置」按钮（带 `340ms` 平滑退场）。
- 新增「媒体管理」分页，完整迁入并移除独立的旧「媒体库管理」弹窗，统一管理默认下载目录、自动/手动获取 DLsite 资料与进度条、关联目录扫描及免解压流式缓存。
- 外观页新增 **主题（跟随系统 / 浅色 / 深色）** 分段控件与三档 **液态玻璃质感（标准 / 增强 / 关闭）** 切换，支持实时预览并在取消时自动还原；补充 `prefers-reduced-transparency` 与 `prefers-reduced-motion` 无障碍降级。

#### Windows 无边框沉浸标题栏融合（方案 A）
- `tauri.conf.json` 主窗口启用 `decorations: false` 与 `shadow: true`，并在 `capabilities/default.json` 授权 7 项窗口控制权限，完整保留 Windows 11 原生圆角、阴影与任务栏标题。
- 新增 `WindowControls.tsx` 自绘 Windows 11 极简风格最小化 / 最大化还原 / 关闭三键（仅 Tauri 桌面端显示，自动适配深浅主题与全屏深色遮罩）。
- 侧边栏品牌顶栏、主顶栏、全屏播放页顶部及漫画阅读器工具栏全面支持 `data-tauri-drag-region` 拖拽移动与双击最大化，并配置 `.is-tauri-desktop` 安全区避让，杜绝按钮遮挡。

#### 四阶贝塞尔动效、舒展档节奏与菜单切换
- 建立 `--ease-spring` / `--ease-sheet` / `--ease-smooth` / `--ease-tactile` 与 `--dur-fullscreen`（`500ms`）～ `--dur-micro`（`200ms`）动效体系。
- 全屏播放页升级 `500ms` 升起 / `480ms` 滑落退场与纯 GPU **FLIP** 封面居中缩放动效（字幕面板平滑淡出并脱离流，支持 `KeyC` 与快速连续切换中断）；悬浮迷你胶囊改为常驻挂载，随全屏播放页无缝收起与承接。
- 侧边栏新增蓝色高亮胶囊弹性滑动与资料库 / 收藏夹分组 `grid-template-rows` 平滑折叠（展开时自动按内层裁切框隐藏防穿模，折叠中逐帧贴合运动，支持 `inert` 无障碍屏蔽）。
- 主内容区新增方向感知切换动效（上下/前进/返回/淡入，动画终态统一 `transform: none`）、顶栏柔和过渡，以及基于 `worksReqIdRef` / `loadedWorksKey` / `180ms` 延迟阈值的本地 SQLite 防闪烁机制。

### Changed
- 统一全应用与文档文案：全部元数据获取、请求间隔与设置入口统一命名为「获取 DLsite 资料」「补全信息请求间隔 (毫秒)」「设置」。
- `AppSettings.auto_scrape_on_scan` 默认值由 `false` 调整为 `true`，并新增 `glass_mode`（默认 `"standard"`）。
- 侧边栏左上角原「媒体库」胶囊替换为简洁的「見聴 MiruKiku」品牌标头，右下角齿轮按钮提示简化为「设置」。
- `replace_dlsite_purchases` 改为保留既有行的增改合并逻辑，重新同步已购清单不再清除已获取的标签、简介、评分及自定义标题。
- 升级 `update_work_metadata`：`patch.title` 未变化时不再误触发 `title_locked = 1`。

### Fixed
- **修复 Windows 任务栏缩略图播控按钮点击无效**：定位根因为 `subclass_proc` 在 Explorer 跨进程输入同步 `SendMessage` 内直接调用 `app.emit`，触发 COM STA `RPC_E_CANTCALLOUT_ININPUTSYNCCALL`；改为释放借用后通过 `tauri::async_runtime::spawn` 异步派发 `WM_COMMAND`（`THBN_CLICKED`）与 `WM_HOTKEY`，补充 `ChangeWindowMessageFilterEx` 防护，并为主窗口配置 `--autoplay-policy=no-user-gesture-required`。
- **修复音频在线流恢复与媒体键状态反转**：`useAudioPlayer` 拆分显式 `resumePlayback` / `pausePlayback` 绑定至 `navigator.mediaSession`，恢复挂起的 `AudioContext`，并在播放失败或断流时自动重载并恢复进度重试一次；`App.tsx` 为 `player:native-action` 监听补充 React StrictMode `disposed` 竞态保护。
- **修复设置保存预览闪烁**：`SettingsModal` 在 `await onSave` 前置位 `savedRef`，杜绝退出动画开始前短暂回闪旧主题。
- **修复窄屏（`≤900px`）退出字幕面板遮挡封面**：调整 `.np-right.is-exiting` 在窄屏下保持文档流内淡出。
- **修复 `恢复原标题` 误显**：严格仅在 `titleLocked` 为 `true` 时显示还原按钮（未锁定时仍展示不同的原标题作为参考）。
- **修复侧边栏搜索清空按钮错位、设置底栏间距及 `tauri` 子元素直点拖拽**：全面补齐样式与直接目标 `data-tauri-drag-region` 属性。

## [0.1.0] - 2026-12-25

MiruKiku 見聴 首个正式发布版本。

### Added

#### 核心媒体库与归档 VFS
- 支持扫描本地目录及未解压 `.zip` / `.cbz` / `.7z` / `.cb7` 压缩包，自动识别 `RJ` / `BJ` / `VJ`（6–8 位）作品号与 `[社团名]` 目录结构。
- 纯 Rust 虚拟文件系统（VFS）与嵌入式 HTTP Range 流式服务：自动解码 Shift_JIS (CP932) 文件名，Stored ZIP 支持零解压 O(1) 随机拖放，Deflate ZIP / 7z 使用有上限的 LRU 磁盘缓存。
- 支持 DLsite 公开元数据多语言获取（`zh_CN` / `zh_TW` / `ja_JP` / `en_US`），以及纯本地作品的完整元数据编辑、自定义封面与个人笔记。
- 新增 `compute_effective_audio_duration()` 智能有效时长计算：自动去重 MP3/WAV/FLAC 格式镜像（`WAV > FLAC > MP3`）及跨文件夹版本重复（`SEあり`/`SEなし`、`BGMあり`/`BGMなし`），保留不同碟片与特典音轨；启动时自动修正既有数据库记录。

#### DLsite 账号与云端已购库
- 新增 DLsite 内置 WebView 登录窗口，支持第三方 OAuth 与二步验证流程，以及浏览器 Cookie 字符串导入备用方案。
- 新增已购作品同步、浏览、默认 ASMR（音频）筛选、云端免下载流式播放、附带文本/图片预览与后台下载管理（支持取消任务）。
- 新增持久化外部字幕挂载：支持单轨与整个文件夹批量匹配并挂载 `.lrc` / `.vtt` / `.srt` 字幕，覆盖本地与云端已购作品。
- 新增全资料库统一视图（`load_unified_works`）：按作品号自动去重合并本地作品与云端已购记录，贯通作品列表、声优、社团、标签与统计视图；点击云端作品可直接跳转其 DLsite Play 详情。

#### 播放与阅读体验
- 持久化音频播放引擎：支持断点续播、倍速播放 + 变速不变调、左右声道平衡（Web Audio StereoPanner）、A-B 区间循环与睡眠定时（渐弱暂停）。
- 增强同步字幕解析：自动识别 UTF-8 / UTF-16 / Shift_JIS / GBK 编码，支持双语同时间戳合并、点击跳转与时间轴偏移微调。
- 漫画 / CG / PDF 阅读器：支持单页、双页日漫（RTL）、双页左翻（LTR）、条漫长图滚动、缩略图导航、自动页码记忆及内置 `pdfjs-dist` PDF 渲染。
- 游戏 / 综合归档支持：可执行文件自动检测与一键启动、启动次数记录、编码自适应文本预览与文件管理器定位。

#### iPadOS 26 风格 Liquid Glass 界面
- 全新纯黑 / 纯白无边框 4:3 画廊设计系统，支持自定义主题强调色与 WCAG 对比度安全检查。
- 可折叠侧边栏（顶部媒体库胶囊、资料库/置顶与收藏夹/喜爱作品分组、底部 DLsite 账号与主题/设置入口）、首页横滑轮播与独立搜索视图。
- 始终居中悬浮的液态玻璃迷你播放胶囊（空闲一键续播，全屏播放页自动隐藏）。
- 全新全屏播放页：封面动态模糊背景、左上角圆形返回按钮、景深模糊同步字幕、支持关闭右侧字幕面板并自动居中封面与控制区；ASMR 声效与定时控制收纳至 `•••` 级联二级菜单。
- 统一封面角标组件（`CoverBadges`）：左上角两行显示作品号与年龄分级（`R-18` / `R-15` / `全年龄`），右上角显示 `本地` / `云端`，左下角仅显示本地已解包音频的有效时长。
- 作品详情与 DLsite 已购详情文件夹默认折叠，提供一键全部展开 / 折叠。

#### 交互、快捷键与 Windows 系统集成
- 新增全应用 Apple Liquid Glass 风格右键菜单（输入框与文本选区保留系统默认菜单）。
- 新增 15 项可自定义应用内快捷键与 3 项可选 Windows 系统级后台全局热键，设置页提供「快捷键与热键」分页，支持实时录制、冲突检测、清空与恢复默认。
- 新增 Windows 10/11 原生任务栏集成（`win_integration.rs`）：`ITaskbarList3` 三按钮缩略图预览播控工具栏（上一轨 / 播放暂停 / 下一轨）、任务栏进度条同步、窗口标题同步与 `RegisterHotKey` 全局热键监听。
- 新增三模式网络代理配置（跟随系统代理 / 强制直连 / 自定义 HTTP & SOCKS5 代理），并按代理模式隔离 DLsite WebView 数据目录。

#### 打包与文档
- 配置简体中文 NSIS 安装程序（`currentUser` 模式、LZMA 压缩）、简体中文 WiX MSI 安装包及独立绿色版 `.exe` 分发流程。
- 新增 `LICENSE`（MIT）、`CHANGELOG.md`、完整重写 `README.md` 与中文使用手册 `docs/USER_GUIDE.md`。
- 加固 `.gitignore` 与 `.oxlintrc.json`，初始化 Git 仓库并标记 `v0.1.0`。
