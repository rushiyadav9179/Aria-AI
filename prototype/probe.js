const {connect,safe}=require('./live')
let live,ended=false,bytes=0,verified=false,after=0,transcript=''
const timer=setTimeout(()=>finish('Timed out'),30000)
function finish(error){
  if(ended)return
  ended=true
  clearTimeout(timer)
  console.log(error||'Completed',{bytes,verified,after,transcript})
  process.exitCode=error?1:0
  live?.close()
}
connect({model:process.argv[2],voice:process.argv[3]},(type,data)=>{
  if(type==='ready'){
    console.log('Ready',data)
    live.text('Please look up my order ORD-103. My last four phone digits are 1177. What is its status?')
  }
  if(type==='tool'){console.log(data);verified=data.endsWith('Processing')}
  if(type==='audio'){bytes+=data.length;if(verified)after+=data.length}
  if(type==='output')transcript+=data
  if(type==='done')finish(after?null:'No verified audio continuation')
},finish).then(s=>{live=s;if(ended)s.close()}).catch(e=>finish(safe(e)))