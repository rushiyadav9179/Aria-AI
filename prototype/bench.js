// Use only synthetic mono PCM16 16 kHz WAV fixtures. No microphone recording.
const {readFileSync}=require('node:fs')
const {setTimeout:wait}=require('node:timers/promises')
const {connect,safe}=require('./live')
const [path,model=process.env.ARIA_LIVE_MODEL||'gemini-3.1-flash-live-preview',setting='400',chunk='20',repeat='3']=process.argv.slice(2)
const wav=readFileSync(path)
const offset=wav.indexOf('data')+8
if(offset<8||wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt32LE(24)!==16000||wav.readUInt16LE(34)!==16) throw Error('Use mono 16k PCM16')
const pcm=wav.subarray(offset,offset+wav.readUInt32LE(offset-4))
let last=0
for(let i=0;i<pcm.length-1;i+=2)if(Math.abs(pcm.readInt16LE(i))>350)last=i+2
const ms=Number(chunk),size=ms*32
const buf=Buffer.alloc(Math.ceil(pcm.length/size)*size)
pcm.copy(buf)
const now=()=>performance.now()
let session,ready=false,error,turn
function event(type,data){
  if(type==='ready')ready=true
  if(!turn)return
  if(type==='audio')turn.audio??=now()
  if(type==='input'||type==='interim')turn.transcript??=now()
  if(type==='input')turn.input+=data
  if(type==='output')turn.output+=data
  if(type==='done')turn.done=true
}
async function run(){
  console.log(model,setting,ms)
  session=await connect({model,silence:Number(setting),baseline:setting==='default'},event,e=>error=e)
  const deadline=now()+12000
  while(!ready&&!error&&now()<deadline)await wait(10)
  if(!ready)throw Error(error||'Setup timed out')
  const times=[]
  for(let j=0;j<Number(repeat);j++){
    turn={input:'',output:''}
    const start=now()
    let end,peak=0
    for(let i=0;!turn.done&&!error&&now()-start<35000;i+=size){
      const target=start+i/32
      await wait(Math.max(0,target-now()))
      peak=Math.max(peak,now()-target)
      if(i<last&&i+size>=last)end=now()-(i+size-last)/32
      session.audio(i<buf.length?buf.subarray(i,i+size):Buffer.alloc(size))
    }
    if(error)throw Error(error)
    const latency=Math.round(turn.audio-end)
    if(!Number.isFinite(latency)||latency<0){
      console.log({completed:times,prematureOrMissing:j+1})
      throw Error('Missing or premature response')
    }
    console.log({turn:j+1,firstAudio:latency,firstTranscriptFromStart:Math.round(turn.transcript-start),maxSendSlip:Math.round(peak),input:turn.input,output:turn.output})
    if(!turn.done||!Number.isFinite(latency)||latency<0)throw Error('Missing or premature response')
    times.push(latency)
    await wait(250)
  }
  const sorted=[...times].sort((a,b)=>a-b)
  const mid=Math.floor(times.length/2)
  console.log({times,median:(sorted[mid]+sorted[times.length-1-mid])/2,max:sorted.at(-1)})
}
run().catch(e=>{console.error(safe(e));process.exitCode=1}).finally(()=>session?.close())