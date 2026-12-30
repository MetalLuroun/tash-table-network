/* A first-person camera transmits only table gestures. Coordinates are cells
 * and compass directions, so differently sized boards show the same pose.
 * Never stall a real move on camera traffic or retry an obsolete gesture. */
;((T)=>{
  'use strict'
  function publisher(send) {
    let batch=null,timer=null,pulse=null,writing=false,last=''
    function reset(){
      clearTimeout(timer);clearTimeout(pulse)
      timer=pulse=batch=null;last=''
    }
    async function flush(){
      clearTimeout(timer);timer=null
      if(!batch||writing)return
      const payload=batch
      batch=null;writing=true
      try {await send(payload)}
      catch {if(!batch)last=''}
      finally {
        writing=false
        if(batch&&!timer)timer=setTimeout(flush,25)
      }
    }
    function record(room,view) {
      if(!room?.sharing||room.watching||room.phase!=='playing'){reset();return}
      const {id,version}=room
      const proposal=room.pending&&!room.pending.live?room.pending.command:null
      const signature=JSON.stringify([id,version,proposal,view])
      if(last===signature)return
      last=signature
      if(batch?.id!==id||batch.version!==version)batch={op:'preview',id,version,views:[]}
      batch.proposal=proposal
      batch.views.push(view)
      if(batch.views.length>12)batch.views.shift()
      if(!timer&&!writing)timer=setTimeout(flush,66)
      clearTimeout(pulse)
      if(view.selected||view.raised||view.arrow!=null||proposal||view.startWho!=null||Object.keys(view.orient).length)
        pulse=setTimeout(()=>{last='';record(room,view)},11000)
    }
    return {record,flush,reset}
  }
  T.camera={publisher}
})(globalThis.TK)
