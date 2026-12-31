# MiruKiku 界面重构与回归记录

基线为 [v0.2.0 · d73cc06](https://github.com/zyj0815-g/MiruKiku/tree/d73cc06ce85fd3168866d40fe89050fade28f20d)。下方的缺陷描述及代码行号对应修复前的基线版本。

## 修复结果

21 项均已在本地源码中修复。新版界面与使用说明见 [README](../README.md#新版界面)。自动化测试按原编号追踪，部分用例同时验证多个缺陷。

| 覆盖编号 | 验证入口 | 关键检查 |
| --- | --- | --- |
| 01、04、05、14、15 | [播放器测试](../tests/player.test.jsx) | 不同作品同号音轨、旧字幕和播放回调、断点定位、循环、取消与到期后的音量 |
| 02、03、07–11、16–19 | [资料库测试](../tests/library.test.jsx) | 逆序响应、翻页与筛选、失败重试、排序、游戏与漫画入口、监听清理、键盘操作、删除后请求 |
| 11–13、21 | [阅读器测试](../tests/reader.test.jsx) | 重排后的图片续读、条漫滚动与缩略图、双页边界、图片和 PDF 每次打开只计一次 |
| 06、07、20 | [SQLite 测试](../src-tauri/src/db.rs) 和 [集成测试](../src-tauri/tests/integration_e2e.rs) | 1001 条记录完整分页、字面搜索、重扫时插入新曲目后使用原队列切轨、读取旧 ZIP 链接与保存进度 |

在项目根目录运行 `npm test` 和 `cargo test --locked --manifest-path src-tauri/Cargo.toml`。前端使用 jsdom 和模拟媒体、Tauri 接口，Rust 使用临时 SQLite 库、文件及本机 HTTP 服务。真实 DLsite 账号、WebView2 音频输出和原生窗口交互仍需桌面实测。

## 重构后的回归检查

- 资料库测试覆盖跨来源喜爱、批量选择、搜索分页与焦点还原、按目录和格式续播、云端响应归属、外观保存和取消、弹窗键盘操作。
- 播放器测试覆盖随机播放与循环的组合、单轨及多轨顺序结束、播放计时更新时媒体库订阅者的渲染次数。
- SQLite 测试覆盖五星作品的一次性迁移、喜爱与评分分离、已下载筛选和上次音轨时长。
- 本次提交前检查通过 41 项前端测试、28 项 Rust 单元测试和 1 项 Rust 集成测试。前端生产构建通过，静态检查报告 15 条警告。
- [新版截图](../README.md#新版界面)来自连接隔离数据库的浏览器预览，使用演示数据。原生窗口、真实账号及设备输出需要单独在桌面端验证。

## 原始审查记录

**建议先保证选中的作品、显示的文件、实际播放的音源一致，再改页面布局。** 例如，先打开 A 再打开 B，若 A 的文件树晚到，点击 B 的播放键能拿到 A 的音轨。即使两次请求按顺序完成，不同云端作品的同号音轨也会让播放器沿用旧音源。两个故障需要分别测试。

### 修复前验证范围

| 检查 | 结果 |
| --- | --- |
| 前端构建 | `npm.cmd run build` 通过，输出放在临时目录。主 JS 约 962 kB，Vite 提示分块较大。 |
| 静态检查 | `npm.cmd run lint` 有 29 条警告，主要涉及 React 状态、依赖和组件导出。警告没有计入以下缺陷数。 |
| Rust | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` 通过 26 个单元测试和 1 个集成测试。第一次集成测试的本机回环连接被沙箱阻止，允许回环连接后通过。 |
| 下表的「模拟」 | 用临时 Node 脚本调用项目 React 组件或 Hook，模拟接口响应、音频事件或时钟，检查组件状态、回调和写入参数。未挂载真实 WebView，未连接真实账号。脚本未作为测试套件入库。 |
| 「SQL」及「审读」 | SQL 使用内存 SQLite 和源码查询验证。审读表示沿代码路径定位，仍需桌面实测。未测试真实音频输出、Windows 原生热键、显示缩放和视觉遮挡。 |

## P1 · 可能播错、显示错作品或写错进度

| 编号 | 复现及影响 | 定位 | 修复验收 |
| --- | --- | --- | --- |
| 01 模拟 | 播放云端 A，再播放 B，两个文件 ID 都为 −1。当前曲目变成 B，音频元素的 src 仍是 A。 | [云端编号](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/dlsite_play.rs#L1013) 每棵树从 −1 重新分配，[加载音源](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L224) 到 304 行只依赖 ID。 | 云端按作品号、文件路径和版本区分。切换后音源、标题、字幕和高亮都指向 B。 |
| 02 模拟 | 打开云端 A，返回列表再打开 B。先完成 B 再完成 A，B 的播放回调收到 A 文件。 | [异步加载](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/DlsitePurchasesView.tsx#L283) 未校验请求归属，[详情页](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/DlsitePurchasesView.tsx#L766) 直接组合所选作品与文件树。 | 只接受当前作品最新请求。旧请求成功或失败均不能覆盖新文件树、加载状态和错误提示。 |
| 03 模拟 | 连点本地 A、B，先返回 B 再返回 A，详情从 B 跳回 A。 | [详情请求](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L453) 直接更新详情，所选 ID 与详情是两份状态。 | 逆序返回仍显示 B。点返回或切换侧栏后，晚到的响应不得重开详情。 |
| 04 模拟 | 快速从 C 切到 D，先返回 D 的字幕，再返回 C 的字幕，D 上显示 C 的字幕。 | [自动字幕](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L237) 的三条异步路径直接调用 setSubtitle。 | 切轨、手动切字幕或卸载字幕后，旧请求全部失效。 |
| 05 模拟 | 从 125 秒续播，让 loadedmetadata 先于 play 的 Promise 完成。元素已定位到 125 秒，第一次进度写入却为 0。后续更新可能纠正它。 | [定位后清空待跳转值](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L315)，[播放成功后又读取该值](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L277)。 | 首次写入使用实际位置或已捕获的目标值。立即退出重开也能续播。 |
| 06 审读 | 播放本地作品时重新扫描该目录，旧队列中的文件 ID 失效。后续切轨可能失败，进度保存异常会被吞掉。 | [重建文件树](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L667) 删除再插入自增 ID，[流服务](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/media_server.rs#L261) 和 [进度写入](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1738) 仍按 ID 查询。[队列](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L450) 未随作品更新。 | 用临时目录放两轨，播放中重扫后跳到下一轨，再重开验证进度。按作品及虚拟路径保留或重新绑定文件 ID。 |

## P2 · 功能不完整或操作与结果不一致

| 编号 | 复现及影响 | 定位 | 修复验收 |
| --- | --- | --- | --- |
| 07 模拟 | 普通列表模拟 301 条只生成 300 张卡片，没有下一页。独立搜索和已购页经审读也有同类上限，分别为 120 和 1000。搜索还把本页长度显示为匹配总数。 | [普通列表](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L313) · [搜索](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/SearchView.tsx#L89) · [已购](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/DlsitePurchasesView.tsx#L242) · [后端分页](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1247) | 用 301、121、1001 条验证末项可达，明确已载入数和总数。随机排序须在同一次浏览中保持顺序，避免翻页重复。 |
| 08 模拟 | 从全部作品切换到喜爱作品，模拟接口失败。即使弹出错误，喜爱页仍渲染原来的 300 张卡片。 | [失败分支](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L442) 将新导航标为已加载，[渲染](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L2028) 继续用旧数据。 | 数据按完整查询条件隔离。失败页可重试，不能把其他查询结果归到当前页。 |
| 09 模拟 | 在最近播放选择标题排序，控件显示标题，发出的请求仍为最近播放降序。喜爱作品也强制按入库时间降序。 | [查询覆盖](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L320) · [排序控件](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L1697) | 固定排序的页面明确展示规则，或允许用户修改。控件与实际请求始终一致。 |
| 10 模拟 | 带背景音乐的游戏点列表「详情」，触发音频播放，未进入详情。 | [按钮文案](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/WorkCard.tsx#L158) · [快捷操作](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L715) 先找媒体文件再回退到详情。 | 游戏的「详情」始终进详情，含音频、图片或 PDF 时行为一致。 |
| 11 模拟 | 图片漫画读到第 2 页后从卡片重新打开，仍从第 1 页开始，并立即写入起始页。PDF 有独立的恢复逻辑。 | [卡片](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L731) 和 [详情](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/WorkDetailView.tsx#L227) 固定传入 0，[阅读器](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/ComicReaderModal.tsx#L150) 随即保存。 | 普通入口恢复上次图片，显式点缩略图则以所选图片为准。文件重排后按路径定位。 |
| 12 审读 | 条漫模式滚动到后面，页码状态没有随可见图片更新。点缩略图会改保存页码，却没有把视口滚到目标图。 | [条漫容器](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/ComicReaderModal.tsx#L416) · [缩略图](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/ComicReaderModal.tsx#L473) | 打开长图、滚动、点缩略图、重开时，可见页和记录页相符。 |
| 13 模拟 | 5 张图，双页 LTR，封面独立。连续下一页得到 1、2–3、4–5、4–5，最后一步页码从 4 变 5，但画面没变。 | [双页基准与步长](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/ComicReaderModal.tsx#L176) | 按跨页组导航，最后一组禁止继续。覆盖奇偶总页数、封面开关及两种方向。 |
| 14 模拟 | 单轨队列选列表循环，触发 ended 后处于暂停，播放调用增加 0 次。随机模式抽中当前轨也有同一风险。 | [结束处理](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L356) 只把索引设回原值。 | 下一轨与当前轨相同时显式归零并播放。顺序播放结束和睡眠定时仍须停下。 |
| 15 模拟 | 睡眠倒计时剩 1 秒时取消，界面音量 0.88，模拟原生音频输出仍为 0.176。 | [渐弱与恢复](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L396) 只在自然到期恢复，[取消](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/hooks/useAudioPlayer.tsx#L800) 仅改模式。 | 取消、改定时、自然到期都恢复当前音量及静音状态，同时覆盖 Web Audio 和原生音频。 |
| 16 模拟 | 延迟原生事件订阅完成，期间切换导航，再等订阅完成并卸载。仍有 3 个旧回调未注销，可能重复提示或触发旧查询。 | [三组监听](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L514) · [异步桥接](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/api/bridge.ts#L151)。同文件 [原生播放器监听](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L1238) 已处理晚到注销。 | 订阅完成前卸载也要清理。多次切页后，一次下载完成只触发一次提示。 |
| 17 审读 | 键盘 Tab 无法把焦点移到作品卡片的详情入口。卡片内的播放按钮可聚焦，但默认空格键会被全局播放快捷键接管。 | [列表卡片](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/WorkCard.tsx#L52) · [网格卡片](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/WorkCard.tsx#L173) · [键盘处理](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L1272) | 详情和快捷动作各有可聚焦的原生控件。Enter、空格只触发焦点所在动作，页面空白处保留播放快捷键。 |

## P3 · 多余请求、提示与统计

| 编号 | 复现及影响 | 定位 | 修复验收 |
| --- | --- | --- | --- |
| 18 模拟 | 从主页进全部作品，未启用 StrictMode 也发出 2 次相同的列表查询。后端每次都会加载统一作品集。 | [两个 Effect](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L660) · [全量读取](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1032) | 合并请求入口。无后台事件时每次改变查询只发一次相同的列表请求。 |
| 19 模拟 | 详情页移除成功后，回调又请求已移除的 ID。真实数据库查不到时，会追加详情加载失败提示。 | [删除回调](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L2057) 调用仍捕获旧 ID 的 [refreshAll](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/App.tsx#L465)。 | 删除后只刷新列表、统计与主页，退出详情，且不再请求旧 ID。 |
| 20 SQL | 搜索下划线时，文件名 hello.mp3 和 a_b.mp3 都命中。百分号也会被当作通配符，和标题的字面搜索语义不同。 | [文件名与笔记 LIKE](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1042) · [标题 contains](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1070) | 普通搜索将下划线、百分号和转义符按字面匹配，覆盖文件名与笔记。 |
| 21 模拟 | 图片阅读器打开一次，翻页再回起始页，发送 2 次增加播放次数的请求。PDF 从非首页续读时又不会计次。 | [增量条件](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src/components/ComicReaderModal.tsx#L150) · [数据库计数](https://github.com/zyj0815-g/MiruKiku/blob/d73cc06ce85fd3168866d40fe89050fade28f20d/src-tauri/src/db.rs#L1753) | 若按打开会话计数，每次成功打开只增加一次，翻页只存位置。 |

## 桌面端手动验收清单

以下项目需在 Windows 桌面端复核。建议覆盖最小窗口 1020 × 680、默认窗口 1380 × 880 和 1920 × 1080，并检查 100%、125%、150% 显示缩放。

| 场景 | 操作和预期 |
| --- | --- |
| 媒体库与导航 | 展开和收起侧栏，翻页后进入作品再返回。确认筛选、滚动位置与键盘焦点可恢复，弹层没有遮住窗口按钮。 |
| 播放栏 | 在固定栏和悬浮胶囊中播放长标题作品。两行文字及悬停背景均应限制在按钮内，封面、喜爱和播放控件可独立点击。 |
| 沉浸播放器 | 切换字幕、队列和居中封面。格式和音质胶囊应位于进度条下方两侧时间之间，点击可打开声效与定时设置。 |
| 实际播放 | 使用 WebView2 播放本地和云端音轨，切轨、拖动、调整声道平衡，再取消睡眠定时。核对音源、字幕、音量及重启后的进度。 |
| 账号与任务 | 使用真实 DLsite 账号完成登录、同步、下载与取消，确认退出后仍能查阅已缓存的清单。 |
| 阅读与系统集成 | 测试大图、长图、PDF 续读和缩放。核对 Windows 全局热键、任务栏按钮、窗口拖动和双击最大化。 |
