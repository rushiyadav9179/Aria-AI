const $=id=>document.getElementById(id)
const tone=()=>document.querySelector('[name=tone]:checked').value
let active
function log(text,error=false){
  const p=document.createElement('p')
  p.textContent=new Date().toLocaleTimeString()+'  '+text
  if(error)p.className='error'
  $('events').append(p)
  $('events').scrollTop=$('events').scrollHeight
}
const labels={capture:'Frame → JS',up:'Upload estimate',detect:'Speech end detection',provider:'Relay → Gemini → relay',down:'Download estimate',buffer:'Audio → output',total:'Speech end → output',text:'Speech start → text'}
function stats(c){
  $('metrics').replaceChildren(...Object.entries(labels).map(([k,label])=>{
    const item=document.createElement('div'),value=document.createElement('b')
    value.textContent=c.metrics[k]==null?'–':Math.round(c.metrics[k])
    item.append(label+' ',value)
    return item
  }))
}
function line(c,type,text){
  const who=type==='interim'?'input':type
  const box=$('transcript')
  if(!c.rows[who]){
    const p=document.createElement('p'),b=document.createElement('strong'),node=document.createTextNode('')
    b.textContent=who==='input'?'You  ':'Aria  '
    p.append(b,node)
    box.append(p)
    c.rows[who]={node,words:new Transcript()}
  }
  const {node,words}=c.rows[who]
  node.data=words.add(text,type==='interim')
  box.scrollTop=box.scrollHeight
  if(c.startAt!=null&&c.metrics.text==null){
    c.metrics.text=performance.now()-c.startAt
    stats(c)
  }
}
function controls(busy){
  for(const id of ['start','preview','voice'])$(id).disabled=busy
  $('end').disabled=!busy
  $('connection').textContent=busy?'Connecting…':'Disconnected'
  $('connection').className=''
  $('state').textContent=busy?'Connecting…':'Ready to call'
}
function stop(c,reason){
  if(!c||active!==c)return
  active=null
  clearTimeout(c.timer)
  clearInterval(c.ping)
  $('level').value=0
  $('db').textContent='– dBFS'
  c.stream?.getTracks().forEach(t=>t.stop())
  c.ws?.close()
  c.rec?.close()
  c.out?.close()
  controls(false)
  log(reason||'Session ended',!!reason)
}
function clearAudio(c){
  c.player.port.postMessage({turn:++c.turn})
  c.pending=c.speaking=false
  c.arrival=null
}
function frame(c,{pcm,seq,at,clips}){
  if(active!==c)return
  const now=performance.now()
  if(c.seq!=null&&seq!==c.seq+1)c.gaps++
  c.seq=seq
  c.clips+=clips
  let sum=0
  const view=new DataView(pcm)
  for(let i=0;i<640;i+=2)sum+=(view.getInt16(i,true)/32768)**2
  const db=10*Math.log10(Math.max(sum/320,1e-10))
  // Map worklet frame end to the browser clock using a simultaneous context sample.
  const end=now+(at-c.rec.currentTime)*1000
  if(!c.endpointSent)c.metrics.capture=20+now-end
  if(seq%5===0){
    $('level').value=60+db
    $('db').textContent=Math.round(db)+' dBFS'
    $('transport').textContent='PCM 16 kHz mono · 20 ms · sent '+c.sent+' · relay acknowledged '+(c.ack??0)+
      ' · frame gaps '+c.gaps+' · clipped samples '+c.clips+' · peak socket backlog '+c.backlog+' B · sync RTT '+(c.rtt?.toFixed(1)??'–')+' ms'
    if(seq%25===0)stats(c)
  }
  if(!c.ready||c.ws.readyState!==1)return
  if(c.gaps&&!c.warned){c.warned=true;log('Capture sequence discontinuity',true)}
  c.backlog=Math.max(c.backlog,c.ws.bufferedAmount)
  if(c.ws.bufferedAmount>16000)return stop(c,'Audio upload stalled for over 500 ms')
  c.ws.send(pcm)
  c.sent++
  const loud=db>Math.max(-47,Math.min(-31,c.floor+12))
  if(!loud)c.floor=0.97*c.floor+0.03*Math.max(-65,db)
  c.count=loud?c.count+1:0
  if(loud){c.last=end;c.lastFrame=c.sent;c.lastSent=now}
  if(c.count===3&&!c.talking){
    c.talking=true
    if(!c.startAt||c.answered){
      c.startAt=end-60
      c.endpointSent=null
      c.metrics={capture:c.metrics.capture,up:c.metrics.up}
      c.answered=false
    }
    c.endTime=null
    if(c.pending){
      clearAudio(c)
      c.drop=!c.complete
      log('Speech detected · playback cleared')
    }
    $('state').textContent='Listening'
  }
  if(c.talking&&c.sent-c.lastFrame>=15){
    c.talking=false
    c.endTime=c.last
    c.endpointSent=c.lastSent
    c.metrics.detect=now-c.last
    c.ws.send(JSON.stringify({type:'endpoint',frame:c.lastFrame}))
    if(!c.speaking)$('state').textContent='Thinking'
    stats(c)
  }
}
function sync(c){
  if(active===c&&c.ws.readyState===1)c.ws.send(JSON.stringify({type:'sync',sent:performance.now()}))
}
function incoming(c,data){
  if(active!==c)return
  const now=performance.now()
  if(data instanceof ArrayBuffer){
    if(!c.drop){
      if(c.complete){clearAudio(c);c.complete=false}
      if(c.arrival==null&&c.offset!=null&&c.relayAt!=null)c.metrics.down=now-(c.relayAt-c.offset)
      c.arrival??=now
      c.pending=true
      c.player.port.postMessage(new Int16Array(data),[data])
    }
    return
  }
  const m=JSON.parse(data)
  switch(m.type){
    case 'sync':{
      const {sent,at,frames}=m.data
      const rtt=now-sent
      if(c.rtt==null||rtt<c.rtt){c.rtt=rtt;c.offset=at-(sent+now)/2}
      if(!c.endpointSent)c.metrics.up=at-c.offset-sent
      c.ack=frames
      break
    }
    case 'first':
      c.metrics.provider=m.data.provider
      c.relayAt=m.data.at
      if(c.offset!=null&&m.data.speechEnd!=null&&c.endpointSent!=null)
        c.metrics.up=m.data.speechEnd-c.offset-c.endpointSent
      c.answered=true
      stats(c)
      break
    case 'ready':
      c.ready=true
      $('connection').textContent='Connected'
      $('connection').className='online'
      $('state').textContent=c.preview?'Thinking':'Listening'
      log(m.data+' · '+$('voice').value)
      if(!c.preview&&tone()!==c.tone)updateTone()
      break
    case 'input':case 'interim':case 'output':line(c,m.type,m.data);break
    case 'interrupt':
      clearAudio(c)
      c.drop=false
      c.rows={}
      $('state').textContent='Listening'
      log('Gemini interrupted · playback cleared')
      break
    case 'generated':
      if(c.pending)c.player.port.postMessage('end')
      break
    case 'done':
      c.rows={}
      c.drop=false
      c.complete=true
      if(c.pending||c.preview)c.player.port.postMessage('end')
      break
    case 'error':stop(c,m.data);break
    default:log(m.data)
  }
}
function playback(c,data){
  if(active!==c)return
  if(data==='overflow')return stop(c,'Playback buffer full')
  if(data.turn!==c.turn)return
  if(data.drained){
    if(c.preview)return stop(c,c.pending?null:'Preview returned no audio')
    c.pending=c.speaking=false
    $('state').textContent='Listening'
  }else if(c.pending){
    c.speaking=true
    $('state').textContent='Speaking'
    const stamp=c.out.getOutputTimestamp?.()
    const heard=stamp?.performanceTime?stamp.performanceTime+(data.at-stamp.contextTime)*1000:
      performance.now()+(data.at-c.out.currentTime+(c.out.outputLatency||0))*1000
    c.metrics.buffer=heard-c.arrival
    if(c.endTime!=null){
      c.metrics.total=heard-c.endTime
      $('latency').textContent=Math.round(c.metrics.total)
      log('End → output '+Math.round(c.metrics.total)+' ms · provider '+(c.metrics.provider==null?'–':Math.round(c.metrics.provider))+' ms · queued '+data.queued+' ms')
      c.endTime=null
    }else if(!c.preview){
      $('latency').textContent='–'
      log('No reliable speech endpoint for this response')
    }
    stats(c)
  }
}
async function start(preview){
  if(active)return
  const c=active={preview,count:0,tone:tone(),metrics:{},rows:{},sent:0,gaps:0,clips:0,backlog:0,turn:0,floor:-55}
  controls(true)
  stats(c)
  $('transport').textContent=''
  $('mic').textContent=preview?'Preview · mic off':'Waiting for microphone'
  $('transcript').replaceChildren()
  $('latency').textContent='–'
  let stage='Audio output'
  try{
    c.out=new AudioContext({sampleRate:24000,latencyHint:'interactive'})
    if(!preview)c.rec=new AudioContext({latencyHint:'interactive'})
    await Promise.all([c.out,c.rec].filter(Boolean).map(async ctx=>{
      await ctx.resume()
      await ctx.audioWorklet.addModule('audio.js')
    }))
    if(active!==c)return
    c.player=new AudioWorkletNode(c.out,'player',{numberOfInputs:0,outputChannelCount:[1]})
    c.player.connect(c.out.destination)
    c.player.port.onmessage=e=>playback(c,e.data)
    c.player.port.postMessage(+$('speed').value)
    c.player.port.postMessage({direct:$('direct').checked})
    if(!preview){
      stage='Microphone'
      $('state').textContent='Allow microphone'
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1},sampleRate:{ideal:48000},echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
      if(active!==c)return stream.getTracks().forEach(t=>t.stop())
      c.stream=stream
      const track=stream.getAudioTracks()[0],settings=track.getSettings()
      if(c.rec.sampleRate<16000)throw Error('Capture context below 16 kHz')
      $('mic').textContent='Track '+(settings.sampleRate??'?')+' Hz · '+(settings.channelCount??'?')+' ch · context '+c.rec.sampleRate+' Hz · echo '+(settings.echoCancellation??'?')+' · noise '+(settings.noiseSuppression??'?')+' · gain '+(settings.autoGainControl??'?')
      track.onmute=()=>log('Microphone muted',true)
      track.onunmute=()=>log('Microphone resumed')
      stream.getAudioTracks()[0].onended=()=>stop(c,'Microphone disconnected')
      const capture=new AudioWorkletNode(c.rec,'capture',{channelCount:1,channelCountMode:'explicit'})
      c.rec.createMediaStreamSource(stream).connect(capture).connect(c.rec.destination)
      capture.port.onmessage=e=>frame(c,e.data)
      capture.onprocessorerror=()=>stop(c,'Microphone processor error')
    }
    stage='Connection'
    c.player.onprocessorerror=()=>stop(c,'Playback processor error')
    $('state').textContent='Connecting…'
    const ws=c.ws=new WebSocket('ws://'+location.host+'/live')
    ws.binaryType='arraybuffer'
    ws.onopen=()=>{
      if(active!==c)return
      ws.send(JSON.stringify({type:'start',preview,voice:$('voice').value,tone:c.tone}))
      sync(c)
      c.ping=setInterval(()=>sync(c),1000)
    }
    ws.onmessage=e=>incoming(c,e.data)
    ws.onerror=()=>stop(c,'WebSocket error')
    ws.onclose=()=>stop(c,'Connection closed')
    if(preview)c.timer=setTimeout(()=>stop(c,'Preview timed out'),30000)
  }catch(e){stop(c,stage+' · '+e.name+' '+e.message)}
}
function updateTone(){
  if(active?.ready&&!active.preview)active.ws.send(JSON.stringify({type:'tone',tone:tone()}))
}
document.querySelectorAll('[name=tone]').forEach(r=>r.onchange=updateTone)
$('speed').oninput=()=>{
  const value=+$('speed').value
  $('rate').textContent=value.toFixed(1)+'x'
  active?.player?.port.postMessage(value)
}
$('direct').onchange=()=>active?.player?.port.postMessage({direct:$('direct').checked})
$('start').onclick=()=>start(false)
$('preview').onclick=()=>start(true)
$('end').onclick=()=>stop(active)
window.onpagehide=()=>stop(active)