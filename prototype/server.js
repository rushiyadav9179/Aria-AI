const express=require('express')
const {WebSocketServer}=require('ws')
const {connect,safe,tones}=require('./live')
function serve(port=3013,open=connect){
  const app=express()
  app.use(express.static(__dirname+'/public'))
  const server=app.listen(port,'127.0.0.1')
  const sockets=new WebSocketServer({server,path:'/live',maxPayload:8192,
    verifyClient:({origin,req})=>{
      const host='127.0.0.1:'+server.address().port
      return origin==='http://'+host && req.headers.host===host
    }})
  sockets.on('connection',ws=>{
    let live,started=false,closed=false,ready=false,preview=false
    let frames=0,first=true,speechEnd
    const arrivals=new Float64Array(256)
    const timer=setTimeout(()=>fail('Gemini setup timed out'),18000)
    function cleanup(){
      if(closed)return
      closed=true
      clearTimeout(timer)
      live?.close()
    }
    function fail(reason){
      if(closed)return
      if(ws.readyState===1)ws.send(JSON.stringify({type:'error',data:reason}))
      cleanup()
      ws.close()
    }
    function emit(type,data){
      if(closed||ws.readyState!==1)return
      if(type==='ready'){
        clearTimeout(timer)
        ready=true
        if(preview)live.text('Say only: Hello, I am Aria from Aura Skincare. How can I help you today?')
      }
      if(type==='interrupt'||type==='done')first=true
      if(type==='audio'&&first){
        first=false
        const at=performance.now()
        ws.send(JSON.stringify({type:'first',data:{at,frames,speechEnd,provider:speechEnd==null?null:at-speechEnd}}))
        speechEnd=undefined
      }
      if(ws.bufferedAmount>240000)return fail('Slow browser connection')
      ws.send(type==='audio'?data:JSON.stringify({type,data}))
      if(type==='done'&&preview)cleanup()
    }
    ws.on('close',cleanup)
    ws.on('error',cleanup)
    ws.on('message',async (b,binary)=>{
      if(closed)return
      try{
        if(binary){
          if(!ready||preview||b.length!==640)return fail('Unexpected PCM frame')
          arrivals[++frames%256]=performance.now()
          live.audio(b)
          return
        }
        const msg=JSON.parse(b.toString())
        if(msg.type==='sync'){
          emit('sync',{sent:msg.sent,at:performance.now(),frames})
        }else if(msg.type==='endpoint'&&ready&&Number.isInteger(msg.frame)&&msg.frame>0&&msg.frame<=frames&&frames-msg.frame<256){
          speechEnd=arrivals[msg.frame%256]
        }else if(!started&&msg.type==='start'){
          started=true
          preview=msg.preview===true
          live=await open({voice:msg.voice,tone:msg.tone},emit,fail)
          if(closed)live.close()
        }else if(ready&&!preview&&msg.type==='tone'&&tones.includes(msg.tone)){
          live.tone(msg.tone)
          emit('event','Requested '+msg.tone+' tone for next reply')
        }else fail('Invalid request')
      }catch(e){fail(safe(e))}
    })
  })
  return server
}
if(require.main===module){
  const server=serve()
  server.on('listening',()=>console.log('Open http://127.0.0.1:3013'))
}
module.exports={serve}