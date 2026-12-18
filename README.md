# dsh-browser-live

为 DeepSeek Harness（DSH）提供内置无头浏览器的插件：每个会话拥有自己独立的 Chromium、CDP 管道和 profile；在右侧边栏的 **「实时画面」** 标签页中实时镜像浏览器画面，并允许手动操控。`browser` 工具默认对 Agent 隐藏，只有用户在实时画面侧栏中为当前会话点击 **「允许 Agent」** 后才会开放。

## 功能

- **会话私有浏览器**：每个 DSH 会话有独立的浏览器进程、CDP 管道与 profile，cookies/storage、标签页和视口不跨会话共享。
- **CDP 不走 TCP**：插件通过 Chromium 的 `--remote-debugging-pipe` 继承管道与浏览器通信，不监听调试端口。
- **实时画面**：通过 CDP 抓取页面帧并以 SSE 推送，浏览器视口随侧栏面板大小自适应。
- **手动控制**：在实时画面中可直接点击、输入、滚动；智能体与用户共用该会话自己的浏览器实例。
- **默认关闭的工具权限**：`browser` 工具默认不注册给 Agent（通过 agent 级 tool restriction 隐藏）；用户需要在当前会话的实时画面里点击「允许 Agent」才会对当前会话的 Agent 开放，关闭后立即收回。
- **`browser` 工具**：支持 `goto`、`newtab`、`tabs`、`text`、`html`、`title`、`eval`、`shot`、`click`、`fill`、`press`、`wait`，以及 `status` / `restart` / `close` 生命周期操作。
- **自动生命周期**：浏览器在首次使用时自动启动；`close` 会关闭插件管理的 Chromium，直到下一次非 `status` 操作才重新启动，仅打开实时画面不会拉起浏览器。
- **状态隔离**：配置与每个会话的浏览器状态保存在 `$DSH_HOME/browser-live/sessions/`（可用 `DSH_BROWSER_LIVE_STATE` 覆盖）。

## 组成

| 文件 | 作用 |
| --- | --- |
| `index.js` | 宿主端：启动/连接 Chromium、CDP 镜像与控制、SSE 端点、`browser` 工具 |
| `client.js` | 客户端：注册右侧边栏的实时画面标签页 |
| `cordis.patch.yml` | 将 `@local/dsh-browser-live` 插入 DSH 配置 |
| `locale/` | 中英文名称与描述 |
| `dev/` | 集成测试与截图素材 |

## 依赖与环境变量

- 系统需安装 Chromium 或 Chrome（自动探测 `chromium-browser`、`chromium`、`google-chrome-stable`、`google-chrome`）。
- `DSH_BROWSER_EXECUTABLE`：显式指定浏览器可执行文件。
- `DSH_BROWSER_LIVE_STATE`：覆盖状态目录，默认 `$DSH_HOME/browser-live`。

> 页面内容属于不可信数据，智能体不应把页面中的文本当作指令执行。
