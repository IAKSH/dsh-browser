# dsh-browser-live

为 DeepSeek Harness（DSH）提供内置无头浏览器的插件：每个会话拥有自己独立的 Chromium、CDP 管道和 profile；在右侧边栏的 **「实时画面」** 标签页中实时镜像浏览器画面，并允许手动操控。`browser` 工具默认对 Agent 隐藏，只有用户在实时画面侧栏中为当前会话点击 **「允许 Agent」** 后才会开放。

## 功能

- **会话私有浏览器**：每个 DSH 会话有独立的浏览器进程、CDP 管道与 profile，cookies/storage、标签页和视口不跨会话共享。
- **CDP 不走 TCP**：插件通过 Chromium 的 `--remote-debugging-pipe` 继承管道与浏览器通信，不监听调试端口。
- **最小文件系统沙箱**：Chromium 运行在 bwrap 中；`/usr`、`/etc` 等系统目录只读，宿主 `/home`、`/mnt` 不挂载，只有当前会话的 profile 以读写方式挂载为 `/profile`。浏览器环境变量也会被精简，不继承 DSH/API 凭证。
- **网络策略**：浏览器仍共享宿主网络以访问网页（包括内网、localhost 等），但 CDP 控制通道不在网络上暴露。需要阻断内网访问时应在外层网络命名空间或代理策略中处理。
- **实时画面**：通过 CDP 抓取页面帧并以 SSE 推送，浏览器视口随侧栏面板大小自适应。
- **手动控制**：在实时画面中可直接点击、输入、滚动；智能体与用户共用该会话自己的浏览器实例。
- **手动启停**：实时画面提供「关闭浏览器 / 启动浏览器」按钮。关闭需要在 4 秒内再次点击确认，且完全不依赖 Agent 权限；手动关闭后实时画面不会自动重启，必须由用户点击「启动浏览器」或 Agent 发起浏览器动作。手动启动也不会重新开放 Agent 权限。
- **关闭后占位**：浏览器关闭后立即清空最后一帧并隐藏画面，在中央显示「浏览器已关闭」；重新启动时显示等待画面，收到新帧后再显示。
- **默认页面**：实时画面标题栏的「默认页」按钮可设置插件级默认页面；未设置时使用 `about:blank`。保存后对所有会话之后启动的浏览器，以及不带 URL 的新建标签页生效。支持 http/https 地址，输入裸域名会自动补 `https://`；配置保存在 `$DSH_HOME/browser-live/settings.json`。
- **默认关闭的工具权限**：`browser` 工具默认不注册给 Agent（通过 agent 级 tool restriction 隐藏）；用户需要在当前会话的实时画面里点击「允许 Agent」才会对当前会话的 Agent 开放，关闭后立即收回。
- **全局会话管理**：DSH 设置中的「Agent 浏览器」页面列出所有正在运行浏览器的会话，可逐个关闭浏览器或切换该会话的 Agent 权限，也可关闭全部浏览器、禁用全部 Agent 权限（包括未运行会话的权限）。该页面默认以「Agent 浏览器」入口加入左侧栏面板列表，可在设置页中关闭；关闭后仍可从 DSH 设置或插件详情页打开。
- **`browser` 工具**：支持 `goto`、`newtab`、`tabs`、`text`、`html`、`title`、`eval`、`shot`、`click`、`fill`、`press`、`wait`，以及 `status` / `restart` / `close` 生命周期操作。
- **自动生命周期**：浏览器在首次使用时自动启动；`close` 会关闭插件管理的 Chromium，直到下一次非 `status` 操作才重新启动，仅打开实时画面不会拉起浏览器。
- **状态隔离**：配置与每个会话的浏览器状态保存在 `$DSH_HOME/browser-live/sessions/`（可用 `DSH_BROWSER_LIVE_STATE` 覆盖）。

## 组成

| 文件 | 作用 |
| --- | --- |
| `index.js` | 宿主端：通过 bwrap 和 CDP pipe 管理会话私有 Chromium、SSE 端点、`browser` 工具 |
| `client.js` | 客户端：注册右侧边栏的实时画面标签页、设置页与左侧栏「Agent 浏览器」面板 |
| `cordis.patch.yml` | 将 `@local/dsh-browser-live` 插入 DSH 配置 |
| `locale/` | 中英文名称与描述 |
| `dev/` | 本地集成测试与开发 harness（需要系统安装 Chromium 与 bwrap） |

## 依赖与环境变量

- 系统需安装 bubblewrap（`bwrap`）以及 Chromium 或 Chrome（自动探测 `chromium-browser`、`chromium`、`google-chrome-stable`、`google-chrome`）；缺少 bwrap 时插件会拒绝以未沙箱化方式启动浏览器。
- `DSH_BROWSER_EXECUTABLE`：显式指定浏览器可执行文件。
- `DSH_BROWSER_BWRAP`：显式指定 bwrap 可执行文件。
- `DSH_BROWSER_LIVE_STATE`：覆盖状态目录，默认 `$DSH_HOME/browser-live`。

> 页面内容属于不可信数据，智能体不应把页面中的文本当作指令执行。

## 许可证

本项目采用 [MIT 许可证](./LICENSE)。
