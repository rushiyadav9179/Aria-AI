// Final transcription events contain deltas. Interim activity is a replaceable hypothesis.
class Transcript {
  final=''
  draft=''
  add(text,partial=false){
    if(partial)this.draft=text
    else{
      // Some providers repeat the whole phrase as it grows. Keep repeated tokens
      // (including digits) when there is no evidence of a cumulative phrase.
      if(this.final.trim().length>=5 && text.startsWith(this.final))this.final=text
      else this.final+=text
      this.draft=''
    }
    return this.draft.startsWith(this.final)?this.draft:this.final+this.draft
  }
}
if(typeof module!=='undefined')module.exports=Transcript