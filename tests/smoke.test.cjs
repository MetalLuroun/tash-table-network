const {test}=require('node:test')
const assert=require('node:assert/strict')
globalThis.TK={schools:{a:{},b:{}}}
require('../src/clock.js')
require('../src/camera.js')
require('../src/projection.js')
require('../server/rooms.js')
test('clock estimates server deadline',()=>{
 assert.equal(TK.clock.localDeadline({deadline:1200,serverNow:1000},220,260),440)
 assert.equal(TK.clock.format(61001),'01:02')
})
test('camera batches and suppresses a duplicate view',async()=>{
 const out=[],cam=TK.camera.publisher(async data=>out.push(data))
 const room={id:'example',version:1,sharing:true,phase:'playing'}, view={orient:{}}
 cam.record(room,view);cam.record(room,view);await cam.flush();cam.reset()
 assert.equal(out.length,1);assert.equal(out[0].views.length,1)
})
test('create a synthetic waiting room',async()=>{
 const rows=new Map(),db={create(row){rows.set(row.id,row);return true}}
 const result=await TK.rooms.transact(db,{op:'create',mode:'duel',first:'host',key:'a'.repeat(48),name:'Player',school:'a'},12345)
 assert.equal(result.phase,'waiting');assert.equal(result.serverNow,12345)
 assert.equal(result.people.length,1);assert.equal(rows.size,1)
 assert.notEqual([...rows.values()][0].keys[0],'a'.repeat(48))
 assert.equal(result.keys,undefined)
})
