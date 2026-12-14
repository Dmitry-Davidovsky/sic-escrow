import test from 'node:test'
import assert from 'node:assert/strict'
import {CONTRACT, RPC, endpoint, readBoard, applyLog, decode, share, usdc, windows} from './chain.mjs'

const w = n => BigInt(n).toString(16).padStart(64,'0')
const abi = (...values) => '0x'+values.map(w).join('')
const task = (id, status, amount) => decode(id,abi(101,202,amount,200000,1000,1500,50,status,111,222,0))
const tx = '0x'+'b'.repeat(64)
const log = {
  address:CONTRACT, transactionHash:tx,
  topics:['0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96',abi(4),abi(101)],
  data:abi(5000000,200000,111,50)
}

test('USDC and fee math keep integer precision down to one micro-unit',()=>{
  assert.equal(usdc(share(15000000n,50)),'14.925')
  assert.equal(usdc(share(1000001n,50)),'0.995001')
  assert.equal(usdc(share(1n,99)),'0.000001')
  assert.equal(usdc(1234000000n),'1,234.00')
  assert.equal(usdc(null),'—')
})

test('Accepted has no remaining escrow, but has a recoverable original amount',()=>{
  const t = task(4,5,0)
  assert.equal(t.status,'Accepted')
  assert.equal(t.amount,null)
  for (const bad of [{removed:true},{address:'0x0'},{data:abi(5000000,200000,222,50)},
    {topics:[log.topics[0],abi(5),abi(101)]}]) applyLog(t,{...log,...bad})
  assert.equal(t.amount,null)
  applyLog(t,log)
  assert.equal(t.postTx,tx)
  assert.equal(t.amount,5000000n)
  assert.equal(usdc(share(t.amount,t.fee)),'4.975')
})

test('Open and resolved are distinct, invalid states and truncated records fail closed',()=>{
  assert.equal(task(5,1,1).status,'Open')
  assert.equal(task(6,7,0).status,'Resolved')
  assert.throws(()=>task(7,9,1))
  assert.throws(()=>decode(6,'0x00'))
  assert.throws(()=>endpoint('http://unencrypted.example'))
  assert.throws(()=>endpoint('https://user:pass@example.com'))
})

test('bounded historical windows merge adjacent posts and never go past head',()=>{
  const ranges = windows([task(1,1,100),task(2,1,200)],50000,1020,5)
  assert.equal(ranges.length,1)
  assert.equal(ranges[0].end,50000)
  assert.ok(ranges[0].start<=49900)
})

test('429 fallback, shuffled batch results, pinned reads and missing historical logs',async t=>{
  const head = '0x10932'
  const requested = []
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (new URL(url).hostname === 'busy.example') return new Response(null,{status:429})
    assert.ok(RPC.includes(url))
    const batch = JSON.parse(options.body)
    const responses = batch.map(({id,method,params})=>{
      requested.push(method)
      if (method==='eth_chainId') return {id,result:'0x2105'}
      if (method==='eth_getBlockByNumber') return {id,result:{number:head,timestamp:params[0]==='latest'?'0x2710':'0x1f40'}}
      if (method==='eth_getLogs') return {id,result:[]}
      assert.equal(method,'eth_call')
      assert.equal(params[0].to,CONTRACT)
      assert.equal(params[1],head)
      const d = params[0].data
      if (d==='0xffa1ad74') return {id,result:abi(32,15)+'534943457363726f772d302e332e30'.padEnd(64,'0')}
      if (d==='0xfdc3d8d7') return {id,result:abi(3)}
      const second = d.endsWith(w(2))
      return {id,result:abi(101,202,second?0:1000000,200000,1000,1500,50,second?5:1,111,222,0)}
    })
    return Response.json(responses.reverse())
  })
  const b = await readBoard('https://busy.example')
  assert.equal(b.fallback,true)
  assert.deepEqual(b.tasks.map(x=>[x.id,x.amount]),[[2,null],[1,1000000n]])
  assert.ok(requested.includes('eth_getLogs'))
})

test('Base mainnet smoke test',{skip:process.env.LIVE !== '1'},async()=>{
  const b = await readBoard()
  assert.ok(b.total >= 4)
  const first = b.last ? await readBoard('',b.last) : b
  assert.ok(first.tasks.some(t=>t.id===1))
  for (const t of first.tasks.filter(t=>t.id<=4)) {
    assert.equal(t.status,'Accepted')
    assert.equal(t.amount,t.id===1 ? 1000000n : 5000000n)
    assert.ok(t.postTx || t.paidTx)
  }
  console.log('Base block',first.head,'via',first.source)
})
