/* Shared server logic for both the standalone Node service and a D1-backed
 * Worker. No browser entry point imports this file. One request = one proposal
 * against a specific revision. The storage adapter owns the atomic commit. */
;((T)=>{
  'use strict'
  class RoomError extends Error {
    constructor(message,status=400) {super(message);this.status=status}
  }
  function check(ok,msg='请求格式有误',status=400) {if(!ok) throw new RoomError(msg,status)}
  const ID=/^[a-f0-9]{16}$/
  const SECRET=/^[a-f0-9]{48}$/
  const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,'0')).join('')
  const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0]||1
  const digest=async key=>{
    check(typeof key==='string'&&SECRET.test(key),'此设备没有该房间的席位',403)
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
  }
  function profile(r) {
    const name=typeof r.name==='string'?r.name.trim():''
    check([...name].length>0&&[...name].length<=16&&!/[\u0000-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/u.test(name),'请输入 1 至 16 个字符的昵称')
    check(typeof r.school==='string'&&Object.hasOwn(T.schools,r.school),'请选择流派')
    return {name,school:r.school}
  }
  function restartClock(room,now,opening=false) {
    room.deadline=room.limit?now+room.limit*1000+(opening?2000:0):null
  }
  const begin=(room,seed,now,rematch=false)=>{
    restartClock(room,now,true)
    room.invite=null
    const n=room.people.length
    const first=rematch?(room.order[0]+1)%n:room.first==='guest'?1:room.first==='random'?randomSeed()%n:0
    room.order=room.people.map((_,i)=>(first+i)%n)
    if(rematch&&room.watchToken)room.watchToken=random(24)
    room.match={format:'tash-table/1',config:{schools:room.order.map(k=>room.people[k].school),mode:room.mode,seed,...(room.team?{team:true}:{})},commands:[]}
    room.index=0
    room.rematch=[]
    room.undoUsed=room.order.map(()=>0)
    room.resolving=null
    room.trail=[]
    room.active=room.mode==='high'?0:n-1
    room.over=false
  }
  const {visible,promptFor,pendingView}=T.projection
  const undoLimit=3
  // A request for a pre-cast cost or a discard order is private. Once a
  // card has entered play, keep its validated prefix through reconnects.
  const started=r=>['summon','warp','thaw','flare'].includes(r.command.type)&&r.prompt.meta.mode!=='before'
  function continuation(first,next) {
    const {picks,...action}=first,{picks:answers,...incoming}=next
    return JSON.stringify(action)===JSON.stringify(incoming)&&answers.length===picks.length+1&&
      picks.every((value,i)=>value===answers[i])
  }
  const publicEffect=(frame,r)=>T.logs({frames:[frame,r],index:1})[0]
  // Store cursors, never a second copy of a board or of private hands. If
  // several moves landed between polls, replay their public positions only.
  function rememberStep(room,h,r,now) {
    const trail=room.trail??=[]
    const last=trail.at(-1)
    const handoff=room.team&&room.active!==T.pilot(r.s)
    if(!handoff&&(!r.change.length||last?.index===h.index&&last.prefix!=null&&last.changes===r.change.length))return
    const cursor={version:room.version+1,index:h.index,prefix:r.done?null:r.command.picks.length,
      changes:r.change.length,deadline:room.deadline}
    if(room.team){
      cursor.pilot=T.pilot(r.s)
      cursor.relay=r.command.relay!=null
    }
    // A fast click can overtake a camera upload. The accepted summon itself
    // already makes this final face public. Do not save hand or hover data.
    const {type,id,f,at,anchor}=r.command
    if(room.watchToken&&!room.resolving&&type==='summon'&&f!=null)
      cursor.cast={time:now,actor:r.actor,id,f,at,anchor}
    trail.push(cursor)
    if(trail.length>12)trail.shift()
  }
  function missedSteps(room,h,seat,version,watching=false,auto=false) {
    const steps=[]
    for(const cursor of room.trail||[]) {
      const {index,prefix,deadline}=cursor
      if(cursor.version<=version||cursor.version>=room.version)continue
      const frame=h.frames[index]
      const pilot=cursor.pilot??frame?.s.active
      if(!frame||!watching&&pilot===seat||frame.s.over)continue
      const me=auto?pilot:seat
      let r=frame,live,pending
      if(prefix!=null) {
        const cmd=index===room.index?room.resolving:h.frames[index+1]?.command
        if(!cmd)continue
        const earlier={...cmd,picks:cmd.picks.slice(0,prefix)}
        if(!cursor.relay)delete earlier.relay
        r=T.run(frame.s,earlier)
        if(watching&&me===T.pilot(r.s))pending=pendingView(r,true)
        else live=publicEffect(frame,r)
      }
      steps.push({version:cursor.version,index,deadline,game:visible(r.s,me),changed:r.change,live,...(watching?{me,pending}:{})})
    }
    return steps
  }
  function finishEffect(room,h) {
    if(!room.resolving)return
    // The clock cannot be used to undo a public move. Decline remaining
    // optional effects and use a deterministic legal choice for forced ones.
    const r=T.run(T.frame(h).s,room.resolving,q=>q.optional?null:q.options[0].v)
    T.append(h,r)
    room.resolving=null
  }
  const summary=room=>({id:room.id,version:room.version,mode:room.mode,first:room.first,people:room.people,limit:room.limit||0,deadline:room.deadline||null,
    size:room.size??2,allowWatch:!!room.allowWatch,sharing:!!room.watchToken,...(room.team?{team:true}:{})})
  function snapshot(room,member,h,preview,since,watch=null) {
    const data=summary(room)
    if(watch) {
      data.watching=true
      data.following=watch.auto
    } else {
      data.member=member
      if(member===0&&room.watchToken)data.watchToken=room.watchToken
    }
    if(!room.match) return {...data,phase:'waiting',...(!watch&&member===0?{invite:room.invite}:{})}
    h=h||T.restore(room.match)
    h.index=room.index
    const stable=T.frame(h)
    if(!preview&&room.resolving)preview=T.run(stable.s,room.resolving)
    const s=preview?.s||stable.s
    const seat=watch?watch.seat:room.order.indexOf(member),mine=T.pilot(s)===seat&&!s.over
    data.phase=s.over?'finished':'playing'
    data.me=seat
    data.hasPrevious=!watch&&!!room.previous
    data.people=room.order.map(k=>room.people[k])
    data.game=visible(s,seat)
    data.logs=T.logs(h)
    data.changed=preview?.change||stable.change
    data.undoLeft=undoLimit-(room.undoUsed?.[room.order[seat]]||0)
    data.undo=mine&&data.undoLeft>0&&room.resolving?.relay==null&&(!!room.resolving||T.rewindable(h))
    data.redo=mine&&!room.resolving&&T.redoable(h)
    if(preview&&mine) data.pending=pendingView(preview,!!room.resolving)
    if(preview&&!mine)data.live=publicEffect(stable,preview)
    if(Number.isSafeInteger(since)&&since>0&&since<room.version-1&&!s.over){
      const steps=missedSteps(room,h,seat,since,!!watch,watch?.auto)
      if(steps.length)data.steps=steps
    }
    if(s.over) {
      if(!watch)data.record=T.record(h)
      data.again=room.rematch.map(k=>room.order.indexOf(k))
    }
    return data
  }
  function validateId(id) {check(typeof id==='string'&&ID.test(id),'房间链接不完整')}
  function validateInvite(room,token) {
    check(room.invite&&token===room.invite,'邀请已使用或已更换，请向房主索取新链接',403)
  }
  // One tiny, bounded row per broadcasting seat. Its revision is independent
  // of the match: pointer movement cannot invalidate a move, extend a clock,
  // enter the replay, or be read through a player's sync endpoint.
  const viewId=(room,member)=>'view:'+room.id+':'+member
  const cell=n=>T.valid.has(n)?n:null
  const index=(n,count)=>Number.isInteger(n)&&n>=0&&n<count?n:null
  const cardId=id=>typeof id==='string'&&(Object.hasOwn(T.cards,id)||Object.hasOwn(T.flares,id))?id:null
  function cleanView(v,size) {
    check(v&&typeof v==='object'&&!Array.isArray(v))
    const orient={}
    for(const [id,value] of Object.entries(v.orient||{})) {
      if(cardId(id)&&index(value,8)!=null&&Object.keys(orient).length<12)orient[id]=value
    }
    return {selected:cardId(v.selected),raised:cardId(v.raised),orient,aim:cell(v.aim),hover:cell(v.hover),
      aimDir:index(v.aimDir,8),anchor:cell(v.anchor),arrow:index(v.arrow,8),pointer:cell(v.pointer),
      startWho:index(v.startWho,size),against:index(v.against,size)}
  }
  async function publishView(db,room,member,req,now) {
    check(room.match&&room.watchToken&&!room.over,'这局未开放观战',403)
    check(req.version===room.version,'局面已变化',409)
    check(Array.isArray(req.views)&&req.views.length>0&&req.views.length<=12)
    const id=viewId(room,member),prev=await db.get(id,null,now)
    const list=prev?.list?.filter(v=>v.rev>=room.version-1&&v.time>now-25000)||[]
    let serial=prev?.serial||0,proposal=null
    if(req.proposal!=null) {
      check(!room.resolving&&room.order[room.active]===member,'仅当前玩家可同步准备步骤',403)
      try {
        const h=T.restore(room.match)
        h.index=room.index
        const r=T.run(T.frame(h).s,T.cleanCommand(req.proposal))
        check(!r.done&&!started(r))
        proposal=r.command
      } catch {throw new RoomError('无效的准备步骤')}
    }
    for(const v of req.views)list.push({rev:room.version,time:now,n:++serial,view:cleanView(v,room.people.length)})
    const next={id,keys:[],version:(prev?.version||0)+1,serial,list:list.slice(-24),proposal}
    check(prev?await db.update(next,prev.version):await db.create(next),'视角已更新',409)
    return {id:room.id,version:room.version,viewSeq:serial}
  }
  async function watchRoom(db,room,req,now) {
    check(room.watchToken&&typeof req.token==='string'&&req.token===room.watchToken,'观战链接已失效，请向房主索取新链接',403)
    const auto=req.seat==null
    check(auto||index(req.seat,room.people.length)!=null,'请选择已入座的玩家')
    if(!room.match) return room.version===req.version?{unchanged:true,version:room.version}:snapshot(room,null,null,null,null,{auto})
    const seat=auto?room.active:req.seat
    const same=room.version===req.version&&seat===req.me
    const row=room.over?null:await db.get(viewId(room,room.order[seat]),null,now)
    const latest=row?.list.at(-1)
    const valid=latest?.rev===room.version&&latest.time>now-25000
    const viewSeq=valid?latest.n:0
    const changed=!same||viewSeq!==req.viewSeq
    const views=valid&&changed?(same?row.list.filter(v=>v.rev===room.version&&
      v.n>(req.viewSeq||0)&&v.time>now-1800).slice(-10):[latest]).map(v=>v.view):[]
    if(valid&&changed&&!views.length)views.push(latest.view)
    const proposal=valid&&row.proposal
    // A private pre-cast/return choice may change the apparent board and
    // the hand, but only for the camera of the person making that choice.
    if(same&&(!changed||!proposal&&!req.privateView)){
      return {unchanged:true,version:room.version,viewSeq,...(changed?{views}:{})}
    }
    const h=T.restore(room.match)
    h.index=room.index
    const preview=proposal?T.run(T.frame(h).s,proposal):null
    const data=snapshot(room,null,h,preview,req.follow?req.version:null,{auto,seat})
    // A rotation followed immediately by a cast can land between polls.
    // Display the last few unpublished poses against the previous board.
    if(req.follow&&req.version<room.version&&index(req.me,room.order.length)!=null) {
      const last=req.me===seat?row:await db.get(viewId(room,room.order[req.me]),null,now)
      const recent=(last?.list||[]).filter(v=>v.rev===req.version&&v.time>now-1800)
      data.priorViews=recent.filter(v=>v.n>(req.viewSeq||0)).slice(-5).map(v=>v.view)
      const cast=room.trail?.find(v=>v.version===req.version+1)?.cast
      if(cast&&cast.actor===req.me&&cast.time>now-1800) {
        const prior=recent.at(-1)?.view
        if(prior?.selected!==cast.id||(prior.hover??prior.aim)!==cast.at||(prior.orient[cast.id]??0)!==cast.f) {
          data.priorViews.push(cleanView({selected:cast.id,pointer:cast.at,aim:cast.at,anchor:cast.anchor,
            orient:{...prior?.orient,[cast.id]:cast.f}},room.people.length))
        }
      }
    }
    return {...data,views,viewSeq}
  }
  async function transact(db,req,now=Date.now()) {
    // Only the server supplies now. The injected value is used by deterministic clock tests.
    const data=await dispatch(db,req,now)
    return {...data,serverNow:now}
  }
  async function dispatch(db,req,now) {
    check(req&&typeof req==='object'&&!Array.isArray(req))
    const {op,id,version}=req
    if(op==='create') {
      const size=req.size??2,team=req.team===true
      check((req.mode==='melee'?!team&&[3,4].includes(size):['high','duel'].includes(req.mode)&&size===(team?4:2))&&
        ['host','guest','random'].includes(req.first),'请选择对局设置')
      const limit=req.limit===undefined?T.clock.defaultLimit:req.limit
      check(T.clock.limits.includes(limit),'请选择有效的回合时限')
      const host=await digest(req.key)
      const room={id:random(8),invite:random(24),people:[profile(req)],keys:[host],size,...(team?{team:true}:{}),
        allowWatch:req.allowWatch===true,watchToken:req.allowWatch===true?random(24):null,
        version:1,created:now,limit,deadline:null,mode:req.mode,first:req.first,match:null}
      check(await db.create(room),'创建房间失败，请重试',409)
      return snapshot(room,0)
    }
    validateId(id)
    const room=await db.get(id,op==='sync'?version:null,now)
    check(room,'房间不存在或已过期',404)
    if(op==='peek') {validateInvite(room,req.invite);return {...summary(room),phase:'invited'}}
    if(op==='watch')return watchRoom(db,room,req,now)
    const key=await digest(req.key)
    let member=room.keys.indexOf(key)
    const revision=room.version
    const commit=async (h,preview)=>{
      if(h) {
        room.active=T.pilot(preview?.s||T.frame(h).s)
        room.over=T.frame(h).s.over
      }
      room.version++
      check(await db.update(room,revision),'对局已更新，请重试',409)
      return snapshot(room,member,h,preview)
    }
    if(op==='join') {
      if(member>0) return snapshot(room,member)
      check(member!==0,'你已是这个房间的房主',403)
      validateInvite(room,req.invite)
      const size=room.size??2
      check(room.people.length<size&&!room.match,'房间已满',409)
      const next=profile(req)
      check(!room.people.some(a=>a.school===next.school),'这个阵营已有人选择，请换一个')
      member=room.people.length
      room.people.push(next);room.keys.push(key)
      if(room.people.length===size)begin(room,randomSeed(),now)
      return commit()
    }
    check(member>=0,'此设备没有该房间的席位',403)
    if(op==='preview')return publishView(db,room,member,req,now)
    // An expired revision is never returned by the fast path of either adapter.
    // The versioned update also serializes two tabs expiring the same turn.
    if(room.match&&room.deadline&&now>=room.deadline&&['sync','act','reselect','undo','redo'].includes(op)) {
      const expired=T.restore(room.match)
      expired.index=room.index
      finishEffect(room,expired)
      const result=T.act(expired,{type:'timeout'})
      check(result.done,'回合结算尚未完成')
      room.match=T.record(expired)
      room.index=expired.index
      if(result.s.over) room.deadline=null
      else restartClock(room,now)
      return commit(expired)
    }
    if(op==='sync') return revision===version?{id,version,unchanged:true}:snapshot(room,member,null,null,req.follow?version:null)
    check(revision===version,'对局已更新，请重试',409)
    if(op==='watchLink'){
      check(member===0&&room.allowWatch&&!room.over,'仅房主可管理已开启的观战',403)
      check(typeof req.enabled==='boolean')
      room.watchToken=req.enabled?random(24):null
      return commit()
    }
    if(op==='renew') {
      check(member===0&&!room.match,'对手已入座')
      room.invite=random(24)
      return commit()
    }
    check(!!room.match,'正在等候对手')
    const h=T.restore(room.match)
    h.index=room.index
    const seat=room.order.indexOf(member),s=T.frame(h).s
    if(op==='again') {
      check(s.over,'本局尚未结束')
      if(!room.rematch.includes(member)) room.rematch.push(member)
      if(room.rematch.length===room.people.length) {
        // All seats must opt in. Preserve the old order for the exported replay.
        room.previous={match:room.match,order:room.order}
        begin(room,randomSeed(),now,true)
      }
      return commit()
    }
    if(op==='previous') {
      check(room.previous,'没有上局记录')
      return {record:room.previous.match,people:room.previous.order.map(k=>room.people[k])}
    }
    check(!s.over,'对局已结算',409)
    check(seat===(room.resolving?room.active:T.pilot(s))||op==='resign','请等待当前玩家完成操作',403)
    if(op==='reselect'){
      check(room.resolving,'当前不能重选棋子')
      let r
      try {r=T.reselect(s,T.run(s,room.resolving),req.at)}
      catch(e) {throw new RoomError(e.message)}
      // Publish the new prompt to reconnecting players and spectators without
      // adding a movement frame, resetting the clock or spending an undo.
      room.resolving=r.command
      return commit(h,r)
    }
    if(op==='act') {
      let r
      try {
        let cmd=T.cleanCommand(req.command)
        check(cmd.type!=='timeout','回合时间由服务器判定')
        check(cmd.type!=='resign','请单独确认认输')
        if(room.resolving&&cmd.type==='pass'){
          // Clients can only request a handoff. The committed prefix and
          // its exact position must come from the server, never the client.
          check(room.team&&room.resolving.relay==null&&!cmd.picks.length,'此时无法交接')
          cmd={...room.resolving,relay:room.resolving.picks.length}
        }else{
          check(cmd.relay==null||room.resolving?.relay===cmd.relay,'请用交给队友按钮交接')
          check(!room.resolving||continuation(room.resolving,cmd),'请继续结算当前牌，或使用悔棋')
        }
        r=T.act(h,cmd)
      } catch(e) {throw new RoomError(e.message)}
      if(!r.done&&!started(r))return snapshot(room,member,h,r)
      rememberStep(room,h,r,now)
      room.resolving=r.done?null:r.command
      if(!r.done)return commit(h,r)
      room.match=T.record(h)
    } else if(op==='undo'||op==='redo') {
      const used=room.undoUsed??=room.order.map(()=>0)
      if(op==='undo')check(used[member]<undoLimit,'本局 3 次悔棋已用完')
      if(room.resolving) {
        check(op==='undo','请先结算当前牌')
        check(room.resolving.relay==null,'不能撤回已交接的牌')
        room.resolving=null
      } else {
        try {T.seek(h,op==='undo'?-1:1)} catch(e) {throw new RoomError(e.message)}
      }
      if(op==='undo')used[member]++
      room.trail=[]
    } else if(op==='resign') {
      check(!room.team&&room.mode!=='melee','多人对局不能单独认输')
      finishEffect(room,h)
      T.act(h,{type:'resign',who:seat})
      room.match=T.record(h)
    } else throw new RoomError('不支持的操作')
    room.index=h.index
    const after=T.frame(h).s
    if(after.over) room.deadline=null
    else if(after.turnNo!==s.turnNo) restartClock(room,now)
    return commit(h)
  }
  async function api(db,request) {
    const output=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
    try {
      check(request.method==='POST','仅支持 POST',405)
      check(/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''),'需要 JSON',415)
      check(!['cross-site','same-site'].includes(request.headers.get('Sec-Fetch-Site')),'请在当前站点打开房间',403)
      const max=16384
      check(Number(request.headers.get('content-length')||0)<=max,'请求过长',413)
      const body=await request.text()
      check(body.length<=max,'请求过长',413)
      let payload
      try {payload=JSON.parse(body)} catch {throw new RoomError('请求格式有误')}
      return output(await transact(db,payload))
    } catch(e) {
      if(e instanceof RoomError) return output({error:e.message},e.status)
      return output({error:'房间服务暂时不可用，请稍后重试'},500)
    }
  }
  T.rooms={api,transact,visible,promptFor}
})(globalThis.TK)
