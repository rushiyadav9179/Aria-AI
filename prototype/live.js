const {GoogleGenAI, Type, Modality} = require('@google/genai')
const preferredModel=process.env.ARIA_LIVE_MODEL||'gemini-3.1-flash-live-preview'
const voices = ['Kore','Aoede']
const tones = ['Friendly','Formal','Empathetic']
const styles={
  Friendly:'Use conversational wording and a light, welcoming voice.',
  Formal:'Use precise, courteous full sentences without contractions or casual phrases.',
  Empathetic:'Begin by acknowledging the customer’s concern, then give the answer gently.'
}
const tool = {
  name:'get_order_details',
  description:'Look up an order only after the caller provides its ID and last four phone digits.',
  parameters:{type:Type.OBJECT, properties:{
    order_id:{type:Type.STRING,description:'Order identifier in ORD-123 format'},
    phone_digits:{type:Type.STRING,description:'Last four phone digits, exactly four characters'}
  },required:['order_id','phone_digits']}
}
function lookup({order_id, phone_digits}={}) {
  return order_id === 'ORD-103' && phone_digits === '1177'
    ? {verified:true,status:'Processing'} : {verified:false,error:'Verification failed'}
}
function safe(error) {
  const msg=String(error?.message || error || 'Unknown provider error')
    .replaceAll(process.env.GEMINI_API_KEY || '\u0000', '[redacted]')
    .replace(/AIza[\w-]+|(?:wss|https):\/\/\S+/gi,'[redacted]').slice(0,450)
  return (/quota|exhausted|429|rate.limit/i.test(msg)?'Quota/rate limit: ':'Gemini: ')+msg
}
function config(voice,tone,model=preferredModel||'',silence=400,baseline=false) {
  if(!voices.includes(voice)||!tones.includes(tone)) throw Error('Invalid settings')
  return {
    ...(!baseline && {
      realtimeInputConfig:{automaticActivityDetection:{
        disabled:false,startOfSpeechSensitivity:'START_SENSITIVITY_HIGH',
        prefixPaddingMs:120,silenceDurationMs:silence
      }},
      ...(model.startsWith('gemini-2.5-') && {thinkingConfig:{thinkingBudget:0}})
    }),
    responseModalities:[Modality.AUDIO],
    speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}},
    inputAudioTranscription:{},outputAudioTranscription:{},
    tools:[{functionDeclarations:[tool]}],
    systemInstruction:`You are Aria, a warm, professional Aura Skincare customer support representative.
Reply briefly in the customer's current language: English, Hindi or conversational Hinglish. For Hindi questions, answer in natural Hindi with Hindi vocabulary, not mixed English. Switch languages immediately when the caller does. Initial style (${tone}): ${styles[tone]}
The latest style update overrides this initial style from the next reply onward. Never mention style or output labels.
Shipping is free from ₹499 inclusive, otherwise ₹50. Delivery takes 3–5 business days.
Whenever discussing returns, explicitly state ALL conditions even if the customer mentioned some: within seven days, unopened, unused, in original packaging.
Give only the requested fact in one short sentence. Do not upsell, suggest extra items or ask unrelated follow-ups. These are the only known policies. Never guess other policies or order information.
For a policy question never request personal information or do an order lookup. For Hinglish return questions say exactly: "Saat din ke andar return ho sakta hai agar product unopened aur unused hai aur original packaging mein hai."
Only for a specific order status lookup ask for any missing order ID and last four phone digits. Never ask for a full phone number. Never guess either.
Call get_order_details with both and only reveal status on verified success. On failure ask to check both, without hints.`
  }
}
async function connect({voice='Kore',tone='Friendly',model=preferredModel,silence=400,baseline=false},emit,fail) {
  if(!process.env.GEMINI_API_KEY || !model) throw Error('Missing Gemini configuration')
  const ai=new GoogleGenAI({apiVersion:'v1beta',apiKey:process.env.GEMINI_API_KEY})
  let session, stopped=false
  function message(m){
    if(stopped) return
    try {
      if(m.setupComplete) emit('ready',model)
      if(m.goAway) emit('event','Session ending soon')
      if(m.toolCallCancellation) emit('event','Tool call cancelled')
      const c=m.serverContent
      if(c?.interrupted) emit('interrupt')
      if(c?.interimInputTranscription?.text) emit('interim',c.interimInputTranscription.text)
      if(c?.inputTranscription?.text) emit('input',c.inputTranscription.text)
      if(c?.outputTranscription?.text) emit('output',c.outputTranscription.text)
      for(const p of c?.modelTurn?.parts||[]) {
        if(p.inlineData?.mimeType?.startsWith('audio/pcm')) emit('audio',Buffer.from(p.inlineData.data,'base64'))
      }
      for(const {name,id,args} of m.toolCall?.functionCalls||[]){
        const response=name===tool.name ? lookup(args||{}) : {error:'Unsupported tool'}
        session.sendToolResponse({functionResponses:[{name,id,response}]})
        emit('tool',name+' · '+(response.verified?response.status:response.error))
      }
      if(c?.generationComplete) emit('generated')
      if(c?.turnComplete) emit('done')
    } catch(e){fail(safe(e))}
  }
  session=await ai.live.connect({model,config:config(voice,tone,model,silence,baseline),callbacks:{
    onmessage:m=>setImmediate(()=>message(m)),
    onerror:e=>{if(!stopped) fail(safe(e))},
    onclose:e=>{if(!stopped) fail(safe('Closed '+e.code+' '+e.reason))}
  }})
  return {
    audio:b=>session.sendRealtimeInput({audio:{data:b.toString('base64'),mimeType:'audio/pcm;rate=16000'}}),
    text:text=>session.sendRealtimeInput({text}),
    tone:t=>session.sendClientContent({turns:[{role:'user',parts:[{text:'Style update for all subsequent answers: '+styles[t]+' Wait silently for my next question.'}]}],turnComplete:false}),
    close(){stopped=true;session.close()}
  }
}
module.exports={connect,lookup,config,tones,voices,safe}