/**
 * Prompt text for the Cua Driver plugin. Kept in its own module so the main file stays readable
 * and so this text can be edited without touching the tool bridge.
 */

export const GUIDANCE = `## Cua Driver: driving this desktop

Pick the least intrusive rung that still gets the job done.

1. **Read, fully invisible.** A window launched with start_minimized: true still returns a complete tree from cua_get_window_state. Reads never need the window on screen.
2. **Write, silent.** A window that is restored but parked off every display accepts element_token actions through UIA Invoke: no focus, no cursor, nothing visible. Minimized windows refuse every click with window_minimized; restore once, then cua_set_window_frame({x:-4000,y:-4000}).
3. **Write, visible but not fronted.** Background delivery works on an on-screen but occluded window (UIA Invoke / PostMessage). Screenshots need this rung or higher: a minimized or off-screen window has no composited frame.

Rules that save turns:

- Address UIA controls by element_token from the latest cua_get_window_state. Do not compute pixel centres for them. Pixels are for canvas, video, WebGL and other custom-drawn surfaces with no accessibility peer.
- Always try the default delivery_mode: "background" first. Escalate to "foreground" only after the driver answers background_unavailable; fronting up front steals the user's focus and is a defect.
- Chromium and Electron page content is not in the UIA tree. Use the cua_browser_* tools there (CDP, ref based, full background on Windows Chrome and Edge). cua_get_browser_state must run first, and every ref dies on navigation or a newer snapshot.
- Refusal to next step: stale_element_token means read the window again; screenshot_context_missing means take cua_get_window_state with a screenshot before pixel or zoom actions; window_minimized means restore, then act; background_unavailable means repeat the same call with foreground; stale_revision means re-read before acting; browser_ref_stale means snapshot the tab again.
- Never front a window just to screenshot it. Prefer cua_browser_* for pages, and remember include_screenshot: false keeps a snapshot's tokens valid while skipping the image.
`

/** One extra line per tool, appended to the driver's own description. */
export const HINTS = {
  click: 'Prefer element_token over x/y: tokens work on minimized, hidden and off-screen windows.',
  double_click: 'Prefer element_token; the pixel form posts two WM_LBUTTONDOWN/UP pairs.',
  right_click: 'Prefer element_token; background right-clicks with modifiers are refused.',
  type_text: 'On Chromium/Electron fields use x/y (renderer focus) or the browser_type tool; UIA value writes are ignored there.',
  press_key: 'Background delivery posts WM_KEYDOWN; use element_token to target a specific control.',
  hotkey: 'Modifier combos on classic Win32 take a brief SetForegroundWindow swap by design.',
  get_window_state: 'Pass include_screenshot:false for cheap re-indexing; tokens survive that read.',
  get_desktop_state: 'Vision only, full display: the fallback when a window has no composited frame.',
  set_window_frame: 'Park a restored window off every display to act on it with no visible effect.',
  get_browser_state: 'Run before any browser_* action; keep target_id and the active tab_id.',
  browser_click: 'Trusted CDP input; stays in the background for Chrome/Edge on Windows.',
}
