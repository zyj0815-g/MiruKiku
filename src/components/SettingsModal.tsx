import { useDialogFocus } from '../hooks/useDialogFocus';
import { useAppearance } from '../hooks/library';
import {
  Check,
  CloudDownload,
  FolderOpen,
  FolderPlus,
  FolderSync,
  HardDrive,
  Keyboard,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, isTauriRuntime, pickDirectoryPath } from '../api/bridge';
import type {
  AppSettings,
  DlsiteAccountStatus,
  GlassMode,
  LibraryRoot,
  MetadataFetchProgress,
  ProxyMode,
  ScanReport,
} from '../types';
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT_COLOR,
  applyAccentTheme,
  normalizeHex,
} from '../utils/accent';
import { formatBytes } from '../utils/format';
import {
  DEFAULT_GLOBAL_HOTKEYS,
  DEFAULT_SHORTCUTS,
  GLOBAL_HOTKEY_META,
  SHORTCUT_GROUP_LABELS,
  SHORTCUT_META,
  eventToShortcutCombo,
  formatShortcutLabel,
  resolveGlobalHotkeys,
  resolveShortcuts,
  type GlobalHotkeyActionId,
  type ShortcutActionId,
  type ShortcutMetaItem,
} from '../utils/shortcuts';

export type SettingsTab = 'general' | 'appearance' | 'media' | 'shortcuts';

export interface SettingsModalProps {
  settings: AppSettings;
  roots: LibraryRoot[];
  dlsiteAccount: DlsiteAccountStatus | null;
  metadataProgress: MetadataFetchProgress | null;
  initialTab?: SettingsTab;
  onSave: (next: AppSettings) => Promise<void>;
  onClearCache: () => Promise<number>;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  onNavigateToDlsite: () => void;
  onStartMetadataFetch: () => Promise<void>;
  onCancelMetadataFetch: () => Promise<void>;
  onClose: () => void;
}

const TAB_LABELS: Record<SettingsTab, string> = {
  general: '常规',
  appearance: '外观',
  media: '媒体管理',
  shortcuts: '快捷键与热键',
};

const GLASS_MODES: { value: GlassMode; label: string }[] = [
  { value: 'standard', label: '标准' },
  { value: 'enhanced', label: '增强' },
  { value: 'off', label: '关闭' },
];

const THEME_MODES: {
  value: AppSettings['theme'];
  label: string;
  Icon: typeof Monitor;
}[] = [
  { value: 'system', label: '跟随系统', Icon: Monitor },
  { value: 'light', label: '浅色', Icon: Sun },
  { value: 'dark', label: '深色', Icon: Moon },
];

export function SettingsModal({
  settings,
  roots,
  dlsiteAccount,
  metadataProgress,
  initialTab = 'general',
  onSave,
  onClearCache,
  onRefreshAll,
  onToast,
  onNavigateToDlsite,
  onStartMetadataFetch,
  onCancelMetadataFetch,
  onClose,
}: SettingsModalProps) {
  const { options, change } = useAppearance();
  const initialAppearance = useRef(options);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    glassMode: settings.glassMode || 'standard',
    accentColor: normalizeHex(settings.accentColor),
    proxyMode:
      settings.proxyMode || (settings.proxyUrl?.trim() ? 'custom' : 'system'),
    shortcuts: resolveShortcuts(settings.shortcuts),
    globalHotkeysEnabled: Boolean(settings.globalHotkeysEnabled),
    globalHotkeys: resolveGlobalHotkeys(settings.globalHotkeys),
  });

  // Shortcuts recording state
  const [recording, setRecording] = useState<
    | null
    | { scope: 'app'; id: ShortcutActionId }
    | { scope: 'global'; id: GlobalHotkeyActionId }
  >(null);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);
  const [hotkeyConflicts, setHotkeyConflicts] = useState<string[]>([]);

  // Save / Cache / Exit animation state
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const savedRef = useRef(false);
  useEffect(() => {
    const original = initialAppearance.current;
    return () => {
      if (!savedRef.current) change(original, true);
    };
  }, [change]);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const requestClose = useCallback(
    (afterClose?: () => void) => {
      if (closingRef.current) return;
      setRecording(null);
      if (
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        onClose();
        afterClose?.();
        return;
      }
      closingRef.current = true;
      setClosing(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
        afterClose?.();
      }, 340);
    },
    [onClose],
  );

  // Clean up exit timer on unmount
  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const dialog = useDialogFocus({
    initial: '.settings-search-input',
    onEscape: () => {
      if (!recording && !saving) requestClose();
    },
  });

  // Media Library Roots immediate management state
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');
  const [mediaBusy, setMediaBusy] = useState<string | null>(null);
  const [scanReports, setScanReports] = useState<ScanReport[]>([]);

  const [openedTab, setOpenedTab] = useState(initialTab);
  if (initialTab !== openedTab) {
    setOpenedTab(initialTab);
    setTab(initialTab);
  }

  // Live key capture when user clicks a shortcut pill to rebind
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(null);
        return;
      }
      const combo = eventToShortcutCombo(e);
      if (!combo) return;

      if (recording.scope === 'app') {
        const currentMap = resolveShortcuts(draft.shortcuts);
        const dupEntry = SHORTCUT_META.find(
          (m) => m.id !== recording.id && currentMap[m.id] === combo,
        );
        const nextShortcuts = { ...currentMap, [recording.id]: combo };
        if (dupEntry) {
          nextShortcuts[dupEntry.id] = '';
          setShortcutNotice(
            `已将「${formatShortcutLabel(combo)}」改绑，原功能「${dupEntry.label}」已自动清空。`,
          );
        } else {
          setShortcutNotice(null);
        }
        setDraft((prev) => ({ ...prev, shortcuts: nextShortcuts }));
      } else {
        const currentGlobal = resolveGlobalHotkeys(draft.globalHotkeys);
        const dupEntry = GLOBAL_HOTKEY_META.find(
          (m) => m.id !== recording.id && currentGlobal[m.id] === combo,
        );
        const nextGlobal = { ...currentGlobal, [recording.id]: combo };
        if (dupEntry) {
          nextGlobal[dupEntry.id] = '';
          setShortcutNotice(
            `已将全局热键「${formatShortcutLabel(combo)}」改绑，原功能「${dupEntry.label}」已清空。`,
          );
        } else {
          setShortcutNotice(null);
        }
        setDraft((prev) => ({ ...prev, globalHotkeys: nextGlobal }));
      }
      setRecording(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, draft.shortcuts, draft.globalHotkeys]);

  // Live preview of theme, liquid glass mode, and accent color; revert on cancel
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const applyAll = (
      theme: AppSettings['theme'],
      glass: GlassMode,
      accent: string,
    ) => {
      const resolved: 'light' | 'dark' =
        theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.dataset.glass = glass;
      applyAccentTheme(accent, resolved);
    };

    const previewGlass: GlassMode = draft.glassMode || 'standard';
    applyAll(draft.theme, previewGlass, draft.accentColor);

    const onSystemChange = () => {
      if (draft.theme === 'system') {
        applyAll(draft.theme, previewGlass, draft.accentColor);
      }
    };
    mq.addEventListener('change', onSystemChange);

    return () => {
      mq.removeEventListener('change', onSystemChange);
      if (!savedRef.current) {
        applyAll(
          settings.theme,
          settings.glassMode || 'standard',
          settings.accentColor,
        );
      }
    };
  }, [
    draft.accentColor,
    draft.glassMode,
    draft.theme,
    settings.accentColor,
    settings.glassMode,
    settings.theme,
  ]);

  const handleSave = async () => {
    setValidationError(null);
    setHotkeyConflicts([]);
    if (draft.proxyMode === 'custom') {
      const trimmed = draft.proxyUrl.trim();
      if (!trimmed) {
        setValidationError('已选择「自定义代理」，请填写代理地址。');
        setSearchQuery('');
        setTab('general');
        return;
      }
      if (!/^(https?|socks5h?):\/\/.+/i.test(trimmed)) {
        setValidationError(
          '代理地址须以 http://、https:// 或 socks5:// 开头。',
        );
        setSearchQuery('');
        setTab('general');
        return;
      }
    }
    setSaving(true);
    try {
      const payload: AppSettings = {
        ...draft,
        glassMode: draft.glassMode || 'standard',
        accentColor: normalizeHex(draft.accentColor),
        proxyUrl: draft.proxyUrl.trim(),
        shortcuts: resolveShortcuts(draft.shortcuts),
        globalHotkeysEnabled: Boolean(draft.globalHotkeysEnabled),
        globalHotkeys: resolveGlobalHotkeys(draft.globalHotkeys),
      };
      savedRef.current = true;
      await onSave(payload);
      if (isTauriRuntime() && payload.globalHotkeysEnabled) {
        const res = await api
          .syncGlobalHotkeys(true, payload.globalHotkeys || {})
          .catch(() => ({ registered: [], conflicts: [] }));
        if (res.conflicts.length > 0) {
          savedRef.current = false;
          setHotkeyConflicts(res.conflicts);
          setSearchQuery('');
          setTab('shortcuts');
          return;
        }
      }
      change(options);
      requestClose();
    } catch (e) {
      savedRef.current = false;
      setValidationError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    const freed = await onClearCache();
    setCacheMessage(`已清理压缩包流式缓存，释放 ${formatBytes(freed)}`);
  };

  // Immediate Media Library actions
  const handlePickRootFolder = async () => {
    const picked = await pickDirectoryPath();
    if (picked) {
      setManualPath(picked);
    }
  };

  const handleAddRoot = async () => {
    const p = manualPath.trim();
    if (!p) return;
    setMediaBusy('add');
    try {
      const root = await api.addLibraryRoot(p, manualName.trim() || undefined);
      setManualPath('');
      setManualName('');
      onToast(`已添加媒体目录：${root.name}`, 'success');
      const report = await api.scanLibraryRoot(root.id);
      setScanReports([report]);
      await onRefreshAll();
      onToast(
        `扫描完成：新增 ${report.worksAdded} 部，更新 ${report.worksUpdated} 部（含 ${report.archivesIndexed} 个压缩包）`,
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleScanRoot = async (rootId: number) => {
    setMediaBusy(`scan-${rootId}`);
    try {
      const report = await api.scanLibraryRoot(rootId);
      setScanReports([report]);
      await onRefreshAll();
      onToast(
        `扫描完成：新增 ${report.worksAdded}、更新 ${report.worksUpdated}、索引 ${report.filesIndexed} 个文件`,
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleScanAll = async () => {
    setMediaBusy('scan-all');
    try {
      const reports = await api.scanAllLibraries();
      setScanReports(reports);
      await onRefreshAll();
      const added = reports.reduce((s, r) => s + r.worksAdded, 0);
      const updated = reports.reduce((s, r) => s + r.worksUpdated, 0);
      onToast(`全部扫描完成：新增 ${added} 部，更新 ${updated} 部`, 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleRemoveRoot = async (root: LibraryRoot) => {
    setMediaBusy(`del-${root.id}`);
    try {
      await api.removeLibraryRoot(root.id);
      await onRefreshAll();
      onToast(`已移除目录：${root.name}`, 'info');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleToggleMetadataFetch = async () => {
    setMediaBusy('fetch');
    try {
      if (metadataProgress?.running) {
        await onCancelMetadataFetch();
      } else {
        await onStartMetadataFetch();
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const normalizedDraftAccent = normalizeHex(draft.accentColor);
  const currentGlassMode: GlassMode = draft.glassMode || 'standard';
  const effectiveShortcuts = resolveShortcuts(draft.shortcuts);
  const effectiveGlobalHotkeys = resolveGlobalHotkeys(draft.globalHotkeys);
  const shortcutGroups: ShortcutMetaItem['group'][] = [
    'playback',
    'audio',
    'ui',
    'asmr',
  ];

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;
  const matches = useMemo(
    () => (terms: string[]) => {
      if (!trimmedQuery) return true;
      return terms.some((t) => t.toLowerCase().includes(trimmedQuery));
    },
    [trimmedQuery],
  );

  // Reusable row renderers for both tab view and live search view
  const renderLocaleRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <label htmlFor="setting-locale" className="settings-row-label">
          DLsite 元数据语言
        </label>
      </div>
      <div className="settings-row-control">
        <select
          id="setting-locale"
          className="select-control"
          value={draft.dlsiteLocale}
          onChange={(e) =>
            setDraft({
              ...draft,
              dlsiteLocale: e.target.value as AppSettings['dlsiteLocale'],
            })
          }
        >
          <option value="zh_CN">简体中文 (zh_CN)</option>
          <option value="zh_TW">繁體中文 (zh_TW)</option>
          <option value="ja_JP">日本語 (ja_JP)</option>
          <option value="en_US">English (en_US)</option>
        </select>
      </div>
    </div>
  );

  const renderDelayRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <label htmlFor="setting-delay" className="settings-row-label">
          补全信息请求间隔 (毫秒)
        </label>
      </div>
      <div className="settings-row-control">
        <input
          id="setting-delay"
          type="number"
          min={200}
          max={10000}
          step={100}
          className="text-input settings-number-input"
          value={draft.scrapeDelayMs}
          onChange={(e) =>
            setDraft({
              ...draft,
              scrapeDelayMs: Number(e.target.value) || 800,
            })
          }
        />
      </div>
    </div>
  );

  const renderProxyModeRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <label htmlFor="setting-proxy-mode" className="settings-row-label">
          网络代理模式
        </label>
        <div className="settings-row-desc">
          同时应用于后端请求及 DLsite 登录 / Play 窗口，保存后重开窗口生效。
        </div>
      </div>
      <div className="settings-row-control">
        <select
          id="setting-proxy-mode"
          className="select-control"
          value={draft.proxyMode}
          onChange={(e) => {
            setValidationError(null);
            setDraft({
              ...draft,
              proxyMode: e.target.value as ProxyMode,
            });
          }}
        >
          <option value="system">跟随系统代理</option>
          <option value="direct">不使用代理（直连）</option>
          <option value="custom">自定义代理地址</option>
        </select>
      </div>
    </div>
  );

  const renderProxyUrlRow = () => (
    <div className="settings-row stacked">
      <div className="settings-row-info">
        <label htmlFor="setting-proxy" className="settings-row-label">
          自定义代理地址
        </label>
      </div>
      <div className="settings-row-control full">
        <input
          id="setting-proxy"
          type="text"
          className="text-input"
          style={{ width: '100%' }}
          placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
          value={draft.proxyUrl}
          onChange={(e) => {
            setValidationError(null);
            setDraft({ ...draft, proxyUrl: e.target.value });
          }}
        />
      </div>
    </div>
  );

  const renderThemeRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">主题</span>
      </div>
      <div className="settings-row-control">
        <div className="segmented-control" role="radiogroup" aria-label="主题">
          {THEME_MODES.map(({ value, label, Icon }) => {
            const active = draft.theme === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                className={`segment-btn ${active ? 'active' : ''}`}
                onClick={() => setDraft({ ...draft, theme: value })}
              >
                <Icon size={13} />
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderLayout = () => (
    <>
      {(
        [
          [
            'density',
            '封面密度',
            [
              ['large', '大封面'],
              ['standard', '标准'],
              ['compact', '紧凑'],
            ],
          ],
          [
            'dock',
            '播放栏',
            [
              ['fixed', '固定播放栏'],
              ['capsule', '悬浮胶囊'],
            ],
          ],
          [
            'showCode',
            '作品号',
            [
              [false, '悬停显示'],
              [true, '始终显示'],
            ],
          ],
          [
            'oled',
            '深色背景',
            [
              [false, '深灰'],
              [true, '纯黑'],
            ],
          ],
        ] as const
      ).map(([key, label, choices]) => (
        <div className="settings-row" key={key}>
          <span className="settings-row-label">{label}</span>
          <div className="segmented-control" role="group" aria-label={label}>
            {choices.map(([value, name]) => (
              <button
                type="button"
                key={name}
                aria-pressed={options[key] === value}
                className={
                  'segment-btn ' + (options[key] === value ? 'active' : '')
                }
                onClick={() => change({ [key]: value }, true)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );

  const renderGlassRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">液态玻璃质感</span>
      </div>
      <div className="settings-row-control">
        <div
          className="segmented-control"
          role="radiogroup"
          aria-label="液态玻璃质感"
        >
          {GLASS_MODES.map(({ value, label }) => {
            const active = currentGlassMode === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                className={`segment-btn ${active ? 'active' : ''}`}
                onClick={() => setDraft({ ...draft, glassMode: value })}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderAccentPresetsRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">预设配色</span>
      </div>
      <div className="settings-row-control">
        <div
          className="accent-swatches"
          role="radiogroup"
          aria-label="预设配色"
        >
          {ACCENT_PRESETS.map((preset) => {
            const selected = normalizedDraftAccent === normalizeHex(preset.hex);
            return (
              <button
                key={preset.hex}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`${preset.name} (${preset.hex})`}
                title={preset.name}
                className={`accent-swatch ${selected ? 'active' : ''}`}
                style={{ backgroundColor: preset.hex }}
                onClick={() => setDraft({ ...draft, accentColor: preset.hex })}
              >
                {selected && (
                  <Check
                    size={13}
                    strokeWidth={3}
                    color={preset.hex === '#e59300' ? '#111113' : '#ffffff'}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderAccentCustomRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <label htmlFor="setting-accent-color" className="settings-row-label">
          强调色
        </label>
      </div>
      <div className="settings-row-control">
        <div className="accent-picker-row">
          <label className="accent-custom-input" title="自定义任意颜色">
            <input
              id="setting-accent-color"
              type="color"
              value={normalizedDraftAccent}
              onChange={(e) =>
                setDraft({ ...draft, accentColor: e.target.value })
              }
            />
            <span className="accent-hex">
              {normalizedDraftAccent.toUpperCase()}
            </span>
          </label>
          {normalizedDraftAccent !== DEFAULT_ACCENT_COLOR && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                setDraft({ ...draft, accentColor: DEFAULT_ACCENT_COLOR })
              }
            >
              <RotateCcw size={12} />
              恢复默认
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const renderDownloadDirRow = () => (
    <div className="settings-row stacked">
      <div className="settings-row-info">
        <label htmlFor="setting-download-dir" className="settings-row-label">
          DLsite 已购默认下载目录
        </label>
      </div>
      <div
        className="settings-row-control full"
        style={{ display: 'flex', gap: '8px' }}
      >
        <input
          id="setting-download-dir"
          type="text"
          className="text-input"
          style={{ flex: 1 }}
          placeholder="留空则优先使用首个媒体库目录，或在下载时弹窗选择"
          value={draft.downloadDir || ''}
          onChange={(e) => setDraft({ ...draft, downloadDir: e.target.value })}
        />
        {isTauriRuntime() && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const picked = await pickDirectoryPath();
              if (picked) {
                setDraft({ ...draft, downloadDir: picked });
              }
            }}
          >
            <FolderOpen size={14} />
            浏览
          </button>
        )}
      </div>
    </div>
  );

  const renderAutoFetchRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">自动获取 DLsite 资料</span>
      </div>
      <div className="settings-row-control">
        <button
          id="setting-auto-scrape"
          type="button"
          role="switch"
          aria-checked={draft.autoScrapeOnScan}
          aria-label="自动获取 DLsite 资料"
          className={`apple-switch ${draft.autoScrapeOnScan ? 'checked' : ''}`}
          onClick={() =>
            setDraft((prev) => ({
              ...prev,
              autoScrapeOnScan: !prev.autoScrapeOnScan,
            }))
          }
        >
          <span className="apple-switch-thumb" />
        </button>
      </div>
    </div>
  );

  const fetchPct =
    metadataProgress && metadataProgress.total > 0
      ? Math.min(
          100,
          Math.round(
            (metadataProgress.completed / metadataProgress.total) * 100,
          ),
        )
      : 0;

  const renderManualFetchRow = () => (
    <div className="settings-row">
      <div className="settings-row-info" style={{ flex: 1, minWidth: 0 }}>
        <span className="settings-row-label">手动获取</span>
        <div className="fetch-progress-meta">
          {metadataProgress?.running ? (
            <span>
              正在获取 {metadataProgress.completed}/{metadataProgress.total}
              {metadataProgress.currentCode
                ? ` · ${metadataProgress.currentCode}`
                : ''}
            </span>
          ) : metadataProgress ? (
            <span>
              待补全 {metadataProgress.unfetchedRemaining} / 共{' '}
              {metadataProgress.totalEligible} 部
            </span>
          ) : (
            <span>待检查</span>
          )}
        </div>
        {metadataProgress?.running && (
          <div
            className="fetch-progress-bar"
            role="progressbar"
            aria-valuenow={fetchPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="fetch-progress-fill"
              style={{ width: `${fetchPct}%` }}
            />
          </div>
        )}
      </div>
      <div className="settings-row-control">
        <button
          id="btn-metadata-fetch-toggle"
          type="button"
          className={`btn btn-sm ${metadataProgress?.running ? 'btn-danger' : 'btn-primary'}`}
          disabled={mediaBusy === 'fetch'}
          onClick={handleToggleMetadataFetch}
        >
          {metadataProgress?.running ? (
            <>
              <Square size={12} fill="currentColor" />
              停止
            </>
          ) : (
            <>
              <CloudDownload size={13} />
              获取 DLsite 资料
            </>
          )}
        </button>
      </div>
    </div>
  );

  const renderRootsSection = () => (
    <>
      <div className="settings-row stacked">
        <div
          style={{
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            width: '100%',
          }}
        >
          <input
            id="input-library-path"
            type="text"
            className="text-input"
            style={{ flex: 2, minWidth: '200px' }}
            placeholder="输入或选择本地作品根目录路径..."
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <input
            type="text"
            className="text-input"
            style={{ flex: 1, minWidth: '120px' }}
            placeholder="显示名称（可选）"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
          />
          {isTauriRuntime() && (
            <button
              type="button"
              className="btn"
              onClick={handlePickRootFolder}
            >
              <FolderOpen size={14} />
              浏览
            </button>
          )}
          <button
            id="btn-add-library-root"
            type="button"
            className="btn btn-primary"
            disabled={mediaBusy !== null || !manualPath.trim()}
            onClick={handleAddRoot}
          >
            <FolderPlus size={14} />
            {mediaBusy === 'add' ? '扫描中...' : '添加并扫描'}
          </button>
        </div>
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <span className="settings-row-label">
            已关联目录 ({roots.length})
          </span>
        </div>
        <div className="settings-row-control">
          <button
            type="button"
            className="btn btn-sm"
            disabled={mediaBusy !== null || roots.length === 0}
            onClick={handleScanAll}
          >
            <RefreshCw
              size={13}
              className={mediaBusy === 'scan-all' ? 'spin' : undefined}
            />
            {mediaBusy === 'scan-all' ? '正在扫描...' : '全部重新扫描'}
          </button>
        </div>
      </div>

      <div className="settings-row stacked">
        {roots.length === 0 ? (
          <div className="settings-row-desc" style={{ padding: '6px 0' }}>
            尚未添加任何本地媒体目录，请在上方添加文件夹。
          </div>
        ) : (
          <div className="settings-root-list">
            {roots.map((r) => (
              <div key={r.id} className="settings-root-item">
                <div className="settings-root-meta">
                  <div className="settings-row-label">
                    {r.name} <span className="nav-count">{r.workCount} 部</span>
                  </div>
                  <div className="settings-root-path">{r.path}</div>
                </div>
                <div className="settings-root-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={mediaBusy !== null}
                    onClick={() => handleScanRoot(r.id)}
                  >
                    <RefreshCw
                      size={12}
                      className={
                        mediaBusy === `scan-${r.id}` ? 'spin' : undefined
                      }
                    />
                    {mediaBusy === `scan-${r.id}` ? '扫描中...' : '扫描'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-icon sm"
                    title="移除此目录（不会删除硬盘原文件）"
                    aria-label={`移除目录 ${r.name}`}
                    disabled={mediaBusy !== null}
                    onClick={() => handleRemoveRoot(r)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {scanReports.length > 0 && (
          <div className="settings-scan-notice">
            {scanReports.map((rep) => (
              <div key={rep.rootId}>
                目录 <code>{rep.rootPath}</code>：新增{' '}
                <strong>{rep.worksAdded}</strong> 部 · 更新{' '}
                <strong>{rep.worksUpdated}</strong> 部 · 索引{' '}
                <strong>{rep.filesIndexed}</strong> 个文件（含{' '}
                <strong>{rep.archivesIndexed}</strong> 个免解压归档）
                {rep.errors.length > 0 && (
                  <div style={{ color: 'var(--danger)', marginTop: '4px' }}>
                    {rep.errors.slice(0, 3).join('；')}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );

  const renderCacheLimitRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <label htmlFor="setting-cache" className="settings-row-label">
          缓存上限 (MB)
        </label>
      </div>
      <div className="settings-row-control">
        <input
          id="setting-cache"
          type="number"
          min={64}
          max={10240}
          step={64}
          className="text-input settings-number-input"
          value={draft.cacheMaxMb}
          onChange={(e) =>
            setDraft({
              ...draft,
              cacheMaxMb: Number(e.target.value) || 512,
            })
          }
        />
      </div>
    </div>
  );

  const renderCacheClearRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <div
          className="settings-row-label"
          style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
        >
          <HardDrive size={15} />
          ZIP Deflate / 7z 临时缓存
        </div>
        {cacheMessage && (
          <div className="settings-row-desc">{cacheMessage}</div>
        )}
      </div>
      <div className="settings-row-control">
        <button type="button" className="btn btn-sm" onClick={handleClear}>
          <Trash2 size={13} />
          清理缓存
        </button>
      </div>
    </div>
  );

  const renderShortcutRow = (
    scope: 'app' | 'global',
    id: ShortcutActionId | GlobalHotkeyActionId,
    label: string,
    desc: string,
    combo: string,
    disabled = false,
  ) => {
    const isRec = recording?.scope === scope && recording.id === id;
    return (
      <div
        key={`${scope}-${id}`}
        className={`settings-row ${disabled ? 'dimmed' : ''}`}
      >
        <div className="settings-row-info">
          <div className="settings-row-label">{label}</div>
          <div className="settings-row-desc">{desc}</div>
        </div>
        <div className="settings-row-control">
          <div className="shortcut-controls">
            <button
              type="button"
              disabled={disabled}
              className={`shortcut-keycap ${isRec ? 'recording' : ''} ${!combo ? 'empty' : ''}`}
              onClick={() =>
                setRecording(
                  isRec
                    ? null
                    : scope === 'app'
                      ? { scope: 'app', id: id as ShortcutActionId }
                      : { scope: 'global', id: id as GlobalHotkeyActionId },
                )
              }
            >
              {isRec ? '请按键...' : formatShortcutLabel(combo)}
            </button>
            {combo && (
              <button
                type="button"
                disabled={disabled}
                className="shortcut-clear-btn"
                title="清空绑定"
                aria-label={`清空 ${label}`}
                onClick={() => {
                  if (scope === 'app') {
                    setDraft((prev) => ({
                      ...prev,
                      shortcuts: {
                        ...resolveShortcuts(prev.shortcuts),
                        [id]: '',
                      },
                    }));
                  } else {
                    setDraft((prev) => ({
                      ...prev,
                      globalHotkeys: {
                        ...resolveGlobalHotkeys(prev.globalHotkeys),
                        [id]: '',
                      },
                    }));
                  }
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderGlobalHotkeysToggleRow = () => (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">启用 Windows 后台全局热键</span>
        <div className="settings-row-desc">
          最小化或切到其他窗口也能切歌暂停
        </div>
      </div>
      <div className="settings-row-control">
        <button
          id="setting-global-hotkeys-enabled"
          type="button"
          role="switch"
          aria-checked={Boolean(draft.globalHotkeysEnabled)}
          aria-label="启用 Windows 后台全局热键"
          className={`apple-switch ${draft.globalHotkeysEnabled ? 'checked' : ''}`}
          onClick={() =>
            setDraft((prev) => ({
              ...prev,
              globalHotkeysEnabled: !prev.globalHotkeysEnabled,
            }))
          }
        >
          <span className="apple-switch-thumb" />
        </button>
      </div>
    </div>
  );

  // Build visible groups for either active tab or cross-tab live search
  const renderTabContent = () => {
    if (isSearching) {
      const groups: { key: string; title: string; rows: React.ReactNode[] }[] =
        [];

      const generalDlsiteRows: React.ReactNode[] = [];
      if (matches(['dlsite', '元数据', '语言', 'locale', '常规'])) {
        generalDlsiteRows.push(
          <Fragment key="locale">{renderLocaleRow()}</Fragment>,
        );
      }
      if (matches(['补全信息请求间隔', '请求间隔', '毫秒', 'delay', '常规'])) {
        generalDlsiteRows.push(
          <Fragment key="delay">{renderDelayRow()}</Fragment>,
        );
      }
      if (generalDlsiteRows.length > 0) {
        groups.push({
          key: 'g-dlsite',
          title: '常规 · DLsite 资料',
          rows: generalDlsiteRows,
        });
      }

      const proxyRows: React.ReactNode[] = [];
      if (matches(['网络代理', '代理', 'proxy', 'socks5', 'http', '常规'])) {
        proxyRows.push(
          <Fragment key="proxy-mode">{renderProxyModeRow()}</Fragment>,
        );
        if (draft.proxyMode === 'custom') {
          proxyRows.push(
            <Fragment key="proxy-url">{renderProxyUrlRow()}</Fragment>,
          );
        }
      }
      if (proxyRows.length > 0) {
        groups.push({
          key: 'g-proxy',
          title: '常规 · 网络代理',
          rows: proxyRows,
        });
      }

      const appearanceRows: React.ReactNode[] = [];
      if (matches(['主题', '深色', '浅色', '跟随系统', 'theme', '外观'])) {
        appearanceRows.push(
          <Fragment key="theme">{renderThemeRow()}</Fragment>,
        );
      }
      if (matches(['液态玻璃', '玻璃质感', 'glass', '标准', '增强', '外观'])) {
        appearanceRows.push(
          <Fragment key="glass">{renderGlassRow()}</Fragment>,
        );
      }
      if (
        matches([
          '外观',
          '密度',
          '封面',
          '播放栏',
          '悬浮胶囊',
          '作品号',
          '纯黑',
        ])
      )
        appearanceRows.push(<Fragment key="layout">{renderLayout()}</Fragment>);
      if (appearanceRows.length > 0) {
        groups.push({
          key: 'a-mat',
          title: '外观 · 外观与材质',
          rows: appearanceRows,
        });
      }

      const accentRows: React.ReactNode[] = [];
      if (matches(['预设配色', '主题色', '强调色', 'accent', '外观'])) {
        accentRows.push(
          <Fragment key="accent-presets">{renderAccentPresetsRow()}</Fragment>,
        );
        accentRows.push(
          <Fragment key="accent-custom">{renderAccentCustomRow()}</Fragment>,
        );
      }
      if (accentRows.length > 0) {
        groups.push({
          key: 'a-accent',
          title: '外观 · 主题强调色',
          rows: accentRows,
        });
      }

      if (matches(['下载', '默认下载目录', 'dlsite', 'download', '媒体管理'])) {
        groups.push({
          key: 'm-dl',
          title: '媒体管理 · 下载设置',
          rows: [<Fragment key="dl-dir">{renderDownloadDirRow()}</Fragment>],
        });
      }

      const fetchRows: React.ReactNode[] = [];
      if (matches(['自动获取', 'dlsite', '资料', 'auto', '媒体管理'])) {
        fetchRows.push(
          <Fragment key="auto-fetch">{renderAutoFetchRow()}</Fragment>,
        );
      }
      if (
        matches(['手动获取', '获取 dlsite 资料', 'dlsite', '补全', '媒体管理'])
      ) {
        fetchRows.push(
          <Fragment key="manual-fetch">{renderManualFetchRow()}</Fragment>,
        );
      }
      if (fetchRows.length > 0) {
        groups.push({
          key: 'm-fetch',
          title: '媒体管理 · 获取 DLsite 资料',
          rows: fetchRows,
        });
      }

      if (
        matches([
          '关联目录',
          '媒体库',
          '扫描',
          '添加目录',
          'root',
          '媒体管理',
          ...roots.map((r) => `${r.name} ${r.path}`),
        ])
      ) {
        groups.push({
          key: 'm-roots',
          title: '媒体管理 · 关联目录',
          rows: [<Fragment key="roots">{renderRootsSection()}</Fragment>],
        });
      }

      const cacheRows: React.ReactNode[] = [];
      if (matches(['缓存上限', '缓存', 'cache', 'mb', '媒体管理'])) {
        cacheRows.push(
          <Fragment key="cache-limit">{renderCacheLimitRow()}</Fragment>,
        );
      }
      if (
        matches(['zip', 'deflate', '7z', '临时缓存', '清理缓存', '媒体管理'])
      ) {
        cacheRows.push(
          <Fragment key="cache-clear">{renderCacheClearRow()}</Fragment>,
        );
      }
      if (cacheRows.length > 0) {
        groups.push({
          key: 'm-cache',
          title: '媒体管理 · 免解压流式缓存',
          rows: cacheRows,
        });
      }

      const matchedGlobal = GLOBAL_HOTKEY_META.filter((item) =>
        matches([
          item.label,
          item.desc,
          formatShortcutLabel(effectiveGlobalHotkeys[item.id] || ''),
          '全局热键',
          'windows',
          '快捷键',
        ]),
      );
      if (
        matchedGlobal.length > 0 ||
        matches(['全局热键', 'windows', '热键'])
      ) {
        groups.push({
          key: 's-global',
          title: '快捷键与热键 · 全局热键',
          rows: [
            <Fragment key="g-toggle">
              {renderGlobalHotkeysToggleRow()}
            </Fragment>,
            ...(matchedGlobal.length > 0
              ? matchedGlobal
              : GLOBAL_HOTKEY_META
            ).map((item) =>
              renderShortcutRow(
                'global',
                item.id,
                item.label,
                item.desc,
                effectiveGlobalHotkeys[item.id] || '',
                !draft.globalHotkeysEnabled,
              ),
            ),
          ],
        });
      }

      for (const groupKey of shortcutGroups) {
        const items = SHORTCUT_META.filter(
          (m) =>
            m.group === groupKey &&
            matches([
              m.label,
              m.desc,
              SHORTCUT_GROUP_LABELS[groupKey],
              formatShortcutLabel(effectiveShortcuts[m.id] || ''),
              '快捷键',
            ]),
        );
        if (items.length > 0) {
          groups.push({
            key: `s-${groupKey}`,
            title: `快捷键与热键 · ${SHORTCUT_GROUP_LABELS[groupKey]}`,
            rows: items.map((item) =>
              renderShortcutRow(
                'app',
                item.id,
                item.label,
                item.desc,
                effectiveShortcuts[item.id] || '',
              ),
            ),
          });
        }
      }

      if (groups.length === 0) {
        return (
          <div className="settings-empty-search">
            未找到与「{searchQuery}」匹配的设置项
          </div>
        );
      }

      return groups.map((g) => (
        <section key={g.key} className="settings-group">
          <h3 className="settings-group-title">{g.title}</h3>
          <div className="settings-card">{g.rows}</div>
        </section>
      ));
    }

    switch (tab) {
      case 'general':
        return (
          <>
            <section className="settings-group">
              <h3 className="settings-group-title">DLsite 资料</h3>
              <div className="settings-card">
                {renderLocaleRow()}
                {renderDelayRow()}
              </div>
            </section>

            <section className="settings-group">
              <h3 className="settings-group-title">网络代理</h3>
              <div className="settings-card">
                {renderProxyModeRow()}
                {draft.proxyMode === 'custom' && renderProxyUrlRow()}
              </div>
            </section>
          </>
        );

      case 'appearance':
        return (
          <>
            <section className="settings-group">
              <h3 className="settings-group-title">外观与材质</h3>
              <div className="settings-card">
                {renderThemeRow()}
                {renderGlassRow()}
                {renderLayout()}
              </div>
            </section>

            <section className="settings-group">
              <h3 className="settings-group-title">主题强调色</h3>
              <div className="settings-card">
                {renderAccentPresetsRow()}
                {renderAccentCustomRow()}
              </div>
            </section>
          </>
        );

      case 'media':
        return (
          <>
            <section className="settings-group">
              <h3 className="settings-group-title">下载设置</h3>
              <div className="settings-card">{renderDownloadDirRow()}</div>
            </section>

            <section className="settings-group">
              <h3 className="settings-group-title">获取 DLsite 资料</h3>
              <div className="settings-card">
                {renderAutoFetchRow()}
                {renderManualFetchRow()}
              </div>
            </section>

            <section className="settings-group">
              <h3 className="settings-group-title">关联目录</h3>
              <div className="settings-card">{renderRootsSection()}</div>
            </section>

            <section className="settings-group">
              <h3 className="settings-group-title">免解压流式缓存</h3>
              <div className="settings-card">
                {renderCacheLimitRow()}
                {renderCacheClearRow()}
              </div>
            </section>
          </>
        );

      case 'shortcuts':
        return (
          <>
            <div className="shortcuts-top-bar" style={{ marginBottom: '14px' }}>
              <span
                style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}
              >
                点击右侧按键胶囊即可录制新快捷键（按 Esc 取消录制）。
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setRecording(null);
                  setShortcutNotice(null);
                  setHotkeyConflicts([]);
                  setDraft((prev) => ({
                    ...prev,
                    shortcuts: { ...DEFAULT_SHORTCUTS },
                    globalHotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
                  }));
                }}
              >
                <RotateCcw size={13} />
                恢复默认快捷键
              </button>
            </div>

            {shortcutNotice && (
              <div className="shortcut-conflict-banner info">
                {shortcutNotice}
              </div>
            )}

            {hotkeyConflicts.length > 0 && (
              <div className="shortcut-conflict-banner error">
                <div>
                  <strong>部分 Windows 全局热键注册冲突：</strong>
                  <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                    {hotkeyConflicts.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <section className="settings-group">
              <h3 className="settings-group-title">Windows 全局热键</h3>
              <div className="settings-card">
                {renderGlobalHotkeysToggleRow()}
                {GLOBAL_HOTKEY_META.map((item) =>
                  renderShortcutRow(
                    'global',
                    item.id,
                    item.label,
                    item.desc,
                    effectiveGlobalHotkeys[item.id] || '',
                    !draft.globalHotkeysEnabled,
                  ),
                )}
              </div>
            </section>

            {shortcutGroups.map((groupKey) => {
              const items = SHORTCUT_META.filter((m) => m.group === groupKey);
              return (
                <section key={groupKey} className="settings-group">
                  <h3 className="settings-group-title">
                    {SHORTCUT_GROUP_LABELS[groupKey]}
                  </h3>
                  <div className="settings-card">
                    {items.map((item) =>
                      renderShortcutRow(
                        'app',
                        item.id,
                        item.label,
                        item.desc,
                        effectiveShortcuts[item.id] || '',
                      ),
                    )}
                  </div>
                </section>
              );
            })}
          </>
        );
    }
  };

  const showMediaBadge =
    Boolean(metadataProgress?.running) ||
    (metadataProgress?.unfetchedRemaining ?? 0) > 0;

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      tabIndex={-1}
      className={`modal-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={() => requestClose()}
    >
      <div
        className={`settings-modal ${closing ? 'is-closing' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Sidebar */}
        <aside className="settings-sidebar" aria-label="设置分类">
          <div className="settings-search-wrap">
            <Search size={14} className="settings-search-icon" />
            <input
              type="search"
              className="settings-search-input"
              placeholder="搜索设置"
              aria-label="搜索设置"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="settings-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <nav className="settings-nav">
            <div className="settings-nav-section">
              <div className="settings-nav-heading">偏好设置</div>
              <button
                type="button"
                className={`settings-nav-item ${!isSearching && tab === 'general' ? 'active' : ''}`}
                onClick={() => {
                  setRecording(null);
                  setSearchQuery('');
                  setTab('general');
                }}
              >
                <SlidersHorizontal size={15} />
                <span>常规</span>
              </button>
              <button
                type="button"
                className={`settings-nav-item ${!isSearching && tab === 'appearance' ? 'active' : ''}`}
                onClick={() => {
                  setRecording(null);
                  setSearchQuery('');
                  setTab('appearance');
                }}
              >
                <Palette size={15} />
                <span>外观</span>
              </button>
              <button
                type="button"
                className={`settings-nav-item ${!isSearching && tab === 'shortcuts' ? 'active' : ''}`}
                onClick={() => {
                  setSearchQuery('');
                  setTab('shortcuts');
                }}
              >
                <Keyboard size={15} />
                <span>快捷键与热键</span>
              </button>
            </div>

            <div className="settings-nav-section">
              <div className="settings-nav-heading">资料库</div>
              <button
                type="button"
                className={`settings-nav-item ${!isSearching && tab === 'media' ? 'active' : ''}`}
                onClick={() => {
                  setRecording(null);
                  setSearchQuery('');
                  setTab('media');
                }}
              >
                <FolderSync size={15} />
                <span>媒体管理</span>
                {showMediaBadge && (
                  <span className="settings-nav-badge">
                    {metadataProgress?.running ? (
                      <>
                        <Loader2 size={10} className="spin" />
                        {metadataProgress.completed}/{metadataProgress.total}
                      </>
                    ) : (
                      metadataProgress?.unfetchedRemaining
                    )}
                  </span>
                )}
              </button>
            </div>
          </nav>

          <button
            type="button"
            className="settings-account-card"
            onClick={() => requestClose(onNavigateToDlsite)}
          >
            <span
              className={`sidebar-account-avatar ${dlsiteAccount?.loggedIn ? 'on' : ''}`}
            >
              <User size={15} />
            </span>
            <span className="settings-account-info">
              <span className="settings-account-name">
                {dlsiteAccount?.loggedIn && dlsiteAccount.customerId
                  ? dlsiteAccount.customerId
                  : 'DLsite 账号'}
              </span>
              <span className="settings-account-sub">
                {dlsiteAccount?.loggedIn
                  ? `已登录 · ${dlsiteAccount.purchaseCount} 部`
                  : '点击登录'}
              </span>
            </span>
          </button>
        </aside>

        {/* Right Content Pane */}
        <div className="settings-main">
          <div className="settings-main-header">
            <h2 className="settings-main-title">
              {isSearching ? '搜索结果' : TAB_LABELS[tab]}
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon sm"
              aria-label="关闭设置"
              onClick={() => requestClose()}
            >
              <X size={16} />
            </button>
          </div>

          <div className="settings-main-scroll">
            <div
              className="settings-pane-content"
              key={isSearching ? 'search' : tab}
            >
              {renderTabContent()}
            </div>
          </div>

          <div className="settings-footer">
            <div className="settings-footer-error">
              {validationError && <span>{validationError}</span>}
            </div>
            <div className="settings-footer-actions">
              <button
                type="button"
                className="btn"
                onClick={() => requestClose()}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || closing}
                onClick={handleSave}
              >
                {saving ? '保存中...' : '保存设置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
