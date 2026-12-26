(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const { versions, rows, cards, image } = JSON.parse($('data').textContent)
  const records = rows.map((row, i) => ({ ...row, i }))
  const count = test => records.filter(test).length
  const sum = fn => records.reduce((s, r) => s + fn(r), 0)
  const sameOrder = (a, b) => a.length === b.length && a.every((slug, i) => slug === b[i])
  const nonempty = row => row.archived.length > 0
  const intact = row => sameOrder(row.archived, row.after)
  const missing = row => row.archived.some(slug => !row.after.includes(slug))
  const movedFirst = row => nonempty(row) && row.archived[0] !== row.after[0]
  const affected = row => missing(row) || movedFirst(row)
  const plural = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
  const where = r => (r.panel === 'proof' ? 'Proof' : 'Evaluation') + ' / ' + r.id
  const pad = n => String(n).padStart(2, '0')
  const NS = 'http://www.w3.org/2000/svg'
  const make = (tag, className, text) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (text !== undefined) el.textContent = text
    return el
  }
  function pair(parent, key, value) {
    const dd = make('dd')
    dd.append(value)
    parent.append(make('dt', '', key), dd)
  }
  function link(path, label) {
    const a = make('a', '', label)
    a.href = '../' + path
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  }
  function receipt(target, label, id, file) {
    const a = link(file, label)
    a.className = 'receipt'
    const icon = document.createElementNS(NS, 'svg')
    icon.setAttribute('class', 'ic')
    icon.setAttribute('aria-hidden', 'true')
    const glyph = document.createElementNS(NS, 'use')
    glyph.setAttribute('href', '#jump')
    icon.append(glyph)
    a.append(make('code', '', id), icon)
    target.append(a)
  }
  const filters = {
    all: ['All records', () => true],
    affected: ['First changed or loss', affected],
    lost: ['Missing a passage', missing],
    hidden: ['Same first hit, missing later', r => missing(r) && !movedFirst(r)],
    first: ['First hit changed', movedFirst],
    order: ['Different order, same set', r => !intact(r) && !missing(r) && r.archived.length === r.after.length],
    plan: ['Same order, different replay', r => intact(r) && !r.replay],
    exact: ['Full replay matches', r => r.replay],
    empty: ['Empty archive', r => !nonempty(r)],
    quoted: ['Fresh search available', r => r.changed],
    claims: ['With numeric checks', r => r.checks?.length]
  }
  const defaults = { filter: 'all', panel: 'all', query: '' }
  let state = defaults
  let visible = records
  let row = records.find(r => r.id === 'retry' && r.panel === 'proof') || records[0]
  let quoted = false
  const rightList = () => quoted ? row.portable : row.after

  function totals() {
    const ordered = count(intact)
    const stable = count(r => sameOrder(r.archived, r.portable))
    const copies = new Set(records.map(r => JSON.stringify([r.original, r.limit]))).size
    const distinct = new Set(records.filter(nonempty).map(r => JSON.stringify([r.original, r.limit]))).size
    const ranges = sum(r => r.archived.length)
    const kept = name => sum(r => r.archived.filter(slug => r[name].includes(slug)).length)
    $('browse-count').textContent = records.length
    $('byline').textContent = 'A reader upgrade dropped passages in ' + count(missing) +
      ' of ' + count(nonempty) + ' nonempty records. See what a pair of quotes can change.'
    $('archive-heading').textContent = plural(records.length, 'record') + ', one image.'
    $('population').textContent = 'The collections share some searches. They cover ' + copies +
      ' distinct question and limit combinations, ' + distinct + ' with results.'
    $('coverage').textContent = 'The first hit changed or a passage disappeared in ' +
      count(affected) + ' records. In ' + count(filters.hidden[1]) + ' of those, the first hit stayed put.'
    $('metric-heading').textContent = 'Reader ' + versions.after + ' against the archive'
    function metric(label, raw, fresh) {
      const tr = make('tr')
      const key = make('th', '', label)
      key.scope = 'row'
      tr.append(key, make('td', '', raw), make('td', '', fresh))
      $('metrics').append(tr)
    }
    metric('Passages retained', kept('after') + ' / ' + ranges, kept('portable') + ' / ' + ranges)
    metric('Same ranked list', ordered + ' / ' + records.length, stable + ' / ' + records.length)
    metric('Full original replay', count(r => r.replay) + ' / ' + records.length, 'N/A')
    $('method').textContent = 'The audit held Knolo Core ' + versions.core + ' and the image fixed. ' +
      count(r => r.changed) + ' records use a fresh search with punctuation inside quotes. ' +
      'The “With quotes” column keeps the other searches unchanged. Empty lists count toward ordered matches.'
    pair($('identity'), 'Image SHA-256', make('code', '', image.sha256))
    pair($('identity'), 'State root', make('code', '', image.stateRoot))
    pair($('identity'), 'Source data', link('migration/report.json', 'Open audit report'))
    for (const [value, [name, test]] of Object.entries(filters)) {
      $('filter').add(new Option(name + ' (' + count(test) + ')', value))
    }
    $('left-name').textContent = 'Tools ' + versions.before
    $('right-name').textContent = 'Tools ' + versions.after
    $('old-version').textContent = versions.before
    $('new-version').textContent = versions.after
  }

  function caseLabel(r) {
    if (!nonempty(r)) return 'Empty archive'
    if (missing(r)) return 'Passage dropped'
    if (movedFirst(r)) return 'First changed'
    if (!intact(r)) return 'List changed'
    return r.replay ? 'Full match' : 'Replay differs'
  }
  function readFilter() {
    return { filter: $('filter').value, panel: $('panel').value, query: $('filter-query').value.trim() }
  }
  function matching({ filter, panel, query }) {
    const text = query.toLowerCase()
    return records.filter(r => {
      if ((panel !== 'all' && r.panel !== panel) || !filters[filter][1](r)) return false
      if (!text) return true
      return [r.original, r.literal, r.id, r.panel + '/' + r.id,
        ...[...r.archived, ...r.after].flatMap(slug => [slug, cards[slug].title])]
        .some(s => s.toLowerCase().includes(text))
    })
  }
  function listCases() {
    const selection = readFilter()
    const choices = matching(selection)
    const results = $('results')
    results.replaceChildren()
    $('match-count').textContent = choices.length + ' of ' + records.length + ' records'
    if (!choices.length) results.append(make('p', '', 'No records match. Try a wider filter or clear the search.'))
    for (const r of choices) {
      const option = make('button')
      option.type = 'button'
      option.setAttribute('aria-current', String(r === row))
      const line = make('span', 'case-top')
      line.append(make('span', 'case-label', where(r)),
        make('span', 'case-flag' + (affected(r) ? ' warn' : ''), caseLabel(r)))
      option.append(line, r.original)
      option.addEventListener('click', () => {
        $('picker').close()
        state = selection
        visible = choices
        choose(r, false)
        $('previous').focus({ preventScroll: true })
        document.querySelector('main').scrollIntoView({ block: 'start' })
      })
      results.append(option)
    }
    results.scrollTop = 0
  }
  function setFilters(data) {
    $('panel').value = data.panel
    $('filter').value = data.filter
    $('filter-query').value = data.query
    listCases()
  }
  function browse(data) {
    setFilters(data)
    $('picker').showModal()
    $('filter-query').focus()
  }
  function showPosition() {
    const pos = visible.indexOf(row) + 1
    $('position').textContent = pad(pos) + ' / ' + visible.length
    $('position').setAttribute('aria-label', 'Record ' + pos + ' of ' + visible.length)
    $('previous').disabled = $('following').disabled = visible.length < 2
    const tags = []
    if (state.panel !== 'all') tags.push(state.panel === 'proof' ? 'Proof' : 'Evaluation')
    if (state.filter !== 'all') tags.push(filters[state.filter][0])
    if (state.query) tags.push('“' + state.query + '”')
    $('active-filter').hidden = !tags.length
    $('filter-description').textContent = tags.join(' · ')
  }

  function termList(el, words, peer) {
    el.replaceChildren()
    if (!words.length) el.textContent = 'No terms'
    for (const word of words) {
      const token = make('code')
      token.append(peer.includes(word) ? word : make('mark', '', word))
      el.append(token)
    }
  }
  function showQuestion() {
    const changed = [...row.literal.matchAll(/"([^"]+)"/gu)].map(m => m[1])
    const title = $('question')
    title.replaceChildren()
    const raw = quoted ? row.literal : row.original
    for (const part of raw.split(/(\s+)/u)) {
      const word = quoted ? part.replace(/^"|"$/gu, '') : part
      title.append(changed.includes(word) ? make('mark', '', part) : part)
    }
    termList($('old-terms'), row.oldTerms, row.newTerms)
    termList($('new-terms'), row.newTerms, row.oldTerms)
    const info = $('explain')
    info.replaceChildren()
    if (quoted) {
      info.append('The quotes keep the punctuation inside the search term. This fresh search has its own receipt.')
    } else if (row.changed) {
      const token = row.oldTerms.find(t => !row.newTerms.includes(t))
      const next = row.newTerms.find(t => !row.oldTerms.includes(t))
      if (token && next && changed.length === 1) {
        info.append('The old reader kept ', make('code', '', token), ' and the new reader used ', make('code', '', next), '.')
      } else {
        info.append('The new reader strips punctuation at word boundaries. Try quoting the highlighted terms.')
      }
    } else {
      info.append('The two readers used the same terms. This query needed no rewrite.')
    }
  }

  function openPassage(slug) {
    const entry = cards[slug]
    const spot = list => list.includes(slug) ? 'rank ' + (list.indexOf(slug) + 1) : 'absent'
    $('detail-heading').textContent = entry.title
    $('rank-note').textContent = 'Archive ' + spot(row.archived) + '   ·   ' +
      (quoted ? 'Fresh search ' : 'Original query on ' + versions.after + ' ') + spot(rightList())
    $('excerpt').textContent = entry.excerpt
    const loc = $('location')
    loc.replaceChildren()
    pair(loc, 'Source', link(entry.file, entry.file))
    pair(loc, 'Byte interval', '[' + entry.start + ', ' + entry.end + ')')
    pair(loc, 'Object', entry.objectId)
    const links = $('detail-links')
    links.replaceChildren()
    if (row.archived.includes(slug)) receipt(links, 'Archive', row.oldReceipt, row.bundle)
    if (quoted && row.portable.includes(slug)) receipt(links, 'Fresh search', row.newReceipt, row.compatBundle)
    if (!links.childNodes.length) links.append('This passage only appeared in the upgraded results for the original query.')
    $('detail').showModal()
    $('excerpt').parentNode.scrollTop = 0
  }
  function highlight(slug, active) {
    for (const el of $('map').querySelectorAll('[data-card]')) {
      if (el.dataset.card === slug) el.classList.toggle('selected', active)
    }
  }
  function hit(slug, rank, left) {
    const others = left ? rightList() : row.archived
    const peer = others.indexOf(slug)
    const state = peer < 0 ? (left ? 'lost' : 'added') : rank === peer ? 'retained' : 'moved'
    const button = make('button', 'hit ' + state)
    const title = cards[slug].title
    button.type = 'button'
    button.setAttribute('aria-haspopup', 'dialog')
    button.dataset.card = slug
    let flag = peer < 0 ? (left ? 'Dropped' : 'New') : ''
    if (!left && state === 'moved') flag = (peer > rank ? '↑' : '↓') + Math.abs(peer - rank)
    const where = left ? 'Archive' : quoted ? 'Fresh search' : 'Upgrade'
    const note = peer < 0 ? flag : state === 'moved' ? 'Moved from rank ' + ((left ? rank : peer) + 1) +
      ' to ' + ((left ? peer : rank) + 1) : 'Same rank'
    button.setAttribute('aria-label', where + ' rank ' + (rank + 1) + '. ' + title + ' ' + note + '. Read passage.')
    const rankLabel = make('span', 'number', pad(rank + 1))
    const badge = make('span', 'flag', flag)
    button.append(rankLabel, make('span', 'label', title), badge)
    for (const type of ['focus', 'pointerenter', 'blur', 'pointerleave']) {
      button.addEventListener(type, () => highlight(slug, type === 'focus' || type === 'pointerenter'))
    }
    button.addEventListener('click', () => openPassage(slug))
    return button
  }
  function draw() {
    const map = $('map')
    const a = row.archived
    const b = rightList()
    const height = Math.max(1, a.length, b.length)
    map.replaceChildren()
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('viewBox', '0 0 100 ' + height * 100)
    svg.setAttribute('preserveAspectRatio', 'none')
    const line = (slug, kind, d) => {
      const path = document.createElementNS(NS, 'path')
      path.setAttribute('d', d)
      path.setAttribute('class', 'track ' + kind)
      path.dataset.card = slug
      svg.append(path)
    }
    for (let i = 0; i < height; ++i) {
      const level = make('div', 'level')
      level.append(a[i] ? hit(a[i], i, true) : make('span', 'empty', a.length ? '—' : 'No results'),
        b[i] ? hit(b[i], i, false) : make('span', 'empty', b.length ? '—' : 'No results'))
      map.append(level)
      const y = i * 100 + 50
      if (a[i]) {
        const j = b.indexOf(a[i])
        if (j === -1) line(a[i], 'lost', 'M0 ' + y + ' H32')
        else if (j === i) line(a[i], 'retained', 'M0 ' + y + ' H100')
        else {
          const z = j * 100 + 50
          line(a[i], 'moved', 'M0 ' + y + ' C52 ' + y + ' 48 ' + z + ' 100 ' + z)
        }
      }
      if (b[i] && !a.includes(b[i])) line(b[i], 'added', 'M68 ' + y + ' H100')
    }
    map.append(svg)
  }
  function conclusion() {
    const other = rightList()
    const same = sameOrder(row.archived, other)
    const lost = row.archived.filter(s => !other.includes(s))
    const gained = other.filter(s => !row.archived.includes(s))
    let heading, text
    if (quoted) {
      heading = same ? (intact(row) ? 'Order preserved' : 'Order restored') : 'Order differs'
      if (!same) text = 'The fresh search returned a different list.'
      else if (!other.length) text = 'Both lists are empty.'
      else if (other.length === 1) text = 'The single passage matches the archive.'
      else text = 'All ' + other.length + ' passages are in archived order.'
      text += row.replay ? ' The original replay also matched.' : ' The original replay still differs.'
    } else if (row.replay) {
      heading = 'Full replay matches'
      text = 'The query result, authorization and ordered ranges all match the archive.'
    } else if (same) {
      heading = 'Same order, different replay'
      text = sameOrder(row.oldTerms, row.newTerms)
        ? 'The displayed passages match. The full query or authorization record changed.'
        : 'The visible list matches. The original query plan changed.'
    } else {
      heading = 'Replay differs'
      const parts = []
      if (row.archived.length) parts.push(row.archived[0] === other[0] ? 'Same first hit' : 'First hit changed')
      if (lost.length || gained.length) {
        parts.push((row.archived.length - lost.length) + ' of ' + row.archived.length + ' retained')
        if (lost.length) parts.push(lost.length + ' dropped')
        if (gained.length) parts.push(gained.length + ' new')
      } else parts.push('All passages retained in a different order')
      text = parts.join(' · ')
    }
    $('verdict').textContent = heading
    $('verdict').parentNode.dataset.tone = (quoted ? same : row.replay) ? 'ok' : 'warn'
    $('outcome').textContent = text
    const panel = $('bundle-links')
    panel.replaceChildren()
    receipt(panel, 'Archive', row.oldReceipt, row.bundle)
    if (quoted) receipt(panel, 'Fresh search', row.newReceipt, row.compatBundle)
  }
  function claims() {
    const box = $('claims')
    box.hidden = !row.checks?.length
    if (box.hidden) return
    $('claim-label').textContent = 'Compare ' + plural(row.checks.length, 'numeric judgment')
    const body = $('claim-rows')
    body.replaceChildren()
    for (const test of row.checks) {
      const tr = make('tr')
      const name = make('th', '', test.field + ' = ' + test.value)
      name.scope = 'row'
      const result = quoted ? test.portable : test.upgraded
      tr.append(name, make('td', '', test.before), make('td', '', result))
      body.append(tr)
    }
    $('claim-mode').textContent = quoted ? 'Fresh' : 'Upgraded'
  }
  function choose(r, mode) {
    if (r !== row) {
      $('claims').open = false
      $('terms').hidden = true
      $('terms-toggle').setAttribute('aria-expanded', 'false')
    }
    row = r
    quoted = Boolean(mode && row.changed)
    showPosition()
    $('record').textContent = where(row)
    $('original').setAttribute('aria-pressed', String(!quoted))
    $('quoted').setAttribute('aria-pressed', String(quoted))
    $('quoted').disabled = !row.changed
    $('right-kind').textContent = quoted ? 'Fresh search' : 'Original query'
    document.querySelector('.sheet').dataset.quoted = String(quoted)
    showQuestion()
    draw()
    conclusion()
    claims()
    const hash = '#' + row.panel + '/' + encodeURIComponent(row.id) + (quoted ? '/quoted' : '')
    if (location.hash !== hash) {
      try { history.replaceState(null, '', hash) } catch { /* A standalone file can restrict history access. */ }
    }
  }
  function loadLink() {
    const parts = location.hash.slice(1).split('/')
    const item = records.find(r => r.panel === parts[0] && encodeURIComponent(r.id) === parts[1])
    state = defaults
    visible = records
    choose(item || row, parts[2] === 'quoted')
  }
  function step(shift) {
    const pos = visible.indexOf(row)
    choose(visible[(pos + shift + visible.length) % visible.length], false)
  }
  $('original').onclick = () => choose(row, false)
  $('quoted').onclick = () => choose(row, true)
  $('terms-toggle').onclick = () => {
    $('terms').hidden = !$('terms').hidden
    $('terms-toggle').setAttribute('aria-expanded', String(!$('terms').hidden))
  }
  $('previous').onclick = () => step(-1)
  $('following').onclick = () => step(1)
  $('browse').onclick = () => browse(state)
  $('browse-gaps').onclick = () => browse({ ...defaults, filter: 'affected' })
  $('clear').onclick = () => {
    state = defaults
    visible = records
    showPosition()
    $('browse').focus({ preventScroll: true })
  }
  $('reset').onclick = () => setFilters(defaults)
  $('filter-query').oninput = $('filter').onchange = $('panel').onchange = listCases
  $('filter-query').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) $('results').querySelector('button')?.click()
  })
  for (const button of document.querySelectorAll('[data-close]')) {
    button.onclick = () => button.closest('dialog').close()
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', e => {
      const rect = dialog.getBoundingClientRect()
      if (e.target === dialog && (e.clientX < rect.left || e.clientX > rect.right ||
        e.clientY < rect.top || e.clientY > rect.bottom)) dialog.close()
    })
  }
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if (e.target !== document.body && !e.target.closest('nav')) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
  })
  window.addEventListener('hashchange', loadLink)
  totals()
  loadLink()
})()
