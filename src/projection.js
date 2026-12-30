/* Shared rendering contract for the acting player. Room authentication and
 * publishing to spectators stay entirely on the server. */
;((T)=>{
  'use strict'
  const publicPlayer=(a,own)=>({
    school:a.school,turns:a.turns,stock:a.stock,points:a.points,won:a.won,discard:a.discard,
    frozen:a.frozen,pending:a.pending,held:a.held,gate:a.gate,delay:a.delay,impro:a.impro,
    deckCount:a.deck.length,handCount:a.hand.length,legendCount:a.legends.length,hasFlare:!!a.flare,
    ...(own?{hand:a.hand,legends:a.legends,flare:a.flare}:{})
  })
  function visible(s,seat) {
    return {
      mode:s.mode,turnNo:s.turnNo,active:T.pilot(s),ap:s.ap,allowance:s.allowance,over:s.over,b:s.b,
      ...(s.team?{team:true,owner:s.active}:{}),
      goals:s.goals,next:s.next,turn:s.turn,initial:s.initial,extraTurn:s.extraTurn,last:s.last,
      trigger:s.trigger,reason:s.reason,winners:s.winners,
      players:s.players.map((a,i)=>publicPlayer(a,i===seat)),
      legendCount:s.legends.length,flareCount:s.flares.length,taskCount:s.taskDeck.length,
      usedLegends:s.usedLegends,usedFlares:s.usedFlares
    }
  }
  function promptFor(q) {
    const board=q.kind!=='dir'&&q.options.some(o=>o.at!==undefined)
    // Only an authenticated actor with an effect in progress may see its targets.
    // Ordinary placement, formation matching and all pre-cast costs stay blind.
    const show=board&&['summon','thaw','warp','flare'].includes(q.meta?.mode)
    const targets=show?[...new Set(q.options.map(o=>o.at).filter(n=>T.valid.has(n)))]:undefined
    return {label:q.label,kind:q.kind,optional:q.optional,board,meta:q.meta,targets,
      options:board?[]:q.options.filter(o=>o.v!==null).map(({v,label})=>({v,label}))}
  }
  const pendingView=(r,live)=>({live,command:r.command,...(r.s.team?{actor:r.actor}:{}),
    ...(r.actors?{actors:r.actors}:{}),
    prompt:promptFor(r.prompt),log:r.log,notes:r.notes,fallen:r.fallen,cues:r.cues,fx:r.fx})
  T.projection={visible,promptFor,pendingView}
})(globalThis.TK)
