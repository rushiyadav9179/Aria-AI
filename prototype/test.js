const test=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const {WebSocket}=require('ws')
const {lookup,safe,config}=require('./live')
const {serve}=require('./server')
test('No partial verification or status leakage',()=>{
  assert.deepEqual(lookup({order_id:'ORD-103',phone_digits:'1177'}),{verified:true,status:'Processing'})
  for(const args of [{},{order_id:'ORD-103'},{phone_digits:'1177'},{order_id:'ORD-102',phone_digits:'1177'},{order_id:'ORD-103',phone_digits:'11770'}]){
    assert.deepEqual(lookup(args),{verified:false,error:'Verification failed'})
  }
})
test('Settings limited to provider voices and allowed tones',()=>{
  for(const v of ['Kore','Aoede'])for(const t of ['Formal','Friendly','Empathetic']){
    assert.match(config(v,t).systemInstruction,new RegExp(t))
    assert.equal(config(v,t).speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,v)
  }
  assert.throws(()=>config('other','Friendly'))
  assert.throws(()=>config('Kore','other'))
})
test('Errors classify quota and strip secrets',()=>{
  assert.match(safe('429 RESOURCE_EXHAUSTED'),/Quota/)
  assert.doesNotMatch(safe('wss://example/?key=secret AIzaXYZ'),/secret|XYZ/)
})
const registry={}
require('node:vm').runInNewContext(require('node:fs').readFileSync(__dirname+'/public/audio.js','utf8'),{
  registerProcessor:(k,v)=>registry[k]=v,currentTime:0,sampleRate:16000,
  AudioWorkletProcessor:class{port={postMessage(){}}}
})
test('Capture clips PCM and spans render blocks',()=>{
  const c=new registry.capture()
  let frame
  c.port.postMessage=x=>frame=Array.from(new Int16Array(x.pcm))
  c.process([[[-2,2,0.5]]])
  c.process([[new Float32Array(317)]])
  assert.equal(frame.length,320)
  assert.deepEqual(frame.slice(0,3),[-32768,32767,16384])
})
for(const speed of [0.7,1,1.3])test('Playback duration and pitch at '+speed,()=>{
  const p=new registry.player()
  const send=data=>p.port.onmessage({data})
  send(speed)
  send(Int16Array.from({length:24000},(_,i)=>20000*Math.sin(2*Math.PI*230*i/24000)))
  send('end')
  let crossings=0,prev=0,n=0
  while(p.grain()){
    for(const x of p.block){if(x>0&&prev<=0)crossings++;prev=x;n++}
    assert.ok(n<40000)
  }
  assert.ok(Math.abs(n-24000/speed)<960)
  assert.ok(Math.abs(crossings*24000/n-230)<6)
  send(new Int16Array(4096).fill(12000))
  send('clear')
  assert.equal(p.grain(),false)
})
test('Loopback relay streams binary, changes tone, closes and protects files',async t=>{
  const calls=[]
  const server=serve(0,async(opts,emit)=>{
    setImmediate(()=>emit('ready','mock'))
    return {audio:b=>emit('audio',b),tone:v=>calls.push(v),close:()=>calls.push('closed')}
  })
  t.after(()=>server.close())
  await once(server,'listening')
  const host='127.0.0.1:'+server.address().port
  const origin='http://'+host
  for(const path of ['/.env','/server.js','/live.js'])assert.equal((await fetch(origin+path)).status,404)
  const bad=new WebSocket('ws://'+host+'/live',{origin:'https://example.org'})
  assert.match((await once(bad,'error'))[0].message,/401/)
  const ws=new WebSocket('ws://'+host+'/live',{origin})
  t.after(()=>ws.terminate())
  await once(ws,'open')
  ws.send('{"type":"start"}')
  assert.equal(JSON.parse((await once(ws,'message'))[0]).type,'ready')
  const packet=new Promise(resolve=>ws.on('message',(b,binary)=>{if(binary)resolve(b)}))
  ws.send(Buffer.alloc(640))
  const header=JSON.parse((await once(ws,'message'))[0])
  assert.equal(header.type,'first')
  assert.equal(header.data.frames,1)
  assert.equal((await packet).length,640)
  ws.send('{"type":"tone","tone":"Formal"}')
  await once(ws,'message')
  ws.close()
  await once(ws,'close')
  await new Promise(resolve=>setTimeout(resolve,30))
  assert.deepEqual(calls,['Formal','closed'])
})
const Transcript=require('./public/transcript')
test('Partial revisions, incremental pieces, repeated digits and cumulative text',()=>{
  const text=new Transcript()
  assert.equal(text.add('आ',true),'आ')
  assert.equal(text.add('आप',true),'आप')
  assert.equal(text.add('आप'),'आप')
  assert.equal(text.add(' कैसे'),'आप कैसे')
  assert.equal(text.add('आप कैसे हैं'),'आप कैसे हैं')
  const digits=new Transcript()
  for(const x of ['1','1','7','7']) digits.add(x)
  assert.equal(digits.final,'1177')
})
function capture(rate,signal,block){
  let C
  require('node:vm').runInNewContext(require('node:fs').readFileSync(__dirname+'/public/audio.js','utf8'),{
    registerProcessor:(name,cls)=>{if(name==='capture')C=cls},sampleRate:rate,currentTime:0,
    AudioWorkletProcessor:class{port={}}
  })
  const c=new C(),frames=[]
  c.port.postMessage=m=>{assert.equal(m.seq,frames.length+1);frames.push(Buffer.from(m.pcm))}
  for(let i=0;i<signal.length;i+=block)c.process([[signal.subarray(i,i+block)]])
  return Buffer.concat(frames)
}
test('PCM16 little endian saturates and does not wrap',()=>{
  const a=new Float32Array(320)
  a.set([-1,1,0.5,-2,NaN])
  assert.equal(capture(16000,a,128).subarray(0,10).toString('hex'),'0080ff7f004000800000')
})
for(const rate of [44100,48000])test(rate+' Hz → 16 kHz exact count, continuity and filtering',()=>{
  const tone=f=>Float32Array.from({length:rate},(_,i)=>0.5*Math.sin(2*Math.PI*f*i/rate))
  const audio=capture(rate,tone(1000),128)
  assert.equal(audio.length,32000)
  assert.ok(audio.equals(capture(rate,tone(1000),203)))
  const rms=b=>Math.sqrt([...new Int16Array(b.buffer,b.byteOffset,b.length/2)].slice(100).reduce((a,v)=>a+v*v,0)/15900)
  assert.ok(Math.abs(rms(audio)-11585)<150)
  assert.ok(rms(capture(rate,tone(12000),128))<100)
})
test('Direct playback immediately renders short packets and isolates queued turns',()=>{
  const p=new registry.player(),send=data=>p.port.onmessage({data})
  const render=()=>{const out=new Float32Array(128);p.process([],[[out]]);return out[0]}
  send(new Int16Array(320).fill(16384))
  assert.equal(render(),0.5)
  send('end')
  send({turn:2})
  send(new Int16Array(320).fill(-8192))
  assert.equal(render(),-0.25)
  send({turn:3})
  assert.equal(render(),0)
  send({direct:false})
  send(new Int16Array(320).fill(8192))
  assert.equal(render(),0)
  send('end')
  assert.equal(render(),0.25)
})