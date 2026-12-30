/* The room owns the deadline. Browser timers only display and resync it. */
;((T)=>{
  'use strict'
  const limits=[60,120,180,300,600,0]
  const defaultLimit=180
  const label=limit=>limit?limit/60+' 分钟':'不限时'
  const format=ms=>{
    const seconds=Math.max(0,Math.ceil(ms/1000))
    return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
  }
  function localDeadline({deadline,serverNow},sent,received) {
    return deadline&&Number.isFinite(serverNow)?received+(deadline-serverNow)-Math.max(0,received-sent)/2:null
  }
  T.clock={limits,defaultLimit,label,format,localDeadline}
})(globalThis.TK)
