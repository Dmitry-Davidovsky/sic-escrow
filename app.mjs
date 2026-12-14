import {readBoard, endpoint, STATES, ZERO, usdc, share, CONTRACT} from './chain.mjs'

const $ = id => document.getElementById(id)
const node = (tag, text, cls) => {
  const n = document.createElement(tag)
  if (text != null) n.textContent = text
  if (cls) n.className = cls
  return n
}
const link = (path, title) => {
  const a = node('a',title)
  a.href = 'https://basescan.org/' + path
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}
const address = a => a === ZERO ? 'Unassigned' : link('address/'+a,a+' ↗')
const clip = a => a === ZERO ? 'Unassigned' : a.slice(0,6)+'…'+a.slice(-4)
const stamp = t => new Date(t*1000).toISOString().slice(0,19).replace('T',' ')+' UTC'
const deadline = t => new Date(t*1000).toLocaleString('en-GB',{
  day:'numeric', month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'
})
const relative = t => {
  const delta = t - Date.now()/1000
  const factor = Math.abs(delta) >= 86400 ? 86400 : Math.abs(delta) >= 3600 ? 3600 : 60
  const unit = factor === 86400 ? 'day' : factor === 3600 ? 'hour' : 'minute'
  return Math.abs(delta) < 60 ? 'within a minute' :
    new Intl.RelativeTimeFormat('en').format(Math.trunc(delta/factor),unit)
}
const payable = t => ['Open','Submitted','Disputed','Assigned'].includes(t.status)
const available = t => t.status === 'Open' && t.deadline >= Math.floor(Date.now()/1000)
let board, custom = '', newest = true, busy = false
for (const state of STATES.slice(1)) $('status').append(new Option(state,state))
function row(t) {
  const details = node('details')
  details.id = 'task-'+t.id
  details.classList.toggle('available', available(t))
  const summary = node('summary')
  const expiry = ['Open','Assigned'].includes(t.status) && t.deadline < Math.floor(Date.now()/1000)
  const badge = node('span', t.status, 'tag '+(expiry?'expired':t.status))
  const status = node('span')
  status.append(badge)
  const date = node('time',deadline(t.deadline))
  date.dateTime = new Date(t.deadline*1000).toISOString()
  date.title = stamp(t.deadline)
  date.append(node('small',(expiry ? 'Expired · ' : '') + relative(t.deadline)))
  summary.append(node('b','#'+t.id,'id'),status,node('b',usdc(t.amount),'money'),
    node('span',clip(t.worker),'who'),date,node('i'))
  const panel = node('div',null,'panel')
  const data = node('dl')
  function item(label,value) {
    const dd = node('dd')
    dd.append(value)
    data.append(node('dt',label),dd)
  }
  item('Poster', address(t.poster))
  item('Worker', address(t.worker))
  item('Posted', stamp(t.posted))
  item('Deadline',stamp(t.deadline)+' · '+relative(t.deadline))
  if (t.submitted) item('Submitted',stamp(t.submitted))
  item('Posted amount', t.amount == null ? 'History unavailable' : usdc(t.amount)+' USDC')
  item('Fee rate',(t.fee/100).toFixed(2)+'%')
  if (t.amount && (t.status === 'Accepted' || payable(t))) {
    const net = share(t.amount,t.fee)
    item(t.status === 'Accepted' ? 'Worker payout' : 'If accepted', usdc(net)+' USDC after '+usdc(t.amount-net)+' USDC fee')
  }
  if (t.status === 'Resolved') item('Settlement','Dispute split · see the contract events for the final payout')
  item('specHash', t.spec)
  if (t.submitted) item('resultHash', t.result)
  const links = node('div',null,'receipts')
  links.append(link(t.postTx ? 'tx/'+t.postTx : 'address/'+CONTRACT+'#readContract',
    t.postTx ? 'Task #'+t.id+' on BaseScan ↗' : 'Read task #'+t.id+' on BaseScan ↗'))
  if (t.paidTx) links.append(link('tx/'+t.paidTx,'Payment receipt ↗'))
  const permalink = node('a','Link to task')
  permalink.href = '#task-'+t.id
  links.append(permalink)
  panel.append(data,links)
  details.append(summary,panel)
  return details
}
function render() {
  if (!board) return
  const s = $('status').value, q = $('query').value.toLowerCase().trim()
  const matching = board.tasks.filter(t => (!s || s === t.status) &&
    (!q || ['#'+t.id,t.poster,t.worker,t.spec,t.result].some(v=>v.includes(q))))
  const expanded = new Set([...$('rows').querySelectorAll('details[open]')].map(e=>e.id))
  const rows = (newest ? matching : matching.reverse()).map(t=>{
    const d = row(t)
    d.open = expanded.has(d.id)
    return d
  })
  $('rows').replaceChildren(...(rows.length ? rows : [node('p',board.total ? 'No matching tasks on this page. Try another filter.' : 'No tasks posted yet.','empty')]))
  $('count').textContent = rows.length+' of '+board.tasks.length+' tasks'+(board.last ? ' on page '+(board.page+1)+' of '+(board.last+1)+' · totals by page' : '')
  $('pages').hidden = !board.last
  $('prev').disabled = busy || board.page === 0
  $('next').disabled = busy || board.page === board.last
  const done = board.tasks.filter(t=>t.status==='Accepted')
  $('paid').textContent = done.some(t=>!t.amount) ? '—' : usdc(done.reduce((a,t)=>a+share(t.amount,t.fee),0n))
  $('open').textContent = board.tasks.filter(available).length
  $('active').textContent = board.tasks.filter(t=>payable(t) && t.status !== 'Open').length
  $('accepted').textContent = done.length
}
function showTask() {
  if (!/^#task-\d+$/.test(location.hash)) return
  const selected = $(location.hash.slice(1))
  if (selected) {
    selected.open = true
    selected.scrollIntoView({block:'nearest'})
  }
}
function notice(message) {
  $('notice').textContent = message
  $('notice').hidden = !message
}
async function load(page, follow = false) {
  if (busy) return
  busy = true
  for (const id of ['refresh','options','prev','next']) $(id).disabled = true
  $('sync').textContent = 'Reading Base mainnet…'
  $('list').setAttribute('aria-busy','true')
  notice('')
  try {
    let next = await readBoard(custom, page)
    const target = /^#task-(\d+)$/.exec(location.hash)
    if (follow && target && +target[1] > 0 && +target[1] <= next.total) {
      const wanted = Math.floor((next.total-Number(target[1]))/25)
      if (wanted !== next.page) next = await readBoard(custom,wanted)
    }
    board = next
    $('sync').replaceChildren(link('block/'+board.head,'Block '+board.head.toLocaleString('en-US')),
      ' · '+stamp(board.timestamp).slice(11)+' · '+board.source+(board.fallback?' (fallback)':''))
    if (board.tasks.some(t=>!t.amount)) notice('Some posting events are unavailable. A dash means the original amount is unknown. Refresh or switch RPC to retry.')
    if (Date.now()/1000 - board.timestamp > 180) notice('The RPC returned an older block from '+stamp(board.timestamp)+'. Try another endpoint.')
  } catch (e) {
    $('sync').textContent = board ? 'Last available snapshot · '+stamp(board.timestamp) : 'Base data unavailable'
    notice('Could not refresh. Try another RPC or retry later. '+e.message)
    if (!board) $('rows').replaceChildren(node('p','No snapshot available. Use Refresh to retry.','empty'))
  } finally {
    busy = false
    $('refresh').disabled = $('options').disabled = false
    $('list').setAttribute('aria-busy','false')
    render()
    if (follow) showTask()
  }
}
$('options').onclick = () => {
  $('url').value = custom
  $('form-error').textContent = ''
  $('settings').showModal()
}
$('cancel').onclick = () => $('settings').close()
$('form').onsubmit = event => {
  event.preventDefault()
  const value = $('url').value.trim()
  try { custom = value ? endpoint(value) : '' }
  catch { $('form-error').textContent = 'Use a valid HTTPS URL without embedded credentials.'; return }
  $('settings').close()
  load(board?.page || 0)
}
$('query').oninput = $('status').onchange = render
$('sort').onclick = () => {
  newest = !newest
  $('sort').textContent = newest ? 'Newest first ↓' : 'Oldest first ↑'
  render()
}
$('refresh').onclick = () => load(board?.page || 0)
$('prev').onclick = () => load(board.page-1)
$('next').onclick = () => load(board.page+1)
window.addEventListener('hashchange',showTask)
load(0,true)
