(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const {analyze, examples, reasons, limits} = globalThis.TrialAtlasLedger
  const evidence = JSON.parse($('evidence-data').textContent)
  const strings = [...document.querySelectorAll('[data-t]')]
  const en = Object.fromEntries(strings.map(el => [el.dataset.t, el.textContent]))
  const zh = {
    privacy:'仅在本机处理', import:'导入日志', kicker:'智能体可靠性 / 重试检查', h1:'一次重试，', h2:'两张票？',
    sub:'把每次尝试与实际生效的订单对上。同一笔订单也可能收到两次确认。',
    duplicate:'重复订票',replay:'同一张回执',independent:'两次购买',unknown:'结果缺失',conflict:'记录冲突',
    log:'事件日志',edit:'编辑 JSONL',clear:'清除日志',line:'行',intent:'意图',attempt:'尝试',event:'事件',effect:'结果 ID',
    restart:'从头看',verdict:'当前判断',intents:'意图',attempts:'尝试',effects:'独立结果',export:'导出报告',
    per:'逐个检查意图',evidence:'检索回执能证明什么？',scope:'回执可核对公开实验卡片的检索结果，无法鉴定你的日志是否真实或完整。',
    show:'查看证据',foot:'TrialAtlas · Apache 2.0 · 使用 OpenAI Codex 辅助开发',repo:'在 GitHub 查看源码 ↗',
    load:'检查本地日志', rules:'使用匿名 ID。一次购买意图最多对应一个订单，重试时沿用同一意图 ID。每个生效的订单都有稳定、唯一的结果 ID。',
    format:'每行一个 JSON 对象。状态可选 started、timeout、rejected、committed。只有 committed 事件必须带 effect。上限为 1 MiB 且不超过 5,000 行。',
    field:'逐行 JSON',file:'选择文件',sample:'填入示例',check:'检查日志',handling:'日志只在当前页面的内存中处理，无上传或本地存储。导出报告只包含当前进度内的记录，原始 ID 会替换成别名。',
    what:'公开实验的检索回执', 'proof-scope':'这份留存的 Knolo 结果用来核对公开查询找到了哪段文字。模拟中的六种执行顺序不能用来估计真实故障率。',
    guide:'在本机复验',verify:'解压公开示例。安装 Knolo CLI 6.2.11 后，在解压目录运行以下命令。证据包只含公开资料，不含导入的日志。',bundle:'下载证据包'
  }
  const reasonsCN = {
    shared_effect:'同一结果同时归属于多个意图。请核对 ID 的对应关系。',
    contradictory:'同一次尝试同时出现拒绝和生效记录，需核对源系统。',
    multiple_effects:'一个意图对应至少两个不同的生效结果。',
    unresolved:'至少一次尝试没有最终结果，请核对持久化记录。',
    repeated_effect:'多次确认指向同一意图下的同一结果。',
    single_effect:'记录到一个独立结果，当前尝试都有最终状态。',
    all_rejected:'所有已记录的尝试均被拒绝，未见生效结果。'
  }
  const errorCN = {
    size:'输入不能超过 1 MiB。',row_count:'最多 5,000 条记录。',empty:'请至少提供一条记录。',
    line_size:'每行的 UTF-8 长度上限为 1,024 字节。',blank:'请去掉空白行。',newline:'请用 LF 或 CRLF 换行。',
    json:'每行需为一个完整的 JSON 对象。',shape:'每条记录必须是对象。',fields:'只能使用 intent、attempt、state 和可选的 effect。',
    type:'各字段都应为字符串。',duplicate_key:'每个字段在同一行只能出现一次。',state:'请使用 started、timeout、committed 或 rejected。',
    effect:'仅在状态为 committed 时填入 effect，且不可省略。',id:'ID 须以字母或数字开头，长度 1 至 64。可用 ASCII 字母、数字和 ._:-。'
  }
  let chinese = false
  const tr = (a,b) => chinese ? b : a
  const el = (name, cls, content) => {
    const item = document.createElement(name)
    if(cls) item.className = cls
    if(content !== undefined) item.textContent = content
    return item
  }
  const titleState = state => ({
    started:tr('Started','已发起'),timeout:tr('Timed out','超时'),
    committed:tr('Committed','已生效'),rejected:tr('Rejected','已拒绝')
  })[state]
  let selection, raw, records, entire, step, current, fileVersion = 0
  const pageSize = 120
  function display() {
    const n = current.summary
    if (current.verdict === 'conflict') return [
      tr('Conflict','冲突'),tr('Records disagree','记录存在冲突'),
      tr('The events disagree about an outcome or assign one effect to competing intents. Resolve the contradiction before counting successes.','记录中的结果互相矛盾，或同一个结果被关联到多个意图。请先核实原始记录。'),
      tr('Reconcile the source ledger.','请核对业务账本。')]
    if (current.verdict === 'duplicate') return [
      tr('Duplicate','重复'),tr('Duplicate effect','发现重复结果'),
      tr(n.intents===1 ? 'Different effect IDs belong to one intent. Check the recorded changes before submitting another retry.' :
        n.duplicate+' of '+n.intents+' intents have multiple distinct effects. Review the affected intents before trying again.',
        n.intents===1?'同一意图下出现了多个生效的结果 ID。重试前请检查是否已重复执行。':n.intents+' 个意图中有 '+n.duplicate+' 个存在重复结果，请逐个核实。'),
      n.unresolved ? tr('Some attempts are still unresolved.','还有尝试尚未确认。') : tr('Reconcile before retrying.','再次尝试前先核账。')]
    if (current.verdict === 'unknown') return [
      tr('Unresolved','待确认'),tr('Missing outcome','结果尚未确定'),
      tr('At least one attempt has no final outcome. A timeout leaves open the possibility that the original request succeeded.','至少一次尝试缺少最终结果。请求虽然超时，仍有可能已经生效。'),
      tr('Check the durable record.','请检查实际生效记录。')]
    if (n.repeated) return [
      tr('Same ID','相同 ID'),tr('Repeated receipt','回执重复'),
      tr('Multiple confirmations share an effect ID. Each observed intent has at most one recorded effect.','同一个结果 ID 被多次确认。现有记录中，每个意图最多对应一个生效结果。'),
      tr('Count the effect once.','相同结果只计一次。')]
    if (!n.effects) return [
      tr('Rejected','已拒绝'),tr('No effect recorded','未记录生效结果'),
      tr('All observed attempts ended in rejection. No committed event appears in these rows.','当前记录中的尝试全部被拒绝，尚未看到任何生效记录。'),
      tr('Check the cause of rejection.','请核对拒绝原因。')]
    return [
      tr('Clear','无重复'), n.intents>1 ? tr('Separate intents','不同的购买意图') : tr('One recorded effect','一个生效结果'),
      tr(n.intents>1?'Each intent has at most one recorded effect. Separate decisions can produce different bookings, even for the same item.':'These records show one committed change for this intent. Every observed attempt has a final outcome.',
         n.intents>1?'当前每个意图最多对应一个生效结果。即使商品相同，独立购买也可以产生多笔订单。':'当前记录中只有一个生效结果，且每次尝试都有最终状态。'),
      tr('Applies to these rows only.','仅针对当前记录。')]
  }
  function inputLog(text, sample) {
    const parsed=analyze(text)
    if (!parsed.ok) {problem(parsed.error);return false}
    raw=text.replace(/^\uFEFF/,'')
    selection=sample
    entire=parsed
    records=raw.replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n')
    $('step').max=String(records.length)
    $('step').min='1'
    $('step').disabled=records.length===1
    $('per-intent').open=false
    $('forget').hidden=Boolean(sample)
    move(records.length)
    return true
  }
  function renderTable() {
    const rows=Array(entire.summary.rows)
    for(const item of entire.intents) for(const a of item.attempts) {
      for (const o of a.observations) rows[o.line-1]={intent:item.alias,attempt:a.alias,...o}
    }
    // Keep a bounded view around the selected line. The range still reaches every record.
    const start = Math.max(0, Math.min(rows.length-pageSize, step-60))
    const frag = document.createDocumentFragment()
    let cursor
    for (const o of rows.slice(start, start+pageSize)) {
      const row=el('tr',o.line===step?'current':o.line>step?'future':'')
      const cell=el('td')
      cell.append(el('span','entry '+o.state,titleState(o.state)))
      const id=el('td')
      if (o.effect) id.append(el('span','',o.effect))
      else id.textContent='—'
      const marker=el('td')
      const jump=el('button','mono',String(o.line).padStart(2,'0'))
      jump.type='button'
      jump.setAttribute('aria-label',tr('Replay through line ','回放到第 ')+o.line+tr('',' 行'))
      marker.append(jump)
      row.append(marker,el('td','',o.intent),el('td','',o.attempt),cell,id)
      row.dataset.line=String(o.line)
      if(o.line===step){row.setAttribute('aria-current','step');cursor=row}
      frag.append(row)
    }
    $('events').replaceChildren(frag)
    const region=$('scroll')
    const top=cursor.offsetTop-$('events').offsetTop
    if (top<region.scrollTop || top+cursor.clientHeight+36>region.scrollTop+region.clientHeight)
      region.scrollTop=Math.max(0,top-region.clientHeight/2+cursor.clientHeight/2)
  }
  function move(to) {
    step=Math.min(Math.max(1, Number(to)),records.length)
    current=step===records.length?entire:analyze(records.slice(0,step).join('\n'))
    $('step').value=String(step)
    $('count').textContent=step+' / '+records.length
    $('back').disabled=step===1
    $('next').disabled=step===records.length
    $('reset').disabled=step===1
    $('hint').textContent=step===records.length?
      tr('All events included. Select a line to rewind.','结论已包含全部事件。选择行号可回看中间状态。'):
      tr('Only lines 1–'+step+' count toward the result and export.','当前结论和导出报告只计入第 1 到 '+step+' 行。')
    $('source').textContent=selection?tr('Example ','示例 ')+String(Object.keys(examples).indexOf(selection)+1).padStart(2,'0'):tr('Local input','本机导入')
    for (const btn of $('choices').children) btn.setAttribute('aria-pressed',String(btn.dataset.case===selection))
    const values=display()
    ;['stamp','status','reason','consequence'].forEach((name,i)=>$(name).textContent=values[i])
    document.querySelector('.ticket').dataset.tone=current.verdict
    for(const k of ['intents','attempts','effects']) $(k).textContent=current.summary[k]
    $('breakdown').textContent=tr('Unresolved attempts · ','未决尝试 · ')+current.summary.unresolved
    renderTable()
    renderIntents()
  }
  function renderIntents() {
    const box=$('intent-items')
    box.replaceChildren()
    if (!$('per-intent').open) return
    const ordered=current.intents.slice().sort((a,b)=>
      ['conflict','duplicate','unknown','single','none'].indexOf(a.status)-
      ['conflict','duplicate','unknown','single','none'].indexOf(b.status))
    let shown=0
    function more(){
      const batch=ordered.slice(shown,shown+40)
      for(const u of batch){
        const row=el('div','intent-row')
        const btn=el('button','link')
        btn.type='button'
        btn.onclick=()=>{
          const target=u.lines.at(-1)
          move(target)
          const link=$('events').querySelector('tr.current button')
          link.focus({preventScroll:true})
          $('scroll').scrollIntoView({block:'center'})
        }
        btn.textContent=tr('Last line ','末行 ')+u.lines.at(-1)
        row.append(el('strong','mono',u.alias),el('p','',u.reasons.map(k=>chinese?reasonsCN[k]:reasons[k]).join(' ')),btn)
        box.append(row)
      }
      shown+=batch.length
      if(shown<ordered.length){
        const btn=el('button','link',tr('More intents','更多意图'))
        btn.type='button'
        btn.onclick=()=>{btn.remove();more()}
        box.append(btn)
      }
    }
    more()
  }
  function problem(error) {
    $('problem').hidden=false
    $('problem').textContent=(error.line?tr('Line '+error.line+' · ','第 '+error.line+' 行 · '):'')+
      (chinese?errorCN[error.code]||'请检查 UTF-8 文件与字段。':error.message)
  }
  function edit(value) {
    fileVersion++
    $('file-input').value=''
    $('jsonl').value=value
    $('problem').hidden=true
    $('analyze').disabled=false
    $('input-dialog').showModal()
    $('jsonl').focus()
  }
  function download(name,body,type) {
    const object=URL.createObjectURL(new Blob([body],{type}))
    const link=el('a')
    link.href=object
    link.download=name
    link.hidden=true
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(object),30000)
  }
  $('choices').onclick=e=>{
    const btn=e.target.closest('button')
    if(btn) inputLog(examples[btn.dataset.case],btn.dataset.case)
  }
  $('step').oninput=e=>move(e.target.value)
  $('next').onclick=()=>move(step+1)
  $('back').onclick=()=>move(step-1)
  $('reset').onclick=()=>move(1)
  $('per-intent').ontoggle=renderIntents
  $('events').onclick=e=>{
    const row=e.target.closest('tr')
    if(!row)return
    const refocus=e.target.tagName==='BUTTON'
    move(row.dataset.line)
    if(refocus)$('events').querySelector('tr.current button').focus({preventScroll:true})
  }
  $('open-log').onclick=()=>edit('')
  $('view-log').onclick=()=>edit(raw)
  $('forget').onclick=()=>inputLog(examples.duplicate,'duplicate')
  $('sample').onclick=()=>{
    fileVersion++
    $('jsonl').value=examples.duplicate
    $('problem').hidden=true
    $('analyze').disabled=false
    $('jsonl').focus()
  }
  $('pick').onclick=()=>$('file-input').click()
  $('file-input').onchange=async e=>{
    const file=e.target.files[0]
    if(!file)return
    const version=++fileVersion
    e.target.value=''
    $('problem').hidden=true
    $('analyze').disabled=true
    $('jsonl').value=''
    try {
      if(file.size>limits.maxBytes){
        problem({code:'size',message:'Keep the input within 1 MiB.'})
        return
      }
      const buffer=await file.arrayBuffer()
      if(fileVersion!==version)return
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer)
      const result=analyze(text)
      if(!result.ok){problem(result.error);return}
      $('jsonl').value=text
    } catch {
      if(fileVersion===version) problem({code:'read', message:'Choose a readable UTF-8 JSON Lines file.'})
    } finally {
      if(fileVersion===version)$('analyze').disabled=false
    }
  }
  $('jsonl').oninput=()=>{
    fileVersion++
    $('analyze').disabled=false
    $('problem').hidden=true
  }
  $('analyze').onclick=()=>{
    if(inputLog($('jsonl').value,null))$('input-dialog').close()
  }
  $('input-dialog').onclose=()=>{
    fileVersion++
    $('file-input').value=''
    $('jsonl').value=''
    $('problem').hidden=true
  }
  $('export').onclick=()=>{
    const report={
      ...current,
      input:{kind:selection?'example':'local',throughLine:step},
      reference:{
        card:evidence.card,bundle:evidence.receipt,location:evidence.location,
        pin:evidence.pin,scope:'public-card-only',verified:false,
        note:'The browser displays a saved citation. Verify the public example with the Knolo CLI. No receipt authenticates these input events.'
      }
    }
    download('trialatlas-lines-1-'+step+'.json',JSON.stringify(report,null,2)+'\n','application/json')
  }
  function prepareProof() {
    $('locator').textContent=evidence.card+'  /  '+evidence.location
    $('quotation').textContent=evidence.passage.replace(/^# /,'')
    $('commands').textContent=evidence.commands.join('\n')
    $('checksum').textContent=evidence.pin.byteSha256
    $('root-hash').textContent=evidence.pin.stateRoot
  }
  $('read-proof').onclick=()=>$('proof-dialog').showModal()
  $('download-proof').onclick=()=>download('trialatlas-public-evidence.zip',
    Uint8Array.from(atob(evidence.archive),c=>c.charCodeAt(0)),'application/zip')
  for(const btn of document.querySelectorAll('.dismiss'))btn.onclick=()=>btn.closest('dialog').close()
  for(const dlg of document.querySelectorAll('dialog')){
    dlg.addEventListener('click',e=>{
      if(e.target!==dlg)return
      const box=dlg.getBoundingClientRect()
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)dlg.close()
    })
  }
  $('language').onclick=()=>{
    chinese=!chinese
    document.documentElement.lang=chinese?'zh-CN':'en'
    document.title=tr('Retry inspector · TrialAtlas','重试检查 · TrialAtlas')
    $('language').textContent=tr('中文','English')
    for (const s of strings)s.textContent=(chinese?zh:en)[s.dataset.t]
    for (const [id,label] of Object.entries({
      choices:tr('Examples','示例'),back:tr('Previous event','上一条事件'),next:tr('Next event','下一条事件'),
      step:tr('Read through line','回放到指定行')
    }))$(id).setAttribute('aria-label',label)
    document.querySelector('.board').setAttribute('aria-label',tr('Trace replay','日志回放'))
    for (const b of document.querySelectorAll('.dismiss'))b.setAttribute('aria-label',tr('Close','关闭'))
    move(step)
  }
  window.addEventListener('pagehide',()=>{
    if ($('input-dialog').open)$('input-dialog').close()
    $('jsonl').value=''
    $('file-input').value=''
    if(!selection)inputLog(examples.duplicate,'duplicate')
  })
  prepareProof()
  inputLog(examples.duplicate,'duplicate')
})()
