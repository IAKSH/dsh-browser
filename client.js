/**
 * Browser live view — sidebar tab.
 *
 * Client half: registers a right-Sidebar page type whose body embeds the
 * existing same-origin /browser-live page for this DSH session. The page owns
 * that session's private CDP mirror, auth, and SSE.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-browser-live',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'browserLive'
    const TAB_ID = '@local/dsh-browser-live'
    const TAB_KIND = 'browser-live'

    const zh = {
      tab: '实时画面',
      guideTitle: '浏览器实时画面',
      guideDescription: '实时查看智能体正在操作的无头浏览器画面',
      frameTitle: '浏览器实时画面',
    }
    const en = {
      tab: 'Live view',
      guideTitle: 'Browser live view',
      guideDescription: "Watch the agent's headless browser in real time",
      frameTitle: 'Browser live view',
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
      const src = '/browser-live?embed=1&v=0.7.1'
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
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply,
    }
  },
})
