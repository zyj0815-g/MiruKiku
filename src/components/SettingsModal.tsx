import {
  Check,
  FolderOpen,
  HardDrive,
  Keyboard,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, isTauriRuntime, pickDirectoryPath } from '../api/bridge';
import type { AppSettings, ProxyMode } from '../types';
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

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void>;
  onClearCache: () => Promise<number>;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  onSave,
  onClearCache,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'general' | 'shortcuts'>('general');
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    accentColor: normalizeHex(settings.accentColor),
    proxyMode: settings.proxyMode || (settings.proxyUrl?.trim() ? 'custom' : 'system'),
    shortcuts: resolveShortcuts(settings.shortcuts),
    globalHotkeysEnabled: Boolean(settings.globalHotkeysEnabled),
    globalHotkeys: resolveGlobalHotkeys(settings.globalHotkeys),
  });
  const [recording, setRecording] = useState<
    | null
    | { scope: 'app'; id: ShortcutActionId }
    | { scope: 'global'; id: GlobalHotkeyActionId }
  >(null);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);
  const [hotkeyConflicts, setHotkeyConflicts] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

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

  // Live preview of theme accent color while editing, revert on cancel
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const resolved: 'light' | 'dark' =
      draft.theme === 'system' ? (mq.matches ? 'dark' : 'light') : draft.theme;
    applyAccentTheme(draft.accentColor, resolved);
    return () => {
      const origResolved: 'light' | 'dark' =
        settings.theme === 'system'
          ? mq.matches
            ? 'dark'
            : 'light'
          : settings.theme;
      applyAccentTheme(settings.accentColor, origResolved);
    };
  }, [draft.accentColor, draft.theme, settings.accentColor, settings.theme]);

  const handleSave = async () => {
    setValidationError(null);
    setHotkeyConflicts([]);
    if (draft.proxyMode === 'custom') {
      const trimmed = draft.proxyUrl.trim();
      if (!trimmed) {
        setValidationError('已选择「自定义代理」，请填写代理地址。');
        setTab('general');
        return;
      }
      if (!/^(https?|socks5h?):\/\/.+/i.test(trimmed)) {
        setValidationError('代理地址须以 http://、https:// 或 socks5:// 开头。');
        setTab('general');
        return;
      }
    }
    setSaving(true);
    try {
      const payload: AppSettings = {
        ...draft,
        accentColor: normalizeHex(draft.accentColor),
        proxyUrl: draft.proxyUrl.trim(),
        shortcuts: resolveShortcuts(draft.shortcuts),
        globalHotkeysEnabled: Boolean(draft.globalHotkeysEnabled),
        globalHotkeys: resolveGlobalHotkeys(draft.globalHotkeys),
      };
      await onSave(payload);
      if (isTauriRuntime() && payload.globalHotkeysEnabled) {
        const res = await api
          .syncGlobalHotkeys(true, payload.globalHotkeys || {})
          .catch(() => ({ registered: [], conflicts: [] }));
        if (res.conflicts.length > 0) {
          setHotkeyConflicts(res.conflicts);
          setTab('shortcuts');
          return;
        }
      }
      onClose();
    } catch (e) {
      setValidationError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    const freed = await onClearCache();
    setCacheMessage(`已清理压缩包流式缓存，释放 ${formatBytes(freed)}`);
  };

  const normalizedDraftAccent = normalizeHex(draft.accentColor);
  const effectiveShortcuts = resolveShortcuts(draft.shortcuts);
  const effectiveGlobalHotkeys = resolveGlobalHotkeys(draft.globalHotkeys);
  const shortcutGroups: ShortcutMetaItem['group'][] = [
    'playback',
    'audio',
    'ui',
    'asmr',
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <h2>偏好设置</h2>
            <div className="segmented-control" role="tablist" aria-label="设置分页">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'general'}
                className={`segment-btn ${tab === 'general' ? 'active' : ''}`}
                onClick={() => {
                  setRecording(null);
                  setTab('general');
                }}
              >
                <SlidersHorizontal size={13} />
                常规与外观
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'shortcuts'}
                className={`segment-btn ${tab === 'shortcuts' ? 'active' : ''}`}
                onClick={() => setTab('shortcuts')}
              >
                <Keyboard size={13} />
                快捷键与热键
              </button>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon sm"
            aria-label="关闭设置"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {tab === 'general' ? (
          <>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="setting-theme">界面外观</label>
              <select
                id="setting-theme"
                className="select-control"
                value={draft.theme}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    theme: e.target.value as 'system' | 'dark' | 'light',
                  })
                }
              >
                <option value="system">跟随系统外观（推荐）</option>
                <option value="light">浅色画布 (Light)</option>
                <option value="dark">纯黑画布 (OLED Dark)</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="setting-locale">DLsite 元数据语言</label>
              <select
                id="setting-locale"
                className="select-control"
                value={draft.dlsiteLocale}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dlsiteLocale: e.target
                      .value as AppSettings['dlsiteLocale'],
                  })
                }
              >
                <option value="zh_CN">简体中文 (zh_CN)</option>
                <option value="zh_TW">繁體中文 (zh_TW)</option>
                <option value="ja_JP">日本語 (ja_JP)</option>
                <option value="en_US">English (en_US)</option>
              </select>
            </div>

            <div className="form-field full">
              <label htmlFor="setting-accent-color">
                主题强调色（自动适配深浅模式 WCAG ≥ 4.5:1 对比度）
              </label>
              <div className="accent-picker-row">
                <div className="accent-swatches" role="radiogroup" aria-label="预设主题色">
                  {ACCENT_PRESETS.map((preset) => {
                    const selected =
                      normalizedDraftAccent === normalizeHex(preset.hex);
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
                        onClick={() =>
                          setDraft({ ...draft, accentColor: preset.hex })
                        }
                      >
                        {selected && (
                          <Check
                            size={13}
                            strokeWidth={3}
                            color={
                              preset.hex === '#e59300' ? '#111113' : '#ffffff'
                            }
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <label className="accent-custom-input" title="自定义任意颜色">
                  <input
                    id="setting-accent-color"
                    type="color"
                    value={normalizedDraftAccent}
                    onChange={(e) =>
                      setDraft({ ...draft, accentColor: e.target.value })
                    }
                  />
                  <span className="accent-hex">{normalizedDraftAccent.toUpperCase()}</span>
                </label>

                {normalizedDraftAccent !== DEFAULT_ACCENT_COLOR && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="恢复默认 Apple 蓝"
                    onClick={() =>
                      setDraft({ ...draft, accentColor: DEFAULT_ACCENT_COLOR })
                    }
                  >
                    <RotateCcw size={12} />
                    默认
                  </button>
                )}
              </div>
            </div>

            <div className="form-field full">
              <label htmlFor="setting-proxy-mode">
                网络代理模式（同时应用于后端请求及 DLsite 登录 / Play 窗口）
              </label>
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
                <option value="system">跟随系统代理（推荐）</option>
                <option value="direct">不使用代理（强制直连）</option>
                <option value="custom">自定义代理地址</option>
              </select>
              <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '4px' }}>
                切换代理模式保存后，若 DLsite 登录或 Play 窗口正处于打开状态，会自动关闭并在下次打开时按新模式启动。
              </div>
            </div>

            {draft.proxyMode === 'custom' && (
              <div className="form-field full">
                <label htmlFor="setting-proxy">
                  自定义 HTTP / SOCKS5 代理地址
                </label>
                <input
                  id="setting-proxy"
                  type="text"
                  className="text-input"
                  placeholder="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                  value={draft.proxyUrl}
                  onChange={(e) => {
                    setValidationError(null);
                    setDraft({ ...draft, proxyUrl: e.target.value });
                  }}
                />
              </div>
            )}

            {validationError && (
              <div
                className="form-field full"
                style={{ fontSize: '12.5px', color: 'var(--danger)' }}
              >
                {validationError}
              </div>
            )}

            <div className="form-field">
              <label htmlFor="setting-delay">批量刮削请求间隔 (毫秒)</label>
              <input
                id="setting-delay"
                type="number"
                min={200}
                max={10000}
                step={100}
                className="text-input"
                value={draft.scrapeDelayMs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    scrapeDelayMs: Number(e.target.value) || 800,
                  })
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor="setting-cache">压缩包流式缓存上限 (MB)</label>
              <input
                id="setting-cache"
                type="number"
                min={64}
                max={10240}
                step={64}
                className="text-input"
                value={draft.cacheMaxMb}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    cacheMaxMb: Number(e.target.value) || 512,
                  })
                }
              />
            </div>

            <div className="form-field full">
              <label htmlFor="setting-download-dir">
                DLsite 已购默认下载目录（下载完成自动加入媒体库并扫描）
              </label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  id="setting-download-dir"
                  type="text"
                  className="text-input"
                  style={{ flex: 1 }}
                  placeholder="留空则优先使用首个媒体库目录，或在下载时弹窗选择"
                  value={draft.downloadDir || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, downloadDir: e.target.value })
                  }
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
          </div>

          <div
            style={{
              padding: '12px 14px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <HardDrive size={18} color="var(--text-secondary)" />
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600 }}>
                  免解压流式缓存 (ZIP Deflate / 7z LRU)
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-tertiary)' }}>
                  {cacheMessage ||
                    '仅在播放压缩音频或大型 7z 归档时按需缓存单文件，超限时自动淘汰。'}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleClear}
            >
              <Trash2 size={13} />
              清理缓存
            </button>
          </div>
          </>
          ) : (
            <div className="shortcuts-panel">
              <div className="shortcuts-top-bar">
                <span style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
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

              {/* Windows System-Wide Global Hotkeys */}
              <div className="shortcut-group-card">
                <div className="shortcut-group-head">
                  <label className="shortcut-global-toggle">
                    <input
                      id="setting-global-hotkeys-enabled"
                      type="checkbox"
                      checked={Boolean(draft.globalHotkeysEnabled)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          globalHotkeysEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>启用 Windows 后台全局热键（最小化/其他窗口也能切歌暂停）</span>
                  </label>
                </div>

                {GLOBAL_HOTKEY_META.map((item) => {
                  const isRec =
                    recording?.scope === 'global' && recording.id === item.id;
                  const combo = effectiveGlobalHotkeys[item.id] || '';
                  return (
                    <div
                      key={item.id}
                      className={`shortcut-row ${!draft.globalHotkeysEnabled ? 'dimmed' : ''}`}
                    >
                      <div className="shortcut-info">
                        <span className="shortcut-label">{item.label}</span>
                        <span className="shortcut-desc">{item.desc}</span>
                      </div>
                      <div className="shortcut-controls">
                        <button
                          type="button"
                          disabled={!draft.globalHotkeysEnabled}
                          className={`shortcut-keycap ${isRec ? 'recording' : ''} ${!combo ? 'empty' : ''}`}
                          onClick={() =>
                            setRecording(
                              isRec ? null : { scope: 'global', id: item.id },
                            )
                          }
                        >
                          {isRec
                            ? '请按键...'
                            : formatShortcutLabel(combo)}
                        </button>
                        {combo && (
                          <button
                            type="button"
                            disabled={!draft.globalHotkeysEnabled}
                            className="shortcut-clear-btn"
                            title="清空绑定"
                            aria-label={`清空 ${item.label}`}
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                globalHotkeys: {
                                  ...resolveGlobalHotkeys(prev.globalHotkeys),
                                  [item.id]: '',
                                },
                              }))
                            }
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Grouped In-App Shortcuts */}
              {shortcutGroups.map((groupKey) => {
                const items = SHORTCUT_META.filter((m) => m.group === groupKey);
                return (
                  <div key={groupKey} className="shortcut-group-card">
                    <div className="shortcut-group-head">
                      {SHORTCUT_GROUP_LABELS[groupKey]}
                    </div>
                    {items.map((item) => {
                      const isRec =
                        recording?.scope === 'app' && recording.id === item.id;
                      const combo = effectiveShortcuts[item.id] || '';
                      return (
                        <div key={item.id} className="shortcut-row">
                          <div className="shortcut-info">
                            <span className="shortcut-label">{item.label}</span>
                            <span className="shortcut-desc">{item.desc}</span>
                          </div>
                          <div className="shortcut-controls">
                            <button
                              type="button"
                              className={`shortcut-keycap ${isRec ? 'recording' : ''} ${!combo ? 'empty' : ''}`}
                              onClick={() =>
                                setRecording(
                                  isRec ? null : { scope: 'app', id: item.id },
                                )
                              }
                            >
                              {isRec
                                ? '请按键...'
                                : formatShortcutLabel(combo)}
                            </button>
                            {combo && (
                              <button
                                type="button"
                                className="shortcut-clear-btn"
                                title="清空绑定"
                                aria-label={`清空 ${item.label}`}
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    shortcuts: {
                                      ...resolveShortcuts(prev.shortcuts),
                                      [item.id]: '',
                                    },
                                  }))
                                }
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
}
