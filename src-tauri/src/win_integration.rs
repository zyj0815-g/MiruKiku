use crate::models::{GlobalHotkeySyncResult, TaskbarPlaybackState};
use std::collections::HashMap;

// Win32 modifier constants (mirrored here so parser & unit tests compile cross-platform)
const MOD_ALT_FLAG: u32 = 0x0001;
const MOD_CONTROL_FLAG: u32 = 0x0002;
const MOD_SHIFT_FLAG: u32 = 0x0004;
const MOD_WIN_FLAG: u32 = 0x0008;
const MOD_NOREPEAT_FLAG: u32 = 0x4000;

/// Parse a canonical shortcut combo string (e.g. `"Ctrl+Alt+Space"`, `"Ctrl+Shift+KeyP"`,
/// `"Ctrl+Alt+ArrowLeft"`, `"F8"`, `"MediaPlayPause"`) into `(win32_modifiers, vk_code)`.
pub fn parse_win32_hotkey(combo: &str) -> Option<(u32, u32)> {
    let trimmed = combo.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut modifiers = MOD_NOREPEAT_FLAG;
    let mut key_part: Option<&str> = None;

    for raw_tok in trimmed.split('+') {
        let tok = raw_tok.trim();
        if tok.is_empty() {
            continue;
        }
        match tok.to_ascii_lowercase().as_str() {
            "ctrl" | "control" | "controlleft" | "controlright" => modifiers |= MOD_CONTROL_FLAG,
            "alt" | "option" | "altleft" | "altright" => modifiers |= MOD_ALT_FLAG,
            "shift" | "shiftleft" | "shiftright" => modifiers |= MOD_SHIFT_FLAG,
            "meta" | "win" | "super" | "metaleft" | "metaright" => modifiers |= MOD_WIN_FLAG,
            _ => {
                if key_part.is_some() {
                    return None;
                }
                key_part = Some(tok);
            }
        }
    }

    let key = key_part?;
    let vk = map_key_code_to_vk(key)?;
    Some((modifiers, vk))
}

fn map_key_code_to_vk(code: &str) -> Option<u32> {
    if let Some(letter) = code.strip_prefix("Key") {
        if letter.len() == 1 {
            let ch = letter.as_bytes()[0].to_ascii_uppercase();
            if ch.is_ascii_uppercase() {
                return Some(ch as u32);
            }
        }
    }
    if let Some(digit) = code.strip_prefix("Digit") {
        if digit.len() == 1 {
            let ch = digit.as_bytes()[0];
            if ch.is_ascii_digit() {
                return Some(ch as u32);
            }
        }
    }
    if let Some(fnum) = code.strip_prefix('F') {
        if let Ok(n) = fnum.parse::<u32>() {
            if (1..=24).contains(&n) {
                return Some(0x70 + (n - 1));
            }
        }
    }
    if let Some(num) = code.strip_prefix("Numpad") {
        if num.len() == 1 {
            let ch = num.as_bytes()[0];
            if ch.is_ascii_digit() {
                return Some(0x60 + (ch - b'0') as u32);
            }
        }
        return match num {
            "Multiply" => Some(0x6A),
            "Add" => Some(0x6B),
            "Subtract" => Some(0x6D),
            "Decimal" => Some(0x6E),
            "Divide" => Some(0x6F),
            _ => None,
        };
    }

    match code {
        "Space" => Some(0x20),
        "Enter" => Some(0x0D),
        "Tab" => Some(0x09),
        "Backspace" => Some(0x08),
        "Delete" => Some(0x2E),
        "Insert" => Some(0x2D),
        "Home" => Some(0x24),
        "End" => Some(0x23),
        "PageUp" => Some(0x21),
        "PageDown" => Some(0x22),
        "ArrowLeft" => Some(0x25),
        "ArrowUp" => Some(0x26),
        "ArrowRight" => Some(0x27),
        "ArrowDown" => Some(0x28),
        "Escape" => Some(0x1B),
        "Semicolon" => Some(0xBA),
        "Equal" => Some(0xBB),
        "Comma" => Some(0xBC),
        "Minus" => Some(0xBD),
        "Period" => Some(0xBE),
        "Slash" => Some(0xBF),
        "Backquote" => Some(0xC0),
        "BracketLeft" => Some(0xDB),
        "Backslash" => Some(0xDC),
        "BracketRight" => Some(0xDD),
        "Quote" => Some(0xDE),
        "MediaTrackNext" => Some(0xB0),
        "MediaTrackPrevious" => Some(0xB1),
        "MediaStop" => Some(0xB2),
        "MediaPlayPause" => Some(0xB3),
        other if other.len() == 1 => {
            let ch = other.as_bytes()[0].to_ascii_uppercase();
            if ch.is_ascii_alphanumeric() {
                Some(ch as u32)
            } else {
                None
            }
        }
        _ => None,
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::cell::RefCell;
    use std::sync::{mpsc, OnceLock};
    use tauri::{Emitter, Manager};
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HBITMAP, HDC,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
    };
    use windows::Win32::UI::Shell::{
        DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, TBPF_NOPROGRESS,
        TBPF_NORMAL, TBPF_PAUSED, THBF_DISABLED, THBF_ENABLED, THBN_CLICKED, THB_BITMAP,
        THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON, THUMBBUTTONMASK,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        ChangeWindowMessageFilterEx, CreateIconIndirect, DestroyIcon, RegisterWindowMessageW,
        HICON, ICONINFO, MSGFLT_ALLOW, WM_COMMAND, WM_HOTKEY,
    };

    const SUBCLASS_ID: usize = 0x4D4B_5442; // "MKTB"

    const ID_PREV: u32 = 1001;
    const ID_PLAY_PAUSE: u32 = 1002;
    const ID_NEXT: u32 = 1003;

    const HK_PLAY_PAUSE: i32 = 2001;
    const HK_PREV: i32 = 2002;
    const HK_NEXT: i32 = 2003;

    const DEFAULT_TITLE: &str = "MiruKiku 見聴 — DLsite & 本地媒体库";

    struct ThumbIcons {
        prev: HICON,
        play: HICON,
        pause: HICON,
        next: HICON,
    }

    impl Drop for ThumbIcons {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyIcon(self.prev);
                let _ = DestroyIcon(self.play);
                let _ = DestroyIcon(self.pause);
                let _ = DestroyIcon(self.next);
            }
        }
    }

    #[derive(Clone, Copy)]
    enum GlyphKind {
        Prev,
        Play,
        Pause,
        Next,
    }

    fn glyph_inside(kind: GlyphKind, x: f32, y: f32) -> bool {
        match kind {
            GlyphKind::Play => {
                // Crisp centered play triangle pointing right
                if !(10.5..=23.5).contains(&x) || !(7.5..=24.5).contains(&y) {
                    return false;
                }
                let t = (x - 10.5) / 13.0;
                let half_h = 8.5 * (1.0 - t);
                (y - 16.0).abs() <= half_h
            }
            GlyphKind::Pause => {
                // Two rounded vertical bars
                let in_y = (8.0..=24.0).contains(&y);
                let left = (9.5..=14.0).contains(&x);
                let right = (18.0..=22.5).contains(&x);
                in_y && (left || right)
            }
            GlyphKind::Prev => {
                // Vertical bar on left + left-pointing triangle
                let bar = (8.0..=11.0).contains(&x) && (8.5..=23.5).contains(&y);
                let tri = if (12.0..=23.5).contains(&x) && (8.5..=23.5).contains(&y) {
                    let t = (23.5 - x) / 11.5;
                    let half_h = 7.5 * (1.0 - t);
                    (y - 16.0).abs() <= half_h
                } else {
                    false
                };
                bar || tri
            }
            GlyphKind::Next => {
                // Right-pointing triangle + vertical bar on right
                let tri = if (8.5..=20.0).contains(&x) && (8.5..=23.5).contains(&y) {
                    let t = (x - 8.5) / 11.5;
                    let half_h = 7.5 * (1.0 - t);
                    (y - 16.0).abs() <= half_h
                } else {
                    false
                };
                let bar = (21.0..=24.0).contains(&x) && (8.5..=23.5).contains(&y);
                tri || bar
            }
        }
    }

    fn create_glyph_icon(kind: GlyphKind) -> Result<HICON, windows::core::Error> {
        const SIZE: usize = 32;
        let mut pixels = vec![0u8; SIZE * SIZE * 4]; // BGRA premultiplied

        // Subtle dark halo + crisp white glyph using 4x4 supersampling
        for py in 0..SIZE {
            for px in 0..SIZE {
                let mut fg_hits = 0u32;
                let mut shadow_hits = 0u32;
                for sy in 0..4 {
                    for sx in 0..4 {
                        let fx = px as f32 + (sx as f32 + 0.5) * 0.25;
                        let fy = py as f32 + (sy as f32 + 0.5) * 0.25;
                        if glyph_inside(kind, fx, fy) {
                            fg_hits += 1;
                        }
                        if glyph_inside(kind, fx - 0.8, fy - 0.8)
                            || glyph_inside(kind, fx + 0.8, fy + 0.8)
                            || glyph_inside(kind, fx - 0.8, fy + 0.8)
                            || glyph_inside(kind, fx + 0.8, fy - 0.8)
                        {
                            shadow_hits += 1;
                        }
                    }
                }
                let fg_a = fg_hits as f32 / 16.0;
                let sh_a = (shadow_hits as f32 / 16.0) * 0.55;
                let out_a = fg_a + sh_a * (1.0 - fg_a);
                let out_c = fg_a; // white (255) fg over black (0) shadow
                let idx = (py * SIZE + px) * 4;
                let byte_c = (out_c.clamp(0.0, 1.0) * 255.0).round() as u8;
                let byte_a = (out_a.clamp(0.0, 1.0) * 255.0).round() as u8;
                pixels[idx] = byte_c; // B
                pixels[idx + 1] = byte_c; // G
                pixels[idx + 2] = byte_c; // R
                pixels[idx + 3] = byte_a; // A
            }
        }

        unsafe {
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: SIZE as i32,
                    biHeight: -(SIZE as i32), // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let hbm_color: HBITMAP =
                CreateDIBSection(Some(HDC::default()), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)?;
            if !bits.is_null() {
                std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u8, pixels.len());
            }
            let mask_bytes = vec![0u8; (SIZE / 8) * SIZE];
            let hbm_mask: HBITMAP =
                CreateBitmap(SIZE as i32, SIZE as i32, 1, 1, Some(mask_bytes.as_ptr() as _));
            let icon_info = ICONINFO {
                fIcon: true.into(),
                xHotspot: 0,
                yHotspot: 0,
                hbmMask: hbm_mask,
                hbmColor: hbm_color,
            };
            let icon = CreateIconIndirect(&icon_info);
            let _ = DeleteObject(hbm_color.into());
            let _ = DeleteObject(hbm_mask.into());
            let _ = COLORREF(0);
            icon
        }
    }

    fn copy_tooltip(buf: &mut [u16; 260], text: &str) {
        buf.fill(0);
        let wide: Vec<u16> = text.encode_utf16().take(259).collect();
        buf[..wide.len()].copy_from_slice(&wide);
    }

    fn make_buttons(icons: &ThumbIcons, state: &TaskbarPlaybackState) -> [THUMBBUTTON; 3] {
        let mask: THUMBBUTTONMASK = THB_ICON | THB_TOOLTIP | THB_FLAGS;
        let nav_flags = if state.has_track {
            THBF_ENABLED
        } else {
            THBF_DISABLED
        };

        let mut b_prev = THUMBBUTTON {
            dwMask: mask,
            iId: ID_PREV,
            iBitmap: 0,
            hIcon: icons.prev,
            dwFlags: nav_flags,
            ..Default::default()
        };
        copy_tooltip(&mut b_prev.szTip, "上一轨");

        let play_icon = if state.has_track && state.is_playing {
            icons.pause
        } else {
            icons.play
        };
        let play_tip = if state.has_track && state.is_playing {
            "暂停"
        } else if state.has_track {
            "播放"
        } else {
            "续播最近音声"
        };
        let mut b_play = THUMBBUTTON {
            dwMask: mask,
            iId: ID_PLAY_PAUSE,
            iBitmap: 0,
            hIcon: play_icon,
            dwFlags: THBF_ENABLED,
            ..Default::default()
        };
        copy_tooltip(&mut b_play.szTip, play_tip);

        let mut b_next = THUMBBUTTON {
            dwMask: mask,
            iId: ID_NEXT,
            iBitmap: 0,
            hIcon: icons.next,
            dwFlags: nav_flags,
            ..Default::default()
        };
        copy_tooltip(&mut b_next.szTip, "下一轨");

        let _ = (THB_BITMAP, PWSTR::null());
        [b_prev, b_play, b_next]
    }

    struct MainThreadState {
        app: tauri::AppHandle,
        hwnd: HWND,
        taskbar: Option<ITaskbarList3>,
        icons: Option<ThumbIcons>,
        buttons_added: bool,
        taskbar_msg: u32,
        last_state: TaskbarPlaybackState,
    }

    impl MainThreadState {
        fn ensure_icons(&mut self) -> Option<&ThumbIcons> {
            if self.icons.is_none() {
                if let (Ok(prev), Ok(play), Ok(pause), Ok(next)) = (
                    create_glyph_icon(GlyphKind::Prev),
                    create_glyph_icon(GlyphKind::Play),
                    create_glyph_icon(GlyphKind::Pause),
                    create_glyph_icon(GlyphKind::Next),
                ) {
                    self.icons = Some(ThumbIcons {
                        prev,
                        play,
                        pause,
                        next,
                    });
                }
            }
            self.icons.as_ref()
        }

        fn ensure_taskbar(&mut self) -> Option<ITaskbarList3> {
            if self.taskbar.is_none() {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                    if let Ok(tb) =
                        CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
                    {
                        if tb.HrInit().is_ok() {
                            self.taskbar = Some(tb);
                        }
                    }
                }
            }
            self.taskbar.clone()
        }

        fn apply_state(&mut self, force_add: bool) {
            if force_add {
                self.buttons_added = false;
            }
            let state = self.last_state.clone();
            let Some(tb) = self.ensure_taskbar() else {
                return;
            };
            let Some(icons_ptr) = self.ensure_icons().map(|i| i as *const ThumbIcons) else {
                return;
            };
            let buttons = unsafe { make_buttons(&*icons_ptr, &state) };

            unsafe {
                if !self.buttons_added {
                    if tb.ThumbBarAddButtons(self.hwnd, &buttons).is_ok() {
                        self.buttons_added = true;
                    }
                } else {
                    let _ = tb.ThumbBarUpdateButtons(self.hwnd, &buttons);
                }

                if !state.has_track {
                    let _ = tb.SetProgressState(self.hwnd, TBPF_NOPROGRESS);
                } else {
                    let ratio = state.progress_ratio.clamp(0.0, 1.0);
                    let completed = (ratio * 1000.0).round() as u64;
                    let flags = if state.is_playing {
                        TBPF_NORMAL
                    } else {
                        TBPF_PAUSED
                    };
                    let _ = tb.SetProgressState(self.hwnd, flags);
                    let _ = tb.SetProgressValue(self.hwnd, completed, 1000);
                }
            }

            if let Some(win) = self.app.get_webview_window("main") {
                let title = match state.title.as_deref().filter(|s| !s.trim().is_empty()) {
                    Some(t) => format!("{} — MiruKiku", t.trim()),
                    None => DEFAULT_TITLE.to_string(),
                };
                let _ = win.set_title(&title);
            }
        }
    }

    thread_local! {
        static MAIN_STATE: RefCell<Option<MainThreadState>> = const { RefCell::new(None) };
    }

    static TASKBAR_MSG: OnceLock<u32> = OnceLock::new();

    /// Dispatch native actions outside `subclass_proc` so WebView2 COM calls never hit
    /// `RPC_E_CANTCALLOUT_ININPUTSYNCCALL` during Explorer's input-synchronous `SendMessage`.
    fn emit_native_action_async(app: tauri::AppHandle, action: &'static str) {
        tauri::async_runtime::spawn(async move {
            let res = if let Some(win) = app.get_webview_window("main") {
                win.emit("player:native-action", action)
            } else {
                app.emit("player:native-action", action)
            };
            if let Err(e) = res {
                tracing::warn!(
                    "Failed to emit native player action '{}': {}",
                    action,
                    e
                );
            }
        });
    }

    unsafe extern "system" fn subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid: usize,
        _ref_data: usize,
    ) -> LRESULT {
        let tb_msg = *TASKBAR_MSG.get().unwrap_or(&0);
        if tb_msg != 0 && msg == tb_msg {
            MAIN_STATE.with(|cell| {
                if let Ok(mut guard) = cell.try_borrow_mut() {
                    if let Some(st) = guard.as_mut() {
                        st.apply_state(true);
                    }
                }
            });
            return LRESULT(0);
        }

        if msg == WM_COMMAND {
            let notify = ((wparam.0 >> 16) & 0xFFFF) as u32;
            let cmd_id = (wparam.0 & 0xFFFF) as u32;
            if notify == THBN_CLICKED {
                let action = match cmd_id {
                    ID_PREV => Some("prev"),
                    ID_PLAY_PAUSE => Some("toggle_play"),
                    ID_NEXT => Some("next"),
                    _ => None,
                };
                if let Some(act) = action {
                    let app_opt = MAIN_STATE.with(|cell| {
                        cell.try_borrow()
                            .ok()
                            .and_then(|guard| guard.as_ref().map(|st| st.app.clone()))
                    });
                    if let Some(app) = app_opt {
                        emit_native_action_async(app, act);
                    }
                    return LRESULT(0);
                }
            }
        }

        if msg == WM_HOTKEY {
            let action = match wparam.0 as i32 {
                HK_PLAY_PAUSE => Some("toggle_play"),
                HK_PREV => Some("prev"),
                HK_NEXT => Some("next"),
                _ => None,
            };
            if let Some(act) = action {
                let app_opt = MAIN_STATE.with(|cell| {
                    cell.try_borrow()
                        .ok()
                        .and_then(|guard| guard.as_ref().map(|st| st.app.clone()))
                });
                if let Some(app) = app_opt {
                    emit_native_action_async(app, act);
                }
                return LRESULT(0);
            }
        }

        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    fn get_main_hwnd(app: &tauri::AppHandle) -> Option<HWND> {
        let win = app.get_webview_window("main")?;
        let raw = win.hwnd().ok()?;
        Some(HWND(raw.0))
    }

    pub fn init_main_window(app: &tauri::AppHandle) {
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(hwnd) = get_main_hwnd(&app_clone) else {
                return;
            };
            let msg_name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
            let tb_msg = unsafe { RegisterWindowMessageW(PCWSTR(msg_name.as_ptr())) };
            let _ = TASKBAR_MSG.set(tb_msg);
            unsafe {
                if tb_msg != 0 {
                    let _ = ChangeWindowMessageFilterEx(hwnd, tb_msg, MSGFLT_ALLOW, None);
                }
                let _ = ChangeWindowMessageFilterEx(hwnd, WM_COMMAND, MSGFLT_ALLOW, None);
            }

            MAIN_STATE.with(|cell| {
                let mut guard = cell.borrow_mut();
                if guard.is_some() {
                    return;
                }
                let mut st = MainThreadState {
                    app: app_clone.clone(),
                    hwnd,
                    taskbar: None,
                    icons: None,
                    buttons_added: false,
                    taskbar_msg: tb_msg,
                    last_state: TaskbarPlaybackState::default(),
                };
                unsafe {
                    let _ = SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0);
                }
                st.apply_state(true);
                let _ = st.taskbar_msg;
                *guard = Some(st);
            });
        });
    }

    pub fn update_taskbar_playback(app: &tauri::AppHandle, state: TaskbarPlaybackState) {
        let _ = app.run_on_main_thread(move || {
            MAIN_STATE.with(|cell| {
                if let Ok(mut guard) = cell.try_borrow_mut() {
                    if let Some(st) = guard.as_mut() {
                        st.last_state = state;
                        st.apply_state(false);
                    }
                }
            });
        });
    }

    pub fn sync_global_hotkeys(
        app: &tauri::AppHandle,
        enabled: bool,
        hotkeys: HashMap<String, String>,
    ) -> GlobalHotkeySyncResult {
        let (tx, rx) = mpsc::channel();
        let app_clone = app.clone();
        let dispatched = app.run_on_main_thread(move || {
            let mut result = GlobalHotkeySyncResult::default();
            let Some(hwnd) = get_main_hwnd(&app_clone) else {
                let _ = tx.send(result);
                return;
            };

            unsafe {
                let _ = UnregisterHotKey(Some(hwnd), HK_PLAY_PAUSE);
                let _ = UnregisterHotKey(Some(hwnd), HK_PREV);
                let _ = UnregisterHotKey(Some(hwnd), HK_NEXT);
            }

            if enabled {
                let entries = [
                    ("togglePlay", "播放/暂停", HK_PLAY_PAUSE),
                    ("prevTrack", "上一轨", HK_PREV),
                    ("nextTrack", "下一轨", HK_NEXT),
                ];
                for (key, label, id) in entries {
                    let combo = hotkeys
                        .get(key)
                        .map(|s| s.trim())
                        .unwrap_or_default();
                    if combo.is_empty() {
                        continue;
                    }
                    match parse_win32_hotkey(combo) {
                        Some((mods, vk)) => {
                            let ok = unsafe {
                                RegisterHotKey(
                                    Some(hwnd),
                                    id,
                                    HOT_KEY_MODIFIERS(mods),
                                    vk,
                                )
                                .is_ok()
                            };
                            if ok {
                                result.registered.push(key.to_string());
                            } else {
                                result
                                    .conflicts
                                    .push(format!("{} ({}) 已被系统或其他程序占用", label, combo));
                            }
                        }
                        None => {
                            result
                                .conflicts
                                .push(format!("{} 的热键格式无效：{}", label, combo));
                        }
                    }
                }
            }

            let _ = tx.send(result);
        });

        if dispatched.is_err() {
            return GlobalHotkeySyncResult::default();
        }
        rx.recv_timeout(std::time::Duration::from_secs(3))
            .unwrap_or_default()
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::*;
    pub fn init_main_window(_app: &tauri::AppHandle) {}
    pub fn update_taskbar_playback(_app: &tauri::AppHandle, _state: TaskbarPlaybackState) {}
    pub fn sync_global_hotkeys(
        _app: &tauri::AppHandle,
        _enabled: bool,
        _hotkeys: HashMap<String, String>,
    ) -> GlobalHotkeySyncResult {
        GlobalHotkeySyncResult::default()
    }
}

pub use imp::{init_main_window, sync_global_hotkeys, update_taskbar_playback};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_common_win32_global_hotkeys() {
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+Space"),
            Some((MOD_NOREPEAT_FLAG | MOD_CONTROL_FLAG | MOD_ALT_FLAG, 0x20))
        );
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+ArrowLeft"),
            Some((MOD_NOREPEAT_FLAG | MOD_CONTROL_FLAG | MOD_ALT_FLAG, 0x25))
        );
        assert_eq!(
            parse_win32_hotkey("Ctrl+Shift+KeyP"),
            Some((MOD_NOREPEAT_FLAG | MOD_CONTROL_FLAG | MOD_SHIFT_FLAG, b'P' as u32))
        );
        assert_eq!(
            parse_win32_hotkey("F9"),
            Some((MOD_NOREPEAT_FLAG, 0x78))
        );
        assert_eq!(
            parse_win32_hotkey("MediaPlayPause"),
            Some((MOD_NOREPEAT_FLAG, 0xB3))
        );
        assert_eq!(parse_win32_hotkey(""), None);
        assert_eq!(parse_win32_hotkey("Ctrl+Shift"), None);
    }
}
