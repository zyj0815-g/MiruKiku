# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-25

MiruKiku 見聴 首个正式发布版本。

### Added

#### 核心媒体库与归档 VFS
- 支持扫描本地目录及未解压 `.zip` / `.cbz` / `.7z` / `.cb7` 压缩包，自动识别 `RJ` / `BJ` / `VJ`（6–8 位）作品号与 `[社团名]` 目录结构。
- 纯 Rust 虚拟文件系统（VFS）与嵌入式 HTTP Range 流式服务：自动解码 Shift_JIS (CP932) 文件名，Stored ZIP 支持零解压 O(1) 随机拖放，Deflate ZIP / 7z 使用有上限的 LRU 磁盘缓存。
- 支持 DLsite 公开元数据多语言刮削（`zh_CN` / `zh_TW` / `ja_JP` / `en_US`），以及纯本地作品的完整元数据编辑、自定义封面与个人笔记。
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
