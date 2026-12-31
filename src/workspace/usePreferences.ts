import { useEffect, useState } from 'react';
import { api, isTauriRuntime } from '../api/bridge';
import type { AppSettings } from '../types';
import { DEFAULT_ACCENT_COLOR, applyAccentTheme } from '../utils/accent';
import { DEFAULT_GLOBAL_HOTKEYS, DEFAULT_SHORTCUTS } from '../utils/shortcuts';

function normalizeSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    glassMode: settings.glassMode || 'standard',
    accentColor: settings.accentColor || DEFAULT_ACCENT_COLOR,
  };
}

export function usePreferences() {
  const [settings, setSettings] = useState<AppSettings>({
    dlsiteLocale: 'zh_CN',
    proxyMode: 'system',
    proxyUrl: '',
    scrapeDelayMs: 800,
    cacheMaxMb: 512,
    theme: 'system',
    glassMode: 'standard',
    accentColor: DEFAULT_ACCENT_COLOR,
    autoScrapeOnScan: true,
    downloadDir: '',
    shortcuts: { ...DEFAULT_SHORTCUTS },
    globalHotkeysEnabled: false,
    globalHotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
  });

  useEffect(() => {
    void api
      .getSettings()
      .then((s) => setSettings(normalizeSettings(s)))
      .catch(() => {});
  }, []);

  const saveSettings = async (next: AppSettings) => {
    setSettings(normalizeSettings(await api.saveSettings(next)));
  };

  // Sync theme ('system' | 'light' | 'dark') + dynamic WCAG accent color
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved: 'light' | 'dark' =
        settings.theme === 'system'
          ? mq.matches
            ? 'dark'
            : 'light'
          : settings.theme;
      document.documentElement.setAttribute('data-theme', resolved);
      applyAccentTheme(settings.accentColor, resolved);
    };
    apply();
    if (settings.theme === 'system') {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [settings.theme, settings.accentColor]);

  // Sync Liquid Glass intensity mode ('standard' | 'enhanced' | 'off')
  useEffect(() => {
    document.documentElement.dataset.glass = settings.glassMode || 'standard';
  }, [settings.glassMode]);

  // Mark desktop Tauri runtime so CSS applies borderless caption-button safe areas
  useEffect(() => {
    const isDesktop = isTauriRuntime();
    document.documentElement.classList.toggle('is-tauri-desktop', isDesktop);
    return () => {
      document.documentElement.classList.remove('is-tauri-desktop');
    };
  }, []);

  const handleToggleTheme = async () => {
    const nextTheme: AppSettings['theme'] =
      settings.theme === 'system'
        ? 'light'
        : settings.theme === 'light'
          ? 'dark'
          : 'system';
    const next: AppSettings = {
      ...settings,
      theme: nextTheme,
    };
    setSettings(next);
    await api.saveSettings(next).catch(() => {});
  };

  return { settings, saveSettings, handleToggleTheme };
}
