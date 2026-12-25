export type ShortcutActionId =
  | 'togglePlay'
  | 'prevTrack'
  | 'nextTrack'
  | 'seekBack'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'toggleMute'
  | 'toggleNowPlaying'
  | 'toggleLyricsPanel'
  | 'focusSearch'
  | 'toggleSidebar'
  | 'abPointA'
  | 'abPointB'
  | 'abClear';

export type GlobalHotkeyActionId = 'togglePlay' | 'prevTrack' | 'nextTrack';

export interface ShortcutMetaItem {
  id: ShortcutActionId;
  group: 'playback' | 'audio' | 'ui' | 'asmr';
  label: string;
  desc: string;
}

export interface GlobalHotkeyMetaItem {
  id: GlobalHotkeyActionId;
  label: string;
  desc: string;
}

export const SHORTCUT_GROUP_LABELS: Record<ShortcutMetaItem['group'], string> = {
  playback: '播放控制',
  audio: '进度与音量',
  ui: '界面与导航',
  asmr: 'ASMR 区间循环',
};

export const DEFAULT_SHORTCUTS: Record<ShortcutActionId, string> = {
  togglePlay: 'Space',
  prevTrack: 'Ctrl+ArrowLeft',
  nextTrack: 'Ctrl+ArrowRight',
  seekBack: 'ArrowLeft',
  seekForward: 'ArrowRight',
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  toggleMute: 'KeyM',
  toggleNowPlaying: 'KeyL',
  toggleLyricsPanel: 'KeyC',
  focusSearch: 'Ctrl+KeyK',
  toggleSidebar: 'Ctrl+KeyB',
  abPointA: 'BracketLeft',
  abPointB: 'BracketRight',
  abClear: 'Backslash',
};

export const DEFAULT_GLOBAL_HOTKEYS: Record<GlobalHotkeyActionId, string> = {
  togglePlay: 'Ctrl+Alt+Space',
  prevTrack: 'Ctrl+Alt+ArrowLeft',
  nextTrack: 'Ctrl+Alt+ArrowRight',
};

export const SHORTCUT_META: ShortcutMetaItem[] = [
  { id: 'togglePlay', group: 'playback', label: '播放 / 暂停', desc: '空闲时自动续播最近音声' },
  { id: 'prevTrack', group: 'playback', label: '上一轨', desc: '切换至队列上一首（或重播当前）' },
  { id: 'nextTrack', group: 'playback', label: '下一轨', desc: '切换至队列下一首' },

  { id: 'seekBack', group: 'audio', label: '快退 10 秒', desc: '当前播放位置后退 10 秒' },
  { id: 'seekForward', group: 'audio', label: '快进 10 秒', desc: '当前播放位置前进 10 秒' },
  { id: 'volumeUp', group: 'audio', label: '音量 +5%', desc: '最高支持 150% 增益' },
  { id: 'volumeDown', group: 'audio', label: '音量 -5%', desc: '降低播放音量' },
  { id: 'toggleMute', group: 'audio', label: '静音切换', desc: '一键静音或恢复音量' },

  { id: 'toggleNowPlaying', group: 'ui', label: '展开 / 收起全屏播放页', desc: '进入或退出沉浸式播放界面' },
  { id: 'toggleLyricsPanel', group: 'ui', label: '开关同步字幕面板', desc: '在播放页切换景深字幕与居中封面' },
  { id: 'focusSearch', group: 'ui', label: '快速搜索', desc: '跳转搜索页并聚焦输入框' },
  { id: 'toggleSidebar', group: 'ui', label: '展开 / 收起侧边栏', desc: '切换全宽画廊浏览模式' },

  { id: 'abPointA', group: 'asmr', label: '设 A-B 循环起点 A', desc: '记录当前时间为起点' },
  { id: 'abPointB', group: 'asmr', label: '设 A-B 循环终点 B', desc: '记录当前时间为终点并开始循环' },
  { id: 'abClear', group: 'asmr', label: '清除 A-B 循环', desc: '恢复正常连续播放' },
];

export const GLOBAL_HOTKEY_META: GlobalHotkeyMetaItem[] = [
  { id: 'togglePlay', label: '全局 播放 / 暂停', desc: '最小化或切到其他应用时依然生效' },
  { id: 'prevTrack', label: '全局 上一轨', desc: '后台快速切换上一轨音声' },
  { id: 'nextTrack', label: '全局 下一轨', desc: '后台快速切换下一轨音声' },
];

export function resolveShortcuts(
  saved?: Record<string, string> | null,
): Record<ShortcutActionId, string> {
  const out = { ...DEFAULT_SHORTCUTS };
  if (!saved) return out;
  for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]) {
    if (Object.prototype.hasOwnProperty.call(saved, key)) {
      out[key] = typeof saved[key] === 'string' ? saved[key] : '';
    }
  }
  return out;
}

export function resolveGlobalHotkeys(
  saved?: Record<string, string> | null,
): Record<GlobalHotkeyActionId, string> {
  const out = { ...DEFAULT_GLOBAL_HOTKEYS };
  if (!saved) return out;
  for (const key of Object.keys(
    DEFAULT_GLOBAL_HOTKEYS,
  ) as GlobalHotkeyActionId[]) {
    if (Object.prototype.hasOwnProperty.call(saved, key)) {
      out[key] = typeof saved[key] === 'string' ? saved[key] : '';
    }
  }
  return out;
}

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);

export function eventToShortcutCombo(e: KeyboardEvent): string | null {
  if (!e.code || MODIFIER_CODES.has(e.code)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  parts.push(e.code);
  return parts.join('+');
}

const KEY_LABELS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Del',
  Insert: 'Ins',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  MediaPlayPause: '媒体播放键',
  MediaTrackPrevious: '媒体上一首',
  MediaTrackNext: '媒体下一首',
};

export function formatShortcutLabel(combo: string): string {
  const trimmed = combo.trim();
  if (!trimmed) return '未绑定';
  return trimmed
    .split('+')
    .map((tok) => {
      if (tok === 'Ctrl' || tok === 'Alt' || tok === 'Shift' || tok === 'Meta') {
        return tok;
      }
      if (KEY_LABELS[tok]) return KEY_LABELS[tok];
      if (tok.startsWith('Key') && tok.length === 4) return tok.slice(3);
      if (tok.startsWith('Digit') && tok.length === 6) return tok.slice(5);
      if (tok.startsWith('Numpad')) return `Num${tok.slice(6)}`;
      return tok;
    })
    .join(' + ');
}
