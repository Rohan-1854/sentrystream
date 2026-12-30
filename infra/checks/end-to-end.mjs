// Checks a running system with the synthetic clips, from login to PDF report: node infra/checks/end-to-end.mjs [path to .env]
import { readFileSync } from 'node:fs';
const env=Object.fromEntries(readFileSync(process.argv[2] ?? '.env', 'utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1)]));
const B='http://localhost:8080'; const ok=(n,c,x='')=>{ console.log(c?'PASS':'FAIL',n,x); if(!c) process.exitCode=1; };
const call=(m,p,{t,b,h}={})=>fetch(B+p,{method:m,headers:{'x-client':'mobile',...(b?{'content-type':'application/json'}:{}),...(t?{authorization:`Bearer ${t}`}:{}),...h},...(b?{body:JSON.stringify(b)}:{})});
const login=async(u,p)=>(await call('POST','/auth/login',{b:{username:u,password:p}}));
ok('page loads',(await (await fetch(B)).text()).includes('<div id="root"'));
ok('wrong password refused',(await login('admin','nope-nope')).status===401);
const a=await (await login('admin',env.ADMIN_PASSWORD)).json(), o=await (await login('operator',env.OPERATOR_PASSWORD)).json();
ok('both users log in',a.user?.role==='admin'&&o.user?.role==='operator');
ok('no token refused',(await call('GET','/zones')).status===401);
const s=await (await call('GET','/streams',{t:o.accessToken})).json(); ok('synthetic cameras',JSON.stringify(s)==='["demo-gate","demo-road"]',JSON.stringify(s));
const z=await (await call('GET','/zones',{t:o.accessToken})).json(); ok('demo zones',z.length===2,z.map(x=>x.stream+'/'+x.name).join(', '));
ok('operator cannot add zone',(await call('POST','/zones',{t:o.accessToken,b:{stream:'demo-gate',name:'x',polygon:[[0,0],[1,0],[1,1]]}})).status===403);
const q=`query($s:IncidentSearch){incidents(search:$s){id stream zone class score level signals acknowledgedAt}}`;
const inc=async()=>(await (await call('POST','/graphql',{t:o.accessToken,b:{query:q,variables:{s:{limit:50}}}})).json()).data.incidents;
let list=[]; const t0=Date.now(); while(Date.now()-t0<50000){list=await inc(); if(list.length>=6)break; await new Promise(r=>setTimeout(r,2000));}
ok('alerts arrive (GraphQL)',list.length>0,list.length+' '+JSON.stringify(list.map(i=>`${i.stream}:${i.class}:${i.score}:${i.signals.join('+')}`)));
const k={'idempotency-key':'smoke-key-'+Date.now()}; const id=list[0]?.id;
const r1=await call('POST',`/incidents/${id}/acknowledge`,{t:o.accessToken,b:{},h:k}), r2=await call('POST',`/incidents/${id}/acknowledge`,{t:o.accessToken,b:{},h:k});
ok('acknowledge, and same key again',r1.status===200&&r2.status===200&&(await r1.text())===(await r2.text()));
const rep=await (await call('POST','/reports',{t:o.accessToken,b:{hours:24},h:{'idempotency-key':'smoke-rep-'+Date.now()}})).json();
let st; for(let i=0;i<30;i++){st=(await (await call('GET',`/reports/${rep.id}`,{t:o.accessToken})).json()).state; if(st!=='working')break; await new Promise(r=>setTimeout(r,500));}
const pdf=Buffer.from(await (await call('GET',`/reports/${rep.id}/file`,{t:o.accessToken})).arrayBuffer()); ok('PDF report',st==='ready'&&pdf.subarray(0,5).toString()==='%PDF-',pdf.length+' bytes');
const v=await call('GET','/streams/demo-gate/video',{t:o.accessToken}); ok('video served',v.status===200||v.status===206,v.status+' '+v.headers.get('content-type'));
const n=await (await call('POST','/auth/refresh',{b:{refreshToken:o.refreshToken}})).json(); await call('POST','/auth/logout',{b:{refreshToken:n.refreshToken}});
ok('server refuses the session after logout',(await call('POST','/auth/refresh',{b:{refreshToken:n.refreshToken}})).status===401);
