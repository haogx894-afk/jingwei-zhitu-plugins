import test from 'node:test'
import assert from 'node:assert/strict'
import { readDemAsset } from '../plugin/demTransfer.js'

const size = 9 * 1024 * 1024 + 7, etag = '"immutable-version"'
const source = () => new Response(null, {headers: {'content-length':String(size),'etag':etag,'accept-ranges':'bytes'}})
const pattern = i => i % 251
const fetchRange = async (_url, options) => {
  assert.equal(options.headers['If-Match'],etag)
  const [,a,b] = options.headers.Range.match(/bytes=(\d+)-(\d+)/)
  const start=Number(a), end=Number(b)
  return new Response(Uint8Array.from({length:end-start+1},(_,i)=>pattern(i+start)), {status:206,headers:{'etag':etag,'content-range':`bytes ${start}-${end}/${size}`}})
}
test('approved asset parallel ranges reconstruct exact bytes and account for the full budget', async () => {
  let count=0,calls=0
  const result=await readDemAsset(new URL('https://example.test/data.tif'),source(),async (...args)=>{calls++;return fetchRange(...args)},new AbortController().signal,n=>{count+=n})
  assert.equal(calls,10);assert.equal(count,size);assert.equal(result.length,size)
  for(let i=0;i<size;i++)assert.equal(result[i],pattern(i))
})
for(const broken of ['version','range','status','truncated']) test(`range ${broken} fails closed without delivering a partial asset`,async()=>{
  await assert.rejects(readDemAsset(new URL('https://example.test/data.tif'),source(),async (...args)=>{
    const r=await fetchRange(...args)
    if(broken==='version')r.headers.set('etag','"changed"')
    if(broken==='range')r.headers.set('content-range','bytes 0-1/2')
    if(broken==='status')return new Response(null,{status:200})
    if(broken==='truncated')return new Response(new Uint8Array([0]),{status:206,headers:r.headers})
    return r
  },new AbortController().signal,()=>{}),/不匹配|不完整/)
})
test('cancel and total budget failure abort all ranges without a retry',async()=>{
  const stop=new AbortController();stop.abort(Error('canceled'))
  await assert.rejects(readDemAsset(new URL('https://example.test/data.tif'),source(),fetchRange,stop.signal,()=>{}),/canceled/)
  await assert.rejects(readDemAsset(new URL('https://example.test/data.tif'),source(),fetchRange,new AbortController().signal,()=>{throw Object.assign(Error('budget'),{status:413})}),/budget/)
})

test('a transient transport failure retries only its exact immutable range', async () => {
  let count=0; const requests=[]
  const result=await readDemAsset(new URL('https://example.test/data.tif'),source(),async (...args)=>{
    requests.push(args[1].headers.Range)
    if(requests.length===1)throw new TypeError('fetch failed')
    return fetchRange(...args)
  },new AbortController().signal,n=>{count+=n})
  assert.equal(requests.filter(r=>r==='bytes=0-1048575').length,2)
  assert.equal(requests.length,11);assert.equal(count,size)
  for(let i=0;i<size;i++)assert.equal(result[i],pattern(i))
})
test('persistent transport failure is bounded to three attempts per interval', async () => {
  const counts=new Map()
  await assert.rejects(readDemAsset(new URL('https://example.test/data.tif'),source(),async (_url,options)=>{
    const range=options.headers.Range;counts.set(range,(counts.get(range)||0)+1)
    throw new TypeError('fetch failed')
  },new AbortController().signal,()=>{}),/fetch failed/)
  assert.ok([...counts.values()].every(n=>n<=3))
})
