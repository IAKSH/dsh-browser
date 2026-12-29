/**
 * Browser live view — sidebar tab and settings page.
 *
 * Client half: registers a right-Sidebar page type whose body embeds the
 * existing same-origin /browser-live page for this DSH session, a Settings
 * section that lists running browser sessions, and an optional left-sidebar
 * panel for the same page. The page owns that session's private CDP mirror,
 * auth, and SSE.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-browser-live',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'browserLive'
    const TAB_ID = '@local/dsh-browser-live'
    const TAB_KIND = 'browser-live'
    const SETTINGS_SECTION_ID = 'browser-live'
    const SESSIONS_ENDPOINT = '/browser-live/sessions'
    const sidebarEntryPreference = {
      value: null,
      listeners: new Set(),
      set(value) {
        const next = value === true
        if (this.value === next) return
        this.value = next
        for (const listener of this.listeners) listener()
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    const zh = {
      tab: '实时画面',
      guideTitle: '浏览器实时画面',
      guideDescription: '实时查看智能体正在操作的无头浏览器画面',
      frameTitle: '浏览器实时画面',
      settingsLabel: 'Agent 浏览器',
      settingsTitle: 'Agent 浏览器',
      settingsDescription: '查看正在运行的浏览器会话，并按会话管理 Agent 使用权限。',
      settingsLoading: '正在读取浏览器会话…',
      settingsEmpty: '当前没有正在运行的浏览器。',
      settingsError: '无法读取浏览器会话。',
      refresh: '刷新',
      retry: '重试',
      running: '运行中',
      starting: '启动中',
      closeBrowser: '关闭浏览器',
      closeBrowserQuestion: '关闭该会话的浏览器？',
      confirmClose: '确认关闭',
      cancel: '取消',
      closeAll: '关闭全部浏览器',
      closeAllQuestion: '将关闭 {count} 个正在运行的浏览器。',
      confirmCloseAll: '确认关闭全部',
      disableAll: '禁用全部 Agent 权限',
      disableAllHint: '禁用所有会话（包括未在运行的会话）的 Agent 浏览器权限。',
      disableAllQuestion: '将禁用所有会话的 Agent 浏览器权限。',
      confirmDisableAll: '确认禁用全部',
      agentAccess: 'Agent 使用权限',
      agentAllowed: '已允许',
      agentDenied: '已禁用',
      sessionUntitled: '未命名会话',
      actionFailed: '操作失败，请重试。',
      closeAllDone: '已关闭 {count} 个浏览器。',
      disableAllDone: '已禁用全部 Agent 权限。',
      browserClosed: '浏览器已关闭。',
      globalTitle: '全局操作',
      sidebarEntryTitle: '在左侧栏显示「Agent 浏览器」',
      sidebarEntryHint: '关闭后左侧栏不再显示入口，仍可在 设置 → Agent 浏览器 中打开本页。',
      sidebarEntryShown: '已显示',
      sidebarEntryHidden: '已隐藏',
      sidebarEntryDone: '已更新左侧栏显示设置。',
    }
    const en = {
      tab: 'Live view',
      guideTitle: 'Browser live view',
      guideDescription: "Watch the agent's headless browser in real time",
      frameTitle: 'Browser live view',
      settingsLabel: 'Agent browser',
      settingsTitle: 'Agent browser',
      settingsDescription: 'Review sessions with a running browser and manage Agent access for each session.',
      settingsLoading: 'Loading browser sessions…',
      settingsEmpty: 'No browser is running.',
      settingsError: 'Could not load browser sessions.',
      refresh: 'Refresh',
      retry: 'Retry',
      running: 'Running',
      starting: 'Starting',
      closeBrowser: 'Close browser',
      closeBrowserQuestion: 'Close this session’s browser?',
      confirmClose: 'Close',
      cancel: 'Cancel',
      closeAll: 'Close all browsers',
      closeAllQuestion: '{count} running browsers will be closed.',
      confirmCloseAll: 'Close all',
      disableAll: 'Disable all Agent access',
      disableAllHint: 'Disables the browser tool for Agent use in every session, including sessions not currently running.',
      disableAllQuestion: 'Agent browser access will be disabled for every session.',
      confirmDisableAll: 'Disable all',
      agentAccess: 'Agent access',
      agentAllowed: 'Allowed',
      agentDenied: 'Disabled',
      sessionUntitled: 'Untitled session',
      actionFailed: 'Something went wrong. Try again.',
      closeAllDone: '{count} browsers closed.',
      disableAllDone: 'All Agent access disabled.',
      browserClosed: 'Browser closed.',
      globalTitle: 'Global actions',
      sidebarEntryTitle: 'Show "Agent browser" in the sidebar',
      sidebarEntryHint: 'When off, the sidebar entry is hidden; open this page from Settings → Agent browser.',
      sidebarEntryShown: 'Shown',
      sidebarEntryHidden: 'Hidden',
      sidebarEntryDone: 'Sidebar visibility updated.',
    }

    function LiveIcon({ size = 16 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
      },
      h('rect', { x: 1.5, y: 2.5, width: 13, height: 11, rx: 2, stroke: 'currentColor', strokeWidth: 1.2 }),
      h('path', { d: 'M1.5 5.75h13', stroke: 'currentColor', strokeWidth: 1.2 }),
      h('circle', { cx: 4, cy: 4.15, r: 0.55, fill: 'currentColor' }),
      h('circle', { cx: 6, cy: 4.15, r: 0.55, fill: 'currentColor' }),
      h('circle', { cx: 8, cy: 9.6, r: 2.1, stroke: 'currentColor', strokeWidth: 1.2 }),
      h('circle', { cx: 8, cy: 9.6, r: 0.8, fill: 'currentColor' }))
    }

    function LiveBody(props) {
      const title = typeof props.t === 'function' ? props.t('frameTitle') : 'Browser live view'
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const src = '/browser-live?embed=1&v=0.11.0'
        + (sessionId === '' ? '' : '&session=' + encodeURIComponent(sessionId))
      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: '1 1 auto',
          width: '100%',
          height: '100%',
          minHeight: 0,
          background: '#000',
        },
      }, h('iframe', {
        src,
        title,
        style: {
          display: 'block',
          flex: '1 1 auto',
          width: '100%',
          height: '100%',
          minHeight: 0,
          border: 0,
          background: '#000',
        },
      }))
    }

    const SETTINGS_CSS = `
.bl-settings { display:flex; flex-direction:column; gap:16px; padding:8px 0 24px; color:var(--dsw-alias-label-primary); font-size:13px; line-height:22px; }
.bl-settings h1 { margin:0; font-size:20px; line-height:28px; font-weight:500; }
.bl-settings h2 { margin:0; font-size:16px; line-height:24px; font-weight:500; }
.bl-settings h3 { margin:0; font-size:14px; line-height:20px; font-weight:500; }
.bl-settings-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
.bl-settings-title { display:flex; flex-direction:column; gap:2px; min-width:0; }
.bl-settings-desc { margin:0; color:var(--dsw-alias-label-secondary); }
.bl-muted { margin:0; color:var(--dsw-alias-label-secondary); }
.bl-btn { box-sizing:border-box; height:30px; padding:0 12px; border:0.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:12px; line-height:18px; cursor:pointer; }
.bl-btn:disabled { opacity:.5; cursor:default; }
@media (hover:hover) { .bl-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); } }
.bl-btn:focus-visible { outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:2px; }
.bl-btn-danger { color:var(--dsw-alias-state-error-primary); }
.bl-panel { display:flex; flex-direction:column; width:100%; height:100%; min-height:0; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); }
.bl-panel-scroll { flex:1; min-width:0; min-height:0; overflow-y:auto; }
.bl-panel-content { max-width:960px; margin:0 auto; padding:28px clamp(20px,4vw,48px) 48px; }
.bl-preference { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px 14px; border:0.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-xl); background:var(--dsw-alias-bg-layer-1); }
.bl-preference-copy { display:flex; flex-direction:column; gap:2px; min-width:0; }
.bl-preference-title { font-size:14px; line-height:20px; font-weight:500; }
.bl-preference-hint { color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.bl-preference .bl-switch { flex:none; }
.bl-session-list { display:flex; flex-direction:column; gap:8px; margin:0; padding:0; list-style:none; }
.bl-session { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px 14px; border:0.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-xl); background:var(--dsw-alias-bg-layer-1); }
.bl-session-main { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1 1 260px; }
.bl-session-title-row { display:flex; align-items:center; gap:8px; min-width:0; }
.bl-session-title { min-width:0; overflow:hidden; font-size:14px; line-height:20px; font-weight:500; text-overflow:ellipsis; white-space:nowrap; }
.bl-status { flex:none; padding:0 7px; border-radius:9px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:11px; line-height:18px; }
.bl-status.is-running { color:var(--dsw-alias-state-success-primary); }
.bl-status.is-starting { color:var(--dsw-alias-state-warn-primary); }
.bl-session-id { overflow:hidden; color:var(--dsw-alias-label-tertiary); font-family:var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-size:12px; line-height:18px; text-overflow:ellipsis; white-space:nowrap; }
.bl-page { min-width:0; overflow:hidden; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; text-overflow:ellipsis; white-space:nowrap; }
.bl-session-actions { display:flex; flex:0 0 auto; flex-direction:column; align-items:flex-end; gap:8px; }
.bl-access { display:flex; align-items:center; gap:8px; }
.bl-access-label { color:var(--dsw-alias-label-secondary); font-size:12px; }
.bl-switch { display:inline-flex; align-items:center; gap:6px; padding:0; border:0; border-radius:4px; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; line-height:18px; cursor:pointer; }
.bl-switch:disabled { opacity:.5; cursor:default; }
.bl-switch:focus-visible { outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:2px; }
.bl-switch-track { position:relative; display:inline-block; flex:none; width:28px; height:16px; border-radius:8px; background:var(--dsw-alias-border-l2); transition:background .15s ease; }
.bl-switch-thumb { position:absolute; top:2px; left:2px; width:12px; height:12px; border-radius:50%; background:var(--dsw-alias-bg-base); transition:transform .15s ease; }
.bl-switch.is-on .bl-switch-track { background:var(--dsw-alias-state-business-primary); }
.bl-switch.is-on .bl-switch-thumb { transform:translateX(12px); }
.bl-switch-text { color:var(--dsw-alias-label-secondary); }
.bl-confirm { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; padding:8px 10px; border-radius:var(--dsw-radius-lg); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.bl-global { display:flex; flex-direction:column; gap:10px; padding-top:16px; border-top:0.5px solid var(--dsw-alias-border-l2); }
.bl-global-head { display:flex; flex-direction:column; gap:2px; }
.bl-global-hint { margin:0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.bl-global-actions { display:flex; flex-wrap:wrap; gap:8px; }
.bl-empty { padding:24px 16px; border:0.5px dashed var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-xl); color:var(--dsw-alias-label-secondary); text-align:center; }
.bl-error { display:flex; align-items:center; gap:8px; color:var(--dsw-alias-state-error-primary); }
.bl-notice { padding:8px 10px; border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-2); font-size:12px; line-height:18px; }
.bl-notice.is-error { color:var(--dsw-alias-state-error-primary); }
@media (max-width: 640px) {
  .bl-session { flex-direction:column; align-items:flex-start; }
  .bl-session-actions { align-items:flex-start; }
  .bl-confirm { justify-content:flex-start; }
  .bl-preference { flex-direction:column; align-items:flex-start; }
}
@media (max-width: 767px) {
  .bl-panel-content { padding:20px 16px 32px; }
}
`

    function requestSessions(body) {
      const init = body === undefined
        ? { method: 'GET', credentials: 'same-origin' }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }
      return fetch(SESSIONS_ENDPOINT, init).then(function (response) {
        return response.json().catch(function () { return {} }).then(function (json) {
          return Object.assign({}, json, {
            ok: response.ok && json !== null && typeof json === 'object' && json.ok !== false,
            status: response.status,
          })
        })
      }).catch(function () {
        return { ok: false, status: 0, error: 'network' }
      })
    }

    function applySettingsResult(result) {
      if (result === null || typeof result !== 'object') return
      const settings = result.settings
      if (settings === null || typeof settings !== 'object') return
      if (typeof settings.sidebarEntry === 'boolean') sidebarEntryPreference.set(settings.sidebarEntry)
    }

    function useSidebarEntry() {
      const [value, setValue] = React.useState(sidebarEntryPreference.value)
      React.useEffect(function () {
        setValue(sidebarEntryPreference.value)
        return sidebarEntryPreference.subscribe(function () {
          setValue(sidebarEntryPreference.value)
        })
      }, [])
      return value
    }

    function BrowserSessionRow(props) {
      const t = props.t
      const session = props.session
      const title = session.title || t('sessionUntitled')
      const anyBusy = props.busy !== ''
      return h('li', { className: 'bl-session' },
        h('div', { className: 'bl-session-main' },
          h('div', { className: 'bl-session-title-row' },
            h('span', { className: 'bl-session-title', title: session.title ? session.title : session.sessionId }, title),
            h('span', { className: 'bl-status ' + (session.status === 'running' ? 'is-running' : 'is-starting') },
              session.status === 'running' ? t('running') : t('starting')),
          ),
          h('span', { className: 'bl-session-id', title: session.sessionId }, session.sessionId),
          session.pageUrl !== '' ? h('div', { className: 'bl-page', title: session.pageUrl }, session.pageUrl) : null,
        ),
        h('div', { className: 'bl-session-actions' },
          h('div', { className: 'bl-access' },
            h('span', { className: 'bl-access-label' }, t('agentAccess')),
            h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': session.agentTool ? 'true' : 'false',
              'aria-label': t('agentAccess'),
              className: 'bl-switch' + (session.agentTool ? ' is-on' : ''),
              disabled: anyBusy,
              onClick: function () { props.onToggleAgent(session) },
            },
            h('span', { className: 'bl-switch-track', 'aria-hidden': 'true' }, h('span', { className: 'bl-switch-thumb' })),
            h('span', { className: 'bl-switch-text' }, session.agentTool ? t('agentAllowed') : t('agentDenied'))),
          ),
          props.confirming
            ? h('div', { className: 'bl-confirm', role: 'group', 'aria-label': t('closeBrowserQuestion') },
                h('span', null, t('closeBrowserQuestion')),
                h('button', {
                  type: 'button',
                  className: 'bl-btn bl-btn-danger',
                  disabled: anyBusy,
                  onClick: function () { props.onConfirmClose(session) },
                }, t('confirmClose')),
                h('button', {
                  type: 'button',
                  className: 'bl-btn',
                  disabled: anyBusy,
                  onClick: props.onCancel,
                }, t('cancel')),
              )
            : h('button', {
                type: 'button',
                className: 'bl-btn bl-btn-danger',
                disabled: anyBusy,
                onClick: function () { props.onAskClose(session) },
              }, t('closeBrowser')),
        ),
      )
    }

    function BrowserSettings(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key }
      const headingTag = props.headingTag === 'h1' ? 'h1' : 'h2'
      const sidebarEntry = useSidebarEntry()
      const [sessions, setSessions] = React.useState([])
      const [loading, setLoading] = React.useState(true)
      const [loadError, setLoadError] = React.useState(false)
      const [busy, setBusy] = React.useState('')
      const [confirming, setConfirming] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const mounted = React.useRef(true)
      const busyRef = React.useRef(false)
      const requestSeq = React.useRef(0)

      React.useEffect(function () {
        mounted.current = true
        return function () { mounted.current = false }
      }, [])

      const refresh = React.useCallback(function () {
        const seq = ++requestSeq.current
        requestSessions().then(function (result) {
          if (!mounted.current || seq !== requestSeq.current) return
          if (!result.ok || !Array.isArray(result.sessions)) {
            setLoadError(true)
            setLoading(false)
            return
          }
          applySettingsResult(result)
          setSessions(result.sessions)
          setLoadError(false)
          setLoading(false)
        })
      }, [])

      React.useEffect(function () {
        refresh()
        const timer = setInterval(refresh, 3000)
        function onFocus() { refresh() }
        window.addEventListener('focus', onFocus)
        return function () {
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [refresh])

      const runAction = React.useCallback(function (key, body, successText, onSuccess) {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(key)
        setNotice(null)
        requestSessions(body).then(function (result) {
          busyRef.current = false
          if (!mounted.current) return
          setBusy('')
          setConfirming(null)
          if (!result.ok) {
            setNotice({ kind: 'error', text: t('actionFailed') })
          } else {
            if (typeof onSuccess === 'function') onSuccess(result)
            setNotice({
              kind: 'done',
              text: typeof successText === 'function' ? successText(result) : successText,
            })
          }
          refresh()
        })
      }, [refresh, t])

      const anyBusy = busy !== ''
      const showList = sessions.length > 0
      const confirmingSession = confirming !== null && confirming !== 'close-all' && confirming !== 'disable-all'
        ? confirming
        : null
      const sidebarEntryOn = sidebarEntry === true

      return h(React.Fragment, null,
        h('style', null, SETTINGS_CSS),
        h('section', { className: 'bl-settings', 'aria-busy': anyBusy ? 'true' : 'false' },
          h('div', { className: 'bl-settings-head' },
            h('div', { className: 'bl-settings-title' },
              h(headingTag, null, t('settingsTitle')),
              h('p', { className: 'bl-settings-desc' }, t('settingsDescription')),
            ),
            h('button', { className: 'bl-btn', type: 'button', onClick: refresh, disabled: anyBusy }, t('refresh')),
          ),
          h('div', { className: 'bl-preference' },
            h('div', { className: 'bl-preference-copy' },
              h('span', { className: 'bl-preference-title' }, t('sidebarEntryTitle')),
              h('span', { className: 'bl-preference-hint' }, t('sidebarEntryHint')),
            ),
            h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': sidebarEntryOn ? 'true' : 'false',
              'aria-label': t('sidebarEntryTitle'),
              className: 'bl-switch' + (sidebarEntryOn ? ' is-on' : ''),
              disabled: anyBusy || sidebarEntry === null,
              onClick: function () {
                const next = !sidebarEntryOn
                runAction(
                  'sidebar-entry',
                  { op: 'set-sidebar-entry', enabled: next },
                  t('sidebarEntryDone'),
                  function () { sidebarEntryPreference.set(next) },
                )
              },
            },
            h('span', { className: 'bl-switch-track', 'aria-hidden': 'true' }, h('span', { className: 'bl-switch-thumb' })),
            h('span', { className: 'bl-switch-text' }, sidebarEntryOn ? t('sidebarEntryShown') : t('sidebarEntryHidden'))),
          ),
          loading && !showList ? h('p', { className: 'bl-muted' }, t('settingsLoading')) : null,
          loadError ? h('div', { className: 'bl-error', role: 'alert' },
            h('span', null, t('settingsError')),
            h('button', { className: 'bl-btn', type: 'button', onClick: refresh }, t('retry')),
          ) : null,
          !loading && !loadError && !showList ? h('div', { className: 'bl-empty' }, t('settingsEmpty')) : null,
          showList ? h('ul', { className: 'bl-session-list' }, sessions.map(function (session) {
            return h(BrowserSessionRow, {
              key: session.sessionId,
              t,
              session,
              busy,
              confirming: confirmingSession === session.sessionId,
              onAskClose: function (target) {
                setNotice(null)
                setConfirming(target.sessionId)
              },
              onCancel: function () { setConfirming(null) },
              onConfirmClose: function (target) {
                runAction(
                  'close-session:' + target.sessionId,
                  { op: 'close-session', sessionId: target.sessionId },
                  t('browserClosed'),
                )
              },
              onToggleAgent: function (target) {
                runAction(
                  'agent-tool:' + target.sessionId,
                  { op: 'set-agent-tool', sessionId: target.sessionId, enabled: !target.agentTool },
                  target.agentTool ? t('agentDenied') : t('agentAllowed'),
                )
              },
            })
          })) : null,
          h('div', { className: 'bl-global' },
            h('div', { className: 'bl-global-head' },
              h('h3', null, t('globalTitle')),
              h('p', { className: 'bl-global-hint' }, t('disableAllHint')),
            ),
            confirming === 'close-all'
              ? h('div', { className: 'bl-confirm', role: 'group', 'aria-label': t('globalTitle') },
                  h('span', null, t('closeAllQuestion', { count: sessions.length })),
                  h('button', {
                    type: 'button',
                    className: 'bl-btn bl-btn-danger',
                    disabled: anyBusy,
                    onClick: function () {
                      runAction('close-all', { op: 'close-all' }, function (result) {
                        return t('closeAllDone', { count: Number(result.closed) || 0 })
                      })
                    },
                  }, t('confirmCloseAll')),
                  h('button', {
                    type: 'button',
                    className: 'bl-btn',
                    disabled: anyBusy,
                    onClick: function () { setConfirming(null) },
                  }, t('cancel')),
                )
              : confirming === 'disable-all'
                ? h('div', { className: 'bl-confirm', role: 'group', 'aria-label': t('globalTitle') },
                    h('span', null, t('disableAllQuestion')),
                    h('button', {
                      type: 'button',
                      className: 'bl-btn bl-btn-danger',
                      disabled: anyBusy,
                      onClick: function () {
                        runAction(
                          'disable-all-agent-tools',
                          { op: 'disable-all-agent-tools' },
                          t('disableAllDone'),
                        )
                      },
                    }, t('confirmDisableAll')),
                    h('button', {
                      type: 'button',
                      className: 'bl-btn',
                      disabled: anyBusy,
                      onClick: function () { setConfirming(null) },
                    }, t('cancel')),
                  )
                : h('div', { className: 'bl-global-actions' },
                    h('button', {
                      type: 'button',
                      className: 'bl-btn bl-btn-danger',
                      disabled: anyBusy || sessions.length === 0,
                      onClick: function () {
                        setNotice(null)
                        setConfirming('close-all')
                      },
                    }, t('closeAll')),
                    h('button', {
                      type: 'button',
                      className: 'bl-btn bl-btn-danger',
                      disabled: anyBusy,
                      onClick: function () {
                        setNotice(null)
                        setConfirming('disable-all')
                      },
                    }, t('disableAll')),
                  ),
          ),
          notice !== null
            ? h('div', {
                className: 'bl-notice' + (notice.kind === 'error' ? ' is-error' : ''),
                role: notice.kind === 'error' ? 'alert' : 'status',
              }, notice.text)
            : null,
        ),
      )
    }

    function BrowserPanel(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key }
      return h('div', { className: 'bl-panel' },
        h('div', { className: 'bl-panel-scroll' },
          h('div', { className: 'bl-panel-content' },
            h(BrowserSettings, { t, headingTag: 'h1' }),
          ),
        ),
      )
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'browser-live: dictionaries')
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        title: () => t('tab'),
        guide: [{
          id: 'live',
          order: 35,
          title: () => t('guideTitle'),
          description: () => t('guideDescription'),
          icon: LiveIcon,
        }],
      }), 'browser-live: sidebar tab type')
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
      }, LiveBody)), 'browser-live: sidebar tab body')
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SETTINGS_SECTION_ID,
        order: 55,
        label: () => t('settingsLabel'),
        locale: NS,
      }, BrowserSettings)), 'browser-live: settings section')
      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SETTINGS_SECTION_ID,
      }, LiveIcon)), 'browser-live: settings icon')
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: SETTINGS_SECTION_ID,
        locale: NS,
      }, BrowserPanel)), 'browser-live: settings panel')

      const sidebarEntryRegistration = { dispose: undefined }
      const syncSidebarEntry = () => {
        if (sidebarEntryPreference.value === true) {
          if (sidebarEntryRegistration.dispose !== undefined) return
          sidebarEntryRegistration.dispose = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: SETTINGS_SECTION_ID,
            order: 40,
            locale: NS,
            label: () => t('settingsLabel'),
          }, LiveIcon))
        } else if (sidebarEntryRegistration.dispose !== undefined) {
          sidebarEntryRegistration.dispose()
          sidebarEntryRegistration.dispose = undefined
        }
      }
      ctx.effect(() => {
        const unsubscribe = sidebarEntryPreference.subscribe(syncSidebarEntry)
        syncSidebarEntry()
        return () => {
          unsubscribe()
          sidebarEntryRegistration.dispose?.()
          sidebarEntryRegistration.dispose = undefined
        }
      }, 'browser-live: sidebar entry')
      ctx.effect(() => {
        let active = true
        const load = function () {
          requestSessions().then(function (result) {
            if (!active) return
            if (result.ok) applySettingsResult(result)
          })
        }
        load()
        const timer = setInterval(load, 10000)
        window.addEventListener('focus', load)
        return () => {
          active = false
          clearInterval(timer)
          window.removeEventListener('focus', load)
        }
      }, 'browser-live: sidebar preference')
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply,
    }
  },
})
