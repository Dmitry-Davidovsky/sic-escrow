// Read-only client for the deployed SICEscrow v0.3.0 on Base.
export const CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472'
export const RPC = ['https://base-rpc.publicnode.com', 'https://mainnet.base.org']
export const STATES = ['None', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled']
export const ZERO = '0x' + '0'.repeat(40)
const POSTED = '0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96'
const ACCEPTED = '0x47d03e85dde0d36e332c724240e4535e12d93354a8b9d5dd8086d790405bcaeb'
const FINALIZED = '0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70'
const word = n => BigInt(n).toString(16).padStart(64, '0')
const hex = n => '0x' + n.toString(16)
const u = w => BigInt('0x' + w)
const words = (data, length) => {
  if (!/^0x[0-9a-f]+$/i.test(data) || data.length !== 2 + 64 * length) throw Error('Unexpected contract response')
  return data.slice(2).toLowerCase().match(/.{64}/g)
}
export function usdc(amount) {
  if (amount == null) return '—'
  const digits = (amount % 1000000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return (amount / 1000000n).toLocaleString('en-US') + '.' + digits
}
export function share(gross, bps) {
  return gross - gross * BigInt(bps) / 10000n
}
export function decode(id, data) {
  const w = words(data, 11)
  const status = STATES[Number(u(w[7]))]
  if (!status || status === 'None' || u(w[6]) > 99n || [w[0], w[1]].some(a => !a.startsWith('0'.repeat(24)))) {
    throw Error('Invalid task ' + id)
  }
  // The contract clears amount at settlement. Never treat missing event data as a $0 job.
  return {id, poster:'0x'+w[0].slice(24), worker:'0x'+w[1].slice(24), amount:u(w[2]) || null,
    deadline:Number(u(w[3])), posted:Number(u(w[4])), submitted:Number(u(w[5])),
    fee:Number(u(w[6])), status, spec:'0x'+w[8], result:'0x'+w[9]}
}
export function endpoint(value) {
  const url = new URL(value)
  if (url.username || url.password || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw Error('Enter an HTTPS endpoint without embedded credentials.')
  }
  return url.href
}
async function request(url, calls) {
  const response = await fetch(url, {
    method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit', redirect:'error',
    referrerPolicy:'no-referrer', signal:AbortSignal.timeout(9000),
    body:JSON.stringify(calls.map(([method, params], id) => ({jsonrpc:'2.0', id, method, params})))
  })
  if (!response.ok) throw Error('RPC returned HTTP ' + response.status)
  const list = await response.json()
  if (!Array.isArray(list)) throw Error('Batch requests unavailable')
  const byID = new Map(list.map(r => [r.id, r]))
  return calls.map((_, i) => {
    const r = byID.get(i)
    if (!r || r.error || r.result == null) throw Error('Missing RPC result or rate limit')
    return r.result
  })
}
async function batches(url, calls) {
  const results = []
  for (let i = 0; i < calls.length; i += 10) results.push(...await request(url, calls.slice(i, i + 10)))
  return results
}
function snapshotCall(data, block) {
  return ['eth_call', [{to:CONTRACT, data}, block]]
}
export function applyLog(task, log) {
  if (log.removed || log.address?.toLowerCase() !== CONTRACT || log.topics?.[1] !== '0x'+word(task.id) ||
      !/^0x[0-9a-f]{64}$/i.test(log.transactionHash)) return
  const [signature,, account] = log.topics
  if (signature === POSTED && account === '0x'+word(task.poster)) {
    const [amount, deadline, spec, fee] = words(log.data, 4)
    if (task.deadline !== Number(u(deadline)) || task.spec !== '0x'+spec || task.fee !== Number(u(fee))) return
    if (!u(amount) || (task.amount && task.amount !== u(amount))) return
    task.amount = u(amount)
    task.postTx = log.transactionHash
  } else if (task.status === 'Accepted' && [ACCEPTED, FINALIZED].includes(signature) && account === '0x'+word(task.worker)) {
    const [net, fee] = words(log.data, 2).map(u)
    if (!net || share(net+fee, task.fee) !== net || (task.amount && task.amount !== net+fee)) return
    task.amount = net + fee
    task.paidTx = log.transactionHash
  }
}
// Search small merged windows around known timestamps. A missing event cannot change a task's status.
export function windows(tasks, head, now, blocksPerSecond) {
  const points = []
  for (const t of tasks) {
    points.push(t.posted)
    // Finalization is possible after the three-day review period on this deployment.
    if (t.status === 'Accepted' && t.submitted && t.submitted + 259200 <= now) points.push(t.submitted + 259200)
  }
  const spans = []
  for (const stamp of points.sort((a,b) => a-b)) {
    const center = head - Math.round((now - stamp)*blocksPerSecond)
    const start = Math.max(0,center-256), end = Math.min(head,center+8000)
    if (end < start) continue
    const prev = spans.at(-1)
    if (prev && start <= prev.end && end - prev.start < 9900) prev.end = end
    else spans.push({start, end})
  }
  return spans
}
async function enrich(tasks, head, now, rate, urls) {
  const map = new Map(tasks.map(t => [t.id,t]))
  const queries = windows(tasks, head, now, rate).map(({start,end}) => ['eth_getLogs', [{
    address:CONTRACT, fromBlock:hex(start), toBlock:hex(end), topics:[[POSTED, ACCEPTED, FINALIZED]]
  }]])
  for (const url of urls) {
    try {
      if (url !== urls[0] && Number((await request(url, [['eth_chainId',[]]]))[0]) !== 8453) continue
      const events = await batches(url, queries)
      for (const log of events.flat()) {
        const task = map.get(Number(log.topics?.[1]))
        if (task) applyLog(task, log)
      }
      if (tasks.every(t => t.amount !== null)) return
    } catch { /* Optional receipt history. State reads above remain independently valid. */ }
  }
}
export async function readBoard(custom = '', page = 0) {
  const urls = [...new Set([...(custom ? [endpoint(custom)] : []), ...RPC])]
  const failures = []
  for (const url of urls) {
    try {
      const [chain, block] = await request(url, [['eth_chainId',[]], ['eth_getBlockByNumber',['latest',false]]])
      if (Number(chain) !== 8453) throw Error('Wrong network')
      const head = Number(block.number), timestamp = Number(block.timestamp)
      if (!Number.isSafeInteger(head) || head < 10000 || !Number.isSafeInteger(timestamp)) throw Error('Invalid block header')
      const [version, next, past] = await request(url, [
        snapshotCall('0xffa1ad74', block.number), snapshotCall('0xfdc3d8d7', block.number),
        ['eth_getBlockByNumber',[hex(head-10000),false]]
      ])
      const [offset, length, name] = words(version, 3)
      if (u(offset) !== 32n || u(length) !== 15n || !name.startsWith('534943457363726f772d302e332e30')) throw Error('Unknown deployment')
      const total = Number(u(words(next,1)[0]))-1
      if (!Number.isSafeInteger(total) || total < 0) throw Error('Invalid task count')
      const size = 25
      const last = Math.max(0,Math.ceil(total/size)-1)
      page = Math.max(0,Math.min(last,page))
      const high = total - page*size
      const ids = Array.from({length:Math.min(size, high)}, (_,i) => high-i)
      const records = await batches(url, ids.map(id => snapshotCall('0x1d65e77e'+word(id),block.number)))
      const tasks = records.map((data,i) => decode(ids[i],data))
      const rate = 10000 / (timestamp - Number(past.timestamp))
      if (Number.isFinite(rate) && rate > 0) await enrich(tasks, head, timestamp, rate, [url,...urls.filter(x=>x!==url)])
      return {head, timestamp, total, tasks, page, last, source:new URL(url).hostname, fallback:url!==urls[0]}
    } catch (e) {
      failures.push(new URL(url).hostname+' · '+(e.name === 'TimeoutError' ? 'timed out' : e.message))
    }
  }
  throw Error(failures.join(' / '))
}
