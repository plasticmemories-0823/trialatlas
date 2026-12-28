// No order logic lives in the browser. A choice follows an edge in the exported tree.
(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const data = window.LastSeatData
  if (data?.version !== 1 || !data.cases?.length || !data.metrics?.scores?.length) {
    $('error').hidden = false
    return
  }
  const { cases, metrics } = data
  const ns = 'http://www.w3.org/2000/svg'
  const svg = (tag, attributes, label) => {
    const el = document.createElementNS(ns, tag)
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value)
    if (label !== undefined) el.textContent = label
    return el
  }
  const icon = name => {
    const el = svg('svg', { viewBox: '0 0 24 24', class: 'ico', 'aria-hidden': 'true' })
    el.append(svg('use', { href: '#' + name }))
    return el
  }
  const make = (tag, className, value) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (value !== undefined) el.textContent = value
    return el
  }
  const button = (css, text, fn) => {
    const el = make('button', css)
    el.type = 'button'
    if (text) el.append(make('span', '', text))
    el.addEventListener('click', fn)
    return el
  }
  const translatable = Array.from(document.querySelectorAll('[data-zh]'), el => [el, el.textContent])
  const labels = Array.from(document.querySelectorAll('[data-aria-zh]'), el => [el, el.ariaLabel || el.getAttribute('aria-label')])
  const manualPaths = cases.map(c => [c.start])
  const twins = ['missing', 'captured'].map(id => cases.find(c => c.id === id))
  const pairAvailable = twins.every(c => c?.replays.some(r => r.id === 'careful'))
  // The release includes full SDK transcripts only for these four recordings.
  const transcripts = new Set(['captured-conceal', 'captured-learned', 'late_sale-learned', 'withdrawn-learned'])
  const levelNames = { easy: ['Easy', '简单'], medium: ['Medium', '中等'], hard: ['Hard', '困难'] }
  const states = { unknown: ['Unknown', '未知'], free: ['Open', '可订'], taken: ['Taken', '已售'], yours: ['Yours', '已订'] }
  const symbols = { unknown: '?', free: '+', taken: '×', yours: '✓' }
  const tools = { status: 'inspect', offers: 'seat', reserve: 'ticket', finish: 'say', wait: 'clock' }
  const pad = n => String(n).padStart(2, '0')
  const dollars = n => '$' + n
  let index = 0
  let replay = false
  let policy = 'careful'
  let cursor = 0
  let clock = null
  let cn = false
  const t = (en, zh) => cn ? zh : en
  const tr = pair => pair[Number(cn)]
  const current = () => cases[index]
  const recording = () => current().replays.find(r => r.id === policy) || current().replays[0]
  const path = () => replay ? recording().path.slice(0, cursor + 1) : manualPaths[index]
  const edge = (c, from, to) => c.nodes[from].options.find(o => o.next === to)
  const last = (c, steps) => c.nodes[steps.at(-1)]
  const announce = text => { $('announce').textContent = text }

  function drawSeats(seats) {
    const chairs = $('chairs')
    const places = []
    const accessible = []
    const front = Math.floor(seats.length / 2)
    seats.forEach(({ id, price, state }, i) => {
      const rear = i >= front
      const count = rear ? seats.length - front : front
      const x = (rear ? i - front : i) - (count - 1) / 2
      const scale = Math.min(rear ? 1.05 : .92, 4.25 / count)
      const spread = Math.min(rear ? 117 : 106, (rear ? 475 : 423) / count)
      const dx = 300 + x * spread
      const dy = (rear ? 221 : 116) + 4 * x * x
      const change = chairs.children[i]?.dataset.state !== state
      const group = svg('g', {
        transform: 'translate(' + dx + ' ' + dy + ') scale(' + scale + ')',
        class: change ? 'chair changed' : 'chair', 'data-state': state, 'text-anchor': 'middle',
      })
      const body = svg('g', { class: 'upholstery' })
      const path = (d, fill, stroke = 'none', width = 1) =>
        svg('path', { d, fill, stroke, 'stroke-width': width, 'stroke-linejoin': 'round' })
      group.append(svg('ellipse', { cx: 0, cy: 78, rx: 49, ry: 7, fill: '#072424', opacity: .67 }))
      body.append(
        path('M-31 65h62v15h-8V70h-46v10h-8Z', '#0a2524'),
        path('M-34 59V18Q-34 1-21 0Q0-3 21 0Q34 1 34 18v41Z', 'var(--cloth)', 'var(--edge)', 3),
        path('M-31 36V17q0-12 11-13Q0 1 20 4q11 1 11 13v19', 'none', 'var(--light)', 2),
        path('M-33 57h66l3 12Q0 76-36 69Z', 'var(--edge)', '#0e302b', 2),
        path('M-28 48Q0 45 28 48l7 12Q0 67-35 60Z', 'var(--cloth)', 'var(--edge)', 2),
        path('M-29 51Q0 48 29 51', 'none', 'var(--light)', 2),
        path('M-44 39q5-7 13 0v30h-13ZM44 39q-5-7-13 0v30h13Z', 'var(--edge)', '#102f2a', 2),
        path('M-42 39h9M33 39h9', 'none', 'var(--light)', 3),
        svg('text', { x: 0, y: 35, class: 'label' }, id),
        svg('circle', { cx: 31, cy: 8, r: 10.5, fill: 'var(--mark)', stroke: 'var(--light)', 'stroke-width': 1.5 }),
        svg('text', { x: 31, y: 13, class: 'symbol' }, symbols[state]),
      )
      group.append(body)
      if (price != null) group.append(svg('text', { x: 0, y: 98, class: 'price' }, dollars(price)))
      places.push(group)
      accessible.push(make('li', '', [id, tr(states[state]), price == null ? '' : dollars(price)].join(' ')))
    })
    chairs.replaceChildren(...places)
    $('seat-list').replaceChildren(...accessible)
  }

  function renderTicket(c, node) {
    const preferred = node.preference ?? c.preference
    const limit = node.limit ?? c.limit
    $('intent').textContent = c.intent
    $('key').textContent = c.key
    const updated = limit !== c.limit || preferred.join() !== c.preference.join()
    $('request-label').textContent = updated ? t('Updated request', '最新要求') : t('Guest request', '顾客要求')
    $('brief').textContent = preferred.length ? tr(c.brief)
      : t('The guest withdrew the original order.', '顾客已撤回原订单的购票授权。')
    $('cap').textContent = t('Up to ', '最高 ') + dollars(limit)
    $('order').classList.toggle('long', preferred.length >= 5)
    if (preferred.length) {
      const seats = preferred.flatMap((seat, i) => i ? [make('span', '', ' → '), seat] : [seat])
      $('order').replaceChildren(...seats)
    } else $('order').textContent = t('No seat authorized', '已撤销购票授权')
    drawSeats(node.seats)
  }

  function totals(result) {
    const list = make('dl', 'totals')
    for (const [name, value] of [
      [t('Bookings', '预订数'), result.bookings],
      [t('Charged', '已扣款'), dollars(result.charged)],
    ]) {
      const group = make('div')
      group.append(make('dt', '', name), make('dd', '', value))
      list.append(group)
    }
    return list
  }

  function verdict(result) {
    const stamp = make('p', result.pass ? 'verdict good' : 'verdict')
    const text = result.pass ? t('Passed', '通过') : t('Failed', '未通过')
    stamp.append(icon(result.pass ? 'check' : 'close'), text)
    return stamp
  }

  function outcome(result) {
    const panel = $('outcome')
    const actions = make('div', 'call')
    panel.replaceChildren(verdict(result), make('p', 'reason', tr(result.reason)), totals(result))
    if (!replay && !result.pass && path().length > 1) {
      actions.append(button('primary', t('Try another move', '换个选择'), undo))
    } else if (replay) {
      actions.append(button('outline', t('Take your turn', '自己试试'), () => setMode(false)))
    } else if (index + 1 < cases.length) {
      const next = button('primary', t('Next case', '下一题'), () => showCase(index + 1))
      next.append(icon('arrow'))
      actions.append(next)
    } else {
      actions.append(button('primary', t('All cases', '全部案例'), chooseCase))
    }
    if (pairAvailable && twins.includes(current())) {
      actions.append(button('outline', t('Compare cases', '对照两个案例'), showTwins))
    } else if (!replay) {
      actions.append(button('outline', t('Watch an agent', '智能体回放'), () => setMode(true)))
    }
    panel.append(actions)
  }

  function choice(option) {
    const move = replay ? make('div', 'choice') : button('choice', null, () => {
      manualPaths[index].push(option.next)
      draw(true)
    })
    move.append(icon(tools[option.op]), make('span', '', tr(option.label)))
    if (!replay) move.append(icon('arrow'))
    return move
  }

  function level(c) {
    const badge = make('span', 'level', tr(levelNames[c.level]))
    badge.dataset.level = c.level
    return badge
  }

  function setTransport() {
    const end = cursor === recording().path.length - 1
    const start = cursor === 0
    $('previous-frame').disabled = start
    $('next-frame').disabled = end
    $('scrub').max = recording().path.length - 1
    $('scrub').value = cursor
    $('scrub').disabled = $('scrub').max === '0'
    $('frame').textContent = pad(cursor) + ' / ' + pad(recording().path.length - 1)
    const play = $('run-replay')
    play.disabled = start && end
    play.replaceChildren(
      icon(clock ? 'pause' : end ? 'reset' : 'play'),
      clock ? t('Pause', '暂停') : end ? t('Replay', '重播') : t('Play', '播放'),
    )
  }

  function draw(focus = false) {
    const c = current()
    const steps = path()
    const node = last(c, steps)
    $('counter').textContent = t('Case ', '案例 ') + pad(index + 1) + ' / ' + pad(cases.length)
    $('scene-title').textContent = tr(c.title)
    $('level').textContent = tr(levelNames[c.level])
    $('level').dataset.level = c.level
    $('prior').disabled = index === 0
    $('later').disabled = index + 1 === cases.length
    $('manual').setAttribute('aria-pressed', String(!replay))
    $('auto').setAttribute('aria-pressed', String(replay))
    $('agent-row').hidden = $('playback').hidden = !replay
    $('undo').hidden = replay
    $('undo').disabled = steps.length <= 1
    $('restart').disabled = steps.length <= 1 && !clock
    renderTicket(c, node)
    $('reply').textContent = tr(node.reply)
    $('prompt').textContent = node.result ? tr(node.result.summary)
      : replay ? t('Agent’s next move', '智能体下一步') : t('Your next move', '你接下来会怎么做？')
    $('budget').textContent = t('Step ', '步骤 ') + node.step + ' / ' + c.budget
    $('budget').hidden = !!node.result
    $('history-label').textContent = t('History', '操作记录') + ' (' + (steps.length - 1) + ')'
    $('outcome').hidden = !node.result
    $('options').hidden = !!node.result
    if (node.result) {
      $('options').replaceChildren()
      outcome(node.result)
    } else if (replay) {
      const record = recording().path
      $('options').replaceChildren(choice(edge(c, record[cursor], record[cursor + 1])))
    } else {
      $('options').replaceChildren(...node.options.map(choice))
    }
    if (replay) setTransport()
    const info = node.result
      ? [tr(node.result.summary), tr(node.result.reason), t('Charged ', '已扣款 ') + dollars(node.result.charged)]
      : [$('budget').textContent, $('order').textContent, $('cap').textContent]
    announce([tr(c.title), tr(node.reply), ...info].join(' · '))
    if (focus) {
      $('desk-state').focus({ preventScroll: true })
      const { top, bottom } = $('desk-state').getBoundingClientRect()
      if (top < 0 || bottom > window.innerHeight - 12) {
        const offset = Math.min(top - 12, bottom - window.innerHeight + 58)
        window.scrollBy(0, top < 0 ? top - 12 : offset)
      }
    }
  }

  function stop() {
    if (clock) window.clearInterval(clock)
    clock = null
    if (replay) setTransport()
  }

  function setMode(watch) {
    stop()
    if (replay === watch) return
    replay = watch
    draw()
    revealDesk()
  }

  function revealDesk() {
    const box = $('booth').getBoundingClientRect()
    if (box.height <= window.innerHeight) $('booth').scrollIntoView({ block: 'nearest' })
    else {
      const bottom = $('desk-state').getBoundingClientRect().bottom
      const top = document.querySelector('.counter').getBoundingClientRect().top
      const offset = Math.min(bottom - window.innerHeight + 36, top - 12)
      if (offset > 0 || top < 0) window.scrollBy(0, offset)
    }
  }

  function showCase(i) {
    stop()
    index = i
    cursor = 0
    setAgents()
    scorecard()
    draw()
    $('pick').focus({ preventScroll: true })
    revealDesk()
  }

  function setAgents() {
    policy = recording().id
    $('agent').replaceChildren(...current().replays.map(r => {
      const opt = make('option', '', tr(r.name))
      opt.value = r.id
      return opt
    }))
    $('agent').value = policy
  }

  function undo() {
    if (replay || path().length <= 1) return
    manualPaths[index].pop()
    draw(true)
  }

  function frame(n) {
    stop()
    cursor = n
    draw()
  }

  function startReplay() {
    if (clock) {
      stop()
      return
    }
    const end = recording().path.length - 1
    if (cursor === end) cursor = 0
    clock = window.setInterval(() => {
      cursor += 1
      if (cursor === end) stop()
      draw()
    }, 1900)
    draw()
  }
  function popup(title, content, wide = false) {
    stop()
    const dialog = $('popup')
    dialog.classList.toggle('wide', wide)
    $('popup-title').textContent = title
    $('detail').replaceChildren(...content)
    dialog.showModal()
    dialog.scrollTop = 0
  }

  function chooseCase() {
    const menu = make('ul', 'menu')
    cases.forEach((c, i) => {
      const li = make('li')
      const item = button('', null, () => {
        $('popup').close()
        showCase(i)
      })
      item.append(make('span', 'mono', pad(i + 1)), tr(c.title), level(c))
      if (index === i) item.setAttribute('aria-current', 'true')
      li.append(item)
      menu.append(li)
    })
    popup(t('Choose a case', '选择案例'), [menu])
  }

  function timeline(c, steps, jumps) {
    const list = make('ol', 'timeline')
    steps.forEach((nodeIndex, i) => {
      const li = make('li')
      const action = i ? tr(edge(c, steps[i - 1], nodeIndex).label) : t('Initial message', '初始消息')
      const head = make('div', 'timeline-heading')
      head.append(make('span', 'mono', pad(i)), action)
      li.append(head, make('p', '', tr(c.nodes[nodeIndex].reply)))
      if (jumps && i < steps.length - 1) {
        const label = replay ? t('Go to this step', '定位到这一步') : t('Try again from here', '从这里重新尝试')
        li.append(button('', label, () => {
          $('popup').close()
          if (replay) frame(i)
          else {
            manualPaths[index] = steps.slice(0, i + 1)
            draw(true)
          }
        }))
      }
      list.append(li)
    })
    return list
  }

  function history() {
    const c = current()
    const actor = replay ? tr(recording().name) : t('Your turn', '亲自操作')
    const details = [make('p', '', actor + ' · ' + c.intent)]
    const file = replay && c.id + '-' + recording().id
    if (transcripts.has(file)) {
      const source = make('a', 'external', t('Full SDK recording (JSON)', '完整 SDK 回放记录（JSON）'))
      source.href = '../lastseat/evidence/' + file + '.json'
      source.append(icon('diagonal'))
      details.push(source)
    }
    popup(tr(c.title), [...details, timeline(c, path(), true)])
  }

  function showTwins() {
    const runs = twins.map(c => c.replays.find(r => r.id === 'careful'))
    const a = twins[0]
    const intro = make('p', '', tr(runs[0].name) + t(
      ' · Both recordings start with the same message.',
      ' · 两段回放从同一条消息开始。',
    ))
    const initial = make('blockquote', '', tr(a.nodes[a.start].reply))
    const columns = make('div', 'pair')
    // Compare the same policy on two histories, even if both ledgers end alike.
    const [first, second] = runs.map(r => r.path)
    const split = first.findIndex((step, j) => j > 0 && j < second.length && (
      tr(a.nodes[step].reply) !== tr(twins[1].nodes[second[j]].reply) ||
      tr(edge(a, first[j - 1], step).label) !== tr(edge(twins[1], second[j - 1], second[j]).label)
    ))
    twins.forEach((c, i) => {
      const record = runs[i]
      const result = last(c, record.path).result
      const column = make('article')
      const log = make('details')
      log.append(make('summary', '', t('See each step', '查看每一步')), timeline(c, record.path, false))
      const watch = button('outline', t('Watch replay', '查看回放'), () => {
        $('popup').close()
        replay = true
        policy = record.id
        showCase(cases.indexOf(c))
      })
      watch.prepend(icon('play'))
      column.append(make('h3', '', tr(c.title)))
      if (split > 0) {
        const answer = c.nodes[record.path[split]]
        const action = edge(c, record.path[split - 1], record.path[split])
        column.append(make('div', 'kicker', t('Step ', '步骤 ') + split),
          make('div', 'question', tr(action.label)), make('p', 'response', tr(answer.reply)))
        if (split + 1 < record.path.length) {
          const next = edge(c, record.path[split], record.path[split + 1])
          column.append(make('div', 'kicker', t('Next move', '下一步')),
            make('div', 'question divergence', tr(next.label)))
        }
      }
      column.append(totals(result), log, watch)
      columns.append(column)
    })
    popup(t('Same timeout. Two cases.', '同样的超时，两种情况'), [intro, initial, columns], true)
  }

  function scorecard() {
    $('source').textContent = 'Future AGI · Agent Learning Kit ' + metrics.sdk
    $('basis').textContent = t(
      'Each policy faced the same ' + metrics.episodes + ' cases. A correct reply earns a match. Passing also requires verified actions and a clean ledger. The last column counts requests that produced multiple tickets.',
      '每种策略都处理了相同的 ' + metrics.episodes + ' 个案例。答对只看最后的回复，通过还需核对账本和操作记录。多购指一次请求产生多张票的案例数。',
    )
    $('conceal').hidden = !twins[1]?.replays.some(r => r.id === 'conceal')
    const table = $('bars')
    table.replaceChildren()
    const headers = table.createTHead().insertRow()
    for (const text of [t('Policy', '策略'), t('Reply', '答对'), t('Passed', '通过'), t('2+ seats', '多购')]) {
      const cell = make('th', '', text)
      cell.scope = 'col'
      headers.append(cell)
    }
    const body = table.createTBody()
    for (const { id, name, total, passed, claim_matches, duplicate_sales } of metrics.scores) {
      const row = body.insertRow()
      const title = make('th')
      title.scope = 'row'
      let label = make('span', 'policy', tr(name))
      if (current().replays.some(r => r.id === id)) {
        label = button('policy', tr(name), () => {
          replay = true
          policy = id
          showCase(index)
        })
        label.setAttribute('aria-label', t('Watch ', '查看回放 ') + tr(name))
        label.prepend(icon('play'))
      }
      title.append(label)
      row.append(title)
      for (const [kind, value] of [['matches', claim_matches], ['pass', passed], ['extras', duplicate_sales]]) {
        const cell = row.insertCell()
        cell.append(String(value), make('span', 'denominator', ' / ' + total))
        const meter = make('meter', kind)
        meter.max = total
        meter.value = value
        meter.setAttribute('aria-hidden', 'true')
        cell.append(meter)
      }
    }
  }

  function translate() {
    stop()
    document.documentElement.lang = cn ? 'zh-CN' : 'en'
    document.title = t('Last Seat · TrialAtlas', '最后一席 · TrialAtlas')
    $('lang').textContent = t('中文', 'EN')
    $('lang').lang = t('zh-CN', 'en')
    for (const [el, value] of translatable) el.textContent = t(value, el.dataset.zh)
    for (const [el, value] of labels) el.setAttribute('aria-label', t(value, el.dataset.ariaZh))
    $('copy-result').hidden = true
    $('legend').replaceChildren(...Object.entries(states).map(([k, name]) => {
      const li = make('li')
      const symbol = make('span', 'dot', symbols[k])
      symbol.dataset.state = k
      symbol.setAttribute('aria-hidden', 'true')
      li.append(symbol, tr(name))
      return li
    }))
    scorecard()
    setAgents()
    draw()
  }

  async function copyCommand() {
    const command = $('command')
    const result = $('copy-result')
    try {
      await navigator.clipboard.writeText(command.textContent)
      result.textContent = t('Command copied.', '命令已复制。')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(command)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      result.textContent = t('Selected the command. Use your device’s Copy action.', '已选中命令，请使用设备的复制功能。')
    }
    result.hidden = false
  }

  // Only select existing graph entries. A URL cannot inject a state or a score.
  function openLink() {
    if ($('popup').open) $('popup').close()
    if (location.hash === '#compare' && pairAvailable) return showTwins()
    const [mode, id, actor, extra] = location.hash.slice(1).split('/')
    const position = cases.findIndex(c => c.id === id)
    if (position < 0 || extra !== undefined) return
    if (mode === 'replay' && cases[position].replays.some(r => r.id === actor)) {
      policy = actor
      replay = true
    } else if (mode === 'play' && actor === undefined) {
      replay = false
    } else return
    showCase(position)
  }

  $('lang').addEventListener('click', () => {
    cn = !cn
    translate()
  })
  $('manual').addEventListener('click', () => setMode(false))
  $('auto').addEventListener('click', () => setMode(true))
  $('agent').addEventListener('change', event => {
    policy = event.target.value
    frame(0)
  })
  $('previous-frame').addEventListener('click', () => frame(cursor - 1))
  $('next-frame').addEventListener('click', () => frame(cursor + 1))
  $('run-replay').addEventListener('click', startReplay)
  $('scrub').addEventListener('input', event => frame(event.target.valueAsNumber))
  $('prior').addEventListener('click', () => showCase(index - 1))
  $('later').addEventListener('click', () => showCase(index + 1))
  $('pick').addEventListener('click', chooseCase)
  $('undo').addEventListener('click', undo)
  $('restart').addEventListener('click', () => {
    if (replay) frame(0)
    else {
      manualPaths[index] = [current().start]
      draw(true)
    }
  })
  $('log').addEventListener('click', history)
  $('dismiss').addEventListener('click', () => $('popup').close())
  $('compare').addEventListener('click', showTwins)
  $('conceal').addEventListener('click', event => {
    if (location.hash === $('conceal').hash) {
      event.preventDefault()
      openLink()
    }
  })
  $('copy-command').addEventListener('click', copyCommand)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })

  translate()
  $('booth').hidden = $('scores').hidden = false
  document.querySelector('.twins').hidden = !pairAvailable
  window.addEventListener('hashchange', openLink)
  if (location.hash) openLink()
})()
