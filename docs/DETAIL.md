# Cua Driver 电脑操作插件

把 Cua Driver 的原生运行时（Rust + 预编译二进制）接进 DSH，让模型通过无障碍接口与原生输入操作本机桌面应用和浏览器。所有工具参数都是驱动自己的 JSON Schema 原样投影，插件不重写任何行为。

## 工具

- **原生 19 个**：`list_apps`、`list_windows`、`launch_app`、`get_window_state`、`click`、`double_click`、`right_click`、`type_text`、`press_key`、`hotkey`、`set_value`、`scroll`、`invoke_menu`、`drag`、`verify_state`、`get_desktop_state`、`zoom`、`set_window_frame`、`bring_to_front`
- **浏览器 6 个**：`get_browser_state`、`browser_prepare`、`browser_navigate`、`browser_click`、`browser_type`、`browser_pointer`
- **自检 1 个**：`cua_status`（权限模式、浏览器策略、provider 槽位、注册工具数）

## 静默三档

| 目标 | 做法 |
|---|---|
| 只读 | `start_minimized: true` 启动后，UIA 树完整可读，窗口从不出现 |
| 写入 | 窗口恢复后用 `set_window_frame` 摆到屏幕外，`element_token` 走 UIA Invoke，无焦点无光标 |
| 可见但不抢前台 | 后台投递（UIA Invoke / PostMessage），截图需要这一档及以上 |

## 已知限制

- 最小化窗口能读不能写（元素点击返回 `window_minimized`）。
- 屏幕外窗口能读写但拍不到图（无合成帧）。
- Chromium / Electron 的页面内容不在 UIA 树里，网页操作必须走 `browser_*`。
- 绑定已有浏览器 profile 会在浏览器里留下可见副作用，并在驱动侧要求 `unrestricted` 权限模式。

## 目录

- `index.js` — Host 半：加载 SDK、按白名单注册工具、会话标签、截图落盘、provider 槽位
- `guidance.js` — 注入系统提示的引导段与逐工具提示
- `cordis.patch.yml` — 插入 `@deepseek-ai/dsh-computer-use`（占槽位）与本插件
