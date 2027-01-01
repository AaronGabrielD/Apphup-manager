import test from "node:test";
import assert from "node:assert/strict";
import { createBase44RuntimePersistenceService } from "../../src/lib/runtime/persistence/base44-runtime-persistence.server.js";

function entity(seed=[]) {
 const rows=new Map(seed.map((item)=>[item.id,{...item}]));
 return {
   async filter(query,_sort,limit,skip){return [...rows.values()].filter((row)=>Object.entries(query).every(([k,v])=>row[k]===v)).slice(skip,skip+limit);},
   async create(record){const created={id:"generated-"+(rows.size+1),...record};rows.set(created.id,created);return created;},
   async update(id,patch){const next={...rows.get(id),...patch};rows.set(id,next);return next;},
   rows,
 };
}

test("binds the runtime persistence service to owner-scoped Base44 stores", async () => {
  const backupEntity=entity();
  const sessionEntity=entity([{
    id:"s1",owner_id:"u1",application_id:"a1",version_id:"v1",package_name:"com.example.app",
    provider:"genymotion-saas",provider_session_id:"62ec330e-47d2-4a6b-939f-122718505329",state:"running",
  }]);
  let saveCalled=false;
  const { service, backupStore, sessionStore } = createBase44RuntimePersistenceService({
    base44:{asServiceRole:{entities:{AndroidRuntimeBackup:backupEntity,AndroidRuntimeSession:sessionEntity}}},
    ownerId:"u1",
    provider:{
      id:"genymotion-saas",
      saveSessionState:async()=>{saveCalled=true;return {saved:true,instanceStopped:true,recipeUuid:"b9cf7b2c-4d11-4777-97c7-29d3b5c68d59",recipeName:"AppHub backup",osImageName:"Android image"};},
    },
    createId:()=>"b1",
  });
  const saved=await service.saveSessionSnapshot({
    sessionId:"s1",ownerId:"u1",applicationId:"a1",versionId:"v1",packageName:"com.example.app",
    recipeName:"AppHub backup",osImageName:"Android image",
  });
  assert.equal(saveCalled,true);
  assert.equal(saved.status,"ready");
  assert.equal((await backupStore.get(saved.id)).owner_id,"u1");
  assert.equal((await sessionStore.get("s1")).state,"stopped");
});