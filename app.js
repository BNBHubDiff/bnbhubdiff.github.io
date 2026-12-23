/* Atril — lector de EPUB y PDF con sincronización en Google Drive */
{
const CLIENT_ID = '151519719661-i88orqe4p851ed296791v31nrtc2grk4.apps.googleusercontent.com';
const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';
const FOLDER = 'Mi lector', LIBFILE = 'library.json';
const API_KEY = 'AIzaSyCdbrRqwqdmyFHTazhKCDiYPeZc5VQ5Hb4', APP_ID = '151519719661'; // clave de navegador para Google Picker (pública, limitada a este dominio)

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid8 = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const COLORS = {amarillo:'#ffd54a', azul:'#6fb6ff', rosa:'#ff8fb8', verde:'#8be08b'};
const ICON_MORE = '<svg class="i" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>';

/* ---------- toast & diálogo ---------- */
let tT;
function toast(msg){ const t=$('toast'); t.textContent=msg; t.classList.remove('hide'); clearTimeout(tT); tT=setTimeout(()=>t.classList.add('hide'),2800); }
function dialog({title, html='', buttons, onOpen}){
  return new Promise(res=>{
    $('dlg-h').textContent=title; $('dlg-b').innerHTML=html;
    $('dlg-btns').innerHTML=buttons.map((b,i)=>`<button data-i="${i}" class="${b.cls||''}">${esc(b.label)}</button>`).join('');
    $('dlg').classList.remove('hide');
    const ta=$('dlg-b').querySelector('textarea'); if(ta) setTimeout(()=>ta.focus(),50);
    if(onOpen) onOpen();
    $('dlg-btns').onclick=e=>{ const b=e.target.closest('button'); if(!b) return; const v=buttons[b.dataset.i].value; $('dlg').classList.add('hide'); res(v==='__ta'?(ta?ta.value:''):v); };
  });
}

/* ---------- almacenamiento local ---------- */
let idb=null;
function openIDB(){ return new Promise(r=>{ try{ const q=indexedDB.open('mi-lector',1); q.onupgradeneeded=()=>{ q.result.createObjectStore('meta',{keyPath:'id'}); q.result.createObjectStore('files'); }; q.onsuccess=()=>r(q.result); q.onerror=()=>r(null);}catch{ r(null);} }); }
function tx(store, mode, fn){ return new Promise(r=>{ if(!idb) return r(null); try{ const t=idb.transaction(store,mode), s=t.objectStore(store); const q=fn(s); t.oncomplete=()=>r(q&&q.result); t.onerror=()=>r(null);}catch{ r(null);} }); }
const idbAllMeta=()=>tx('meta','readonly',s=>s.getAll());
const idbPutMeta=m=>tx('meta','readwrite',s=>s.put(m));
const idbGetFile=id=>tx('files','readonly',s=>s.get(id));
const idbPutFile=(id,b)=>tx('files','readwrite',s=>s.put(b,id));
const idbDelFile=id=>tx('files','readwrite',s=>s.delete(id));
const idbClear=()=>Promise.all([tx('meta','readwrite',s=>s.clear()),tx('files','readwrite',s=>s.clear())]);
const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}},del(k){try{localStorage.removeItem(k)}catch{}}};

/* ---------- Google: inicio de sesión ---------- */
let tokClient=null, token=null, tokenExp=0, user=ls.get('lector-user',null), mode=ls.get('lector-mode',null); // mode: 'google' | 'local'
function gisReady(){ return new Promise(r=>{ const ok=()=>window.google&&google.accounts&&google.accounts.oauth2; if(ok()) return r(true); let n=0; const iv=setInterval(()=>{ if(ok()||++n>100){ clearInterval(iv); r(!!ok()); } },100); }); }
async function initAuth(){
  if(tokClient) return true;
  if(!(await gisReady())) return false;
  tokClient=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID, scope:SCOPES, callback:()=>{}});
  return true;
}
function requestToken(promptVal){
  return new Promise(async(res,rej)=>{
    if(!(await initAuth())) return rej(new Error('gis'));
    tokClient.callback=r=>{
      if(r.error) return rej(r);
      if(!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPES.split(' '))) return rej({error:'scopes'});
      token=r.access_token; tokenExp=Date.now()+(Number(r.expires_in)||3600)*1000; res(token);
    };
    tokClient.error_callback=e=>rej(e);
    tokClient.requestAccessToken({prompt:promptVal, ...(user&&user.email?{login_hint:user.email}:{})});
  });
}
async function getToken(){
  if(token && Date.now()<tokenExp-60000) return token;
  throw {needsLogin:true};
}
async function signIn(first){
  try{
    await requestToken(first?'consent':'');
    const a=await (await api('/drive/v3/about?fields=user(displayName,emailAddress,photoLink)')).json();
    user={name:a.user.displayName, email:a.user.emailAddress, photo:a.user.photoLink||''};
    ls.set('lector-user',user); mode='google'; ls.set('lector-mode',mode);
    $('welcome').classList.add('hide'); renderAcct(); setSync('');
    await syncNow();
    return true;
  }catch(e){
    if(e&&e.error==='scopes') toast('Necesito permiso para guardar en tu Drive. Marca las casillas al iniciar sesión.');
    else if(e&&(e.type==='popup_closed'||e.error==='access_denied')) toast('Inicio de sesión cancelado');
    else if(e&&e.type==='popup_failed_to_open') toast('Tu navegador bloqueó la ventana de Google. Permite ventanas emergentes.');
    else toast('No se pudo iniciar sesión con Google');
    return false;
  }
}
function renderAcct(){
  const av=$('acct-av');
  if(mode==='google'&&user){ if(user.photo){ av.style.backgroundImage=`url("${encodeURI(user.photo)}")`; av.textContent=''; } else { av.style.backgroundImage=''; av.textContent=(user.name||user.email||'?')[0].toUpperCase(); } }
  else { av.style.backgroundImage=''; av.textContent='?'; }
}
$('btn-acct').onclick=async()=>{
  if(mode!=='google'){
    const v=await dialog({title:'Sin cuenta',html:'<p class="muted">Tus libros solo están en este dispositivo. Inicia sesión con Google para guardarlos en tu Drive y leer en cualquier dispositivo.</p>',buttons:[{label:'Cerrar',value:null},{label:'Iniciar sesión',value:'in',cls:'pri'}]});
    if(v==='in'){ await signIn(true); uploadPending(); }
    return;
  }
  const v=await dialog({title:user.name||'Tu cuenta',html:`<p class="muted">${esc(user.email)}<br>Tus libros están en la carpeta «${FOLDER}» de tu Google Drive.</p>`,
    buttons:[{label:'Cerrar',value:null},{label:'Cerrar sesión',value:'out'},{label:'Sincronizar',value:'sync',cls:'pri'}]});
  if(v==='sync'){ if(!token) await signIn(false); else syncNow(true); }
  if(v==='out'){
    const ok=await dialog({title:'¿Cerrar sesión?',html:'<p class="muted">Se borrará la copia de tus libros en este dispositivo. Todo sigue guardado en tu Google Drive.</p>',buttons:[{label:'Cancelar',value:false},{label:'Cerrar sesión',value:true,cls:'dang'}]});
    if(!ok) return;
    try{ if(token) google.accounts.oauth2.revoke(token,()=>{}); }catch{}
    token=null; user=null; mode=null; ls.del('lector-user'); ls.del('lector-mode'); ls.del('lector-folder');
    await idbClear(); metas={}; renderLib(); renderAcct(); showWelcome();
  }
};
/* reconexión silenciosa: se lanza con el primer toque (los navegadores solo dejan abrir la ventana de Google tras un gesto) */
let reconnecting=false;
function silentReconnect(){
  if(mode!=='google'||!user||reconnecting||!tokClient) return;
  if(token && Date.now()<tokenExp-5*60000) return;
  reconnecting=true;
  tokClient.callback=r=>{
    reconnecting=false;
    if(r.error||!google.accounts.oauth2.hasGrantedAllScopes(r,...SCOPES.split(' '))){ setSync('Toca para conectar con tu Google Drive','Conectar con Google'); return; }
    token=r.access_token; tokenExp=Date.now()+(Number(r.expires_in)||3600)*1000;
    syncNow(); uploadPending();
  };
  tokClient.error_callback=()=>{ reconnecting=false; };
  try{ tokClient.requestAccessToken({prompt:'', ...(user.email?{login_hint:user.email}:{})}); }catch{ reconnecting=false; }
}
document.addEventListener('click',e=>{ if(e.target.closest('#drive-btn,#w-login,#btn-acct,#dlg')) return; silentReconnect(); },true);
function showWelcome(){ $('welcome').classList.remove('hide'); }
$('w-login').onclick=()=>signIn(true);
$('w-local').onclick=()=>{ mode='local'; ls.set('lector-mode',mode); $('welcome').classList.add('hide'); renderAcct(); renderLib(); };
$('drive-btn').onclick=async()=>{ if(await signIn(false)) uploadPending(); };
function setSync(txt, btn){ $('drive-st').textContent=txt||''; $('drive-btn').classList.toggle('hide',!btn); if(btn) $('drive-btn').textContent=btn; }

/* ---------- Google Drive API ---------- */
async function api(path, opts={}){
  const t=await getToken();
  const r=await fetch(path.startsWith('http')?path:'https://www.googleapis.com'+path,{...opts,headers:{...(opts.headers||{}),Authorization:'Bearer '+t}});
  if(r.status===401){ token=null; throw {needsLogin:true}; }
  if(!r.ok){ let m=''; try{ m=(await r.json()).error.message; }catch{} throw {status:r.status,message:m}; }
  return r;
}
async function folderId(){
  let id=ls.get('lector-folder',null);
  if(id) return id;
  const q=encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const j=await (await api(`/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`)).json();
  if(j.files&&j.files[0]) id=j.files[0].id;
  else id=(await (await api('/drive/v3/files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:FOLDER,mimeType:'application/vnd.google-apps.folder'})})).json()).id;
  ls.set('lector-folder',id); return id;
}
async function uploadBook(blob, name){
  const parent=await folderId();
  const r=await api('/upload/drive/v3/files?uploadType=resumable&fields=id',{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':blob.type,'X-Upload-Content-Length':String(blob.size)},body:JSON.stringify({name,parents:[parent],mimeType:blob.type})});
  const loc=r.headers.get('Location'); if(!loc) throw {message:'sin ubicación de subida'};
  const up=await fetch(loc,{method:'PUT',headers:{'Content-Type':blob.type},body:blob});
  if(!up.ok) throw {status:up.status};
  return (await up.json()).id;
}
async function downloadBook(m){
  const r=await api(`/drive/v3/files/${encodeURIComponent(m.driveId)}?alt=media`);
  const b=await r.blob();
  return new Blob([b],{type:m.type==='pdf'?'application/pdf':'application/epub+zip'});
}
async function trashBook(id){ await api(`/drive/v3/files/${encodeURIComponent(id)}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})}); }
let libFileId=null;
async function readRemoteLib(){
  if(!libFileId){
    const q=encodeURIComponent(`name='${LIBFILE}'`);
    const j=await (await api(`/drive/v3/files?q=${q}&spaces=appDataFolder&fields=files(id)`)).json();
    libFileId=j.files&&j.files[0]?j.files[0].id:null;
  }
  if(!libFileId) return {books:{}};
  try{ return await (await api(`/drive/v3/files/${libFileId}?alt=media`)).json(); }catch(e){ if(e.status===404){ libFileId=null; return {books:{}}; } throw e; }
}
async function writeRemoteLib(data){
  const body=JSON.stringify(data);
  if(libFileId){ await api(`/upload/drive/v3/files/${libFileId}?uploadType=media`,{method:'PATCH',headers:{'Content-Type':'application/json'},body}); return; }
  const bnd='lector'+Date.now(), meta=JSON.stringify({name:LIBFILE,parents:['appDataFolder'],mimeType:'application/json'});
  const mp=`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${bnd}--`;
  libFileId=(await (await api('/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+bnd},body:mp})).json()).id;
}

/* ---------- sincronización ---------- */
let syncing=false, syncAgain=false, syncT=null;
function scheduleSync(){ if(mode!=='google') return; clearTimeout(syncT); syncT=setTimeout(()=>syncNow(),2500); }
async function syncNow(verbose){
  if(mode!=='google') return;
  if(syncing){ syncAgain=true; return; }
  syncing=true;
  try{
    if(!token){ setSync('Toca para conectar con tu Google Drive','Conectar con Google'); return; }
    setSync('Sincronizando…');
    const remote=await readRemoteLib(); const rb=remote.books||{}, rc=remote.cols||{};
    let changedLocal=false, changedRemote=false;
    for(const [id,r] of Object.entries(rc)){ const l=cols[id]; if(!l||(r.updated||0)>(l.updated||0)){ cols[id]={...r}; changedLocal=true; } }
    for(const [id,l] of Object.entries(cols)){ const r=rc[id]; if(!r||(l.updated||0)>(r.updated||0)) changedRemote=true; }
    if(changedLocal) ls.set('lector-cols',cols);
    if(mergeStats(remote.stats)) changedRemote=true;
    for(const [id,r] of Object.entries(rb)){
      const l=metas[id];
      if(!l || (r.updated||0)>(l.updated||0)){ const m={...r}; if(l&&l.locs) m.locs=l.locs; if(l&&l.tlocs) m.tlocs=l.tlocs; metas[id]=m; idbPutMeta(m); changedLocal=true; }
    }
    const out={};
    for(const m of Object.values(metas)){
      const {locs,tlocs,...rest}=m; out[m.id]=rest;
      const r=rb[m.id]; if(!r || (m.updated||0)>(r.updated||0)) changedRemote=true;
    }
    if(changedRemote) await writeRemoteLib({v:1,books:out,cols,stats:statsForSync()});
    if(changedLocal) renderLib();
    setSync('Sincronizado con tu Google Drive · carpeta «'+FOLDER+'»');
    if(verbose) toast('Biblioteca sincronizada');
  }catch(e){
    if(e&&e.needsLogin) setSync('La sesión con Google ha caducado','Volver a conectar');
    else setSync('No se pudo sincronizar. Revisa tu conexión.','Reintentar');
  }finally{
    syncing=false;
    if(syncAgain){ syncAgain=false; scheduleSync(); }
  }
}
async function uploadPending(){
  if(mode!=='google'||!token) return;
  for(const m of Object.values(metas)){
    if(m.deleted||m.driveId) continue;
    const b=await idbGetFile(m.id); if(!b) continue;
    try{ m.driveId=await uploadBook(b, fileName(m)); saveMeta(m); }catch(e){ if(e&&e.needsLogin) return; }
  }
}
const fileName=m=>(m.title||'libro').replace(/[\\/:*?"<>|]+/g,'_').slice(0,120)+(m.type==='pdf'?'.pdf':'.epub');
addEventListener('online',()=>scheduleSync());
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') scheduleSync(); });

/* ---------- estado ---------- */
let metas={};
let cols=ls.get('lector-cols',{}); // {id:{id,name,updated,deleted}}
let filter=ls.get('lector-filter','all');
function saveCols(){ ls.set('lector-cols',cols); scheduleSync(); }
const AUTO=[['all','Todos'],['reading','Leyendo'],['toread','Por leer'],['done','Terminados']];
const isDone=m=>m.finished===true||(m.finished!==false&&(m.pct||0)>=0.98);
const inFilter=(m,f)=> f==='all'||(f==='reading'?(!isDone(m)&&(m.opened||m.pct>0)):f==='toread'?(!isDone(m)&&!m.opened&&!(m.pct>0)):f==='done'?isDone(m):(m.cols||[]).includes(f));
const liveCols=()=>Object.values(cols).filter(c=>!c.deleted).sort((a,b)=>a.name.localeCompare(b.name,'es'));
function saveMeta(m){ if(!m.deleted){ const d=m.finished===true||(m.finished!==false&&(m.pct||0)>=0.98); if(d&&!m.finishedAt) m.finishedAt=Date.now(); if(!d&&m.finishedAt) delete m.finishedAt; } m.updated=Date.now(); metas[m.id]=m; idbPutMeta(m); scheduleSync(); }
const S=Object.assign({theme:'white',font:'Literata',size:110,lh:1.6,mx:24,appTheme:'',crop:true,spread:true}, ls.get('lector-set',{}));
function saveSet(){ ls.set('lector-set',S); }
function applyAppTheme(){ if(S.appTheme) document.documentElement.dataset.theme=S.appTheme; else delete document.documentElement.dataset.theme; }
applyAppTheme();
$('btn-theme').onclick=()=>{ const dark=S.appTheme? S.appTheme==='dark' : matchMedia('(prefers-color-scheme: dark)').matches; S.appTheme=dark?'light':'dark'; saveSet(); applyAppTheme(); };

/* ---------- portadas ---------- */
const HUES=['#1f3a5f','#5a2a27','#2d4a3e','#4b3b6b','#6b4e16','#203f4a','#3a3a3a'];
function coverHTML(m){
  if(m.cover && /^data:image\//.test(m.cover)) return `<div class="cv"><img src="${esc(m.cover)}" alt=""></div>`;
  let h=0; for(const ch of (m.title||'')) h=(h*31+ch.charCodeAt(0))>>>0;
  return `<div class="cv" style="background:${HUES[h%HUES.length]}"><div class="gen"><b>${esc(m.title)}</b><span>${esc(m.author||'')}</span></div></div>`;
}
async function imgToCover(src){
  return new Promise(r=>{ const im=new Image(); im.onload=()=>{ try{ const c=document.createElement('canvas'); c.width=240; c.height=360; const x=c.getContext('2d'); const s=Math.max(240/im.width,360/im.height); x.drawImage(im,(240-im.width*s)/2,(360-im.height*s)/2,im.width*s,im.height*s); r(c.toDataURL('image/jpeg',.72)); }catch{ r(null);} }; im.onerror=()=>r(null); im.src=src; });
}
async function pdfCover(doc){ const p=await doc.getPage(1); const vp=p.getViewport({scale:1}); const s=360/vp.height; const c=document.createElement('canvas'); c.width=Math.round(vp.width*s); c.height=360; await p.render({canvasContext:c.getContext('2d'),viewport:p.getViewport({scale:s})}).promise; return imgToCover(c.toDataURL('image/png')); }

/* ---------- biblioteca ---------- */
const pct=m=>Math.round((m.pct||0)*100);
function renderLib(){
  const q=$('search').value.trim().toLowerCase();
  const all=Object.values(metas).filter(m=>!m.deleted);
  const total=all.length;
  if(filter!=='all'&&!AUTO.some(a=>a[0]===filter)&&!(cols[filter]&&!cols[filter].deleted)) filter='all';
  let list=all.filter(m=>inFilter(m,filter));
  if(q) list=list.filter(m=>(m.title+' '+(m.author||'')).toLowerCase().includes(q));
  const chip=(id,name)=>{ const n=all.filter(m=>inFilter(m,id)).length; return `<button class="chip" data-f="${esc(id)}" aria-pressed="${filter===id}">${esc(name)}<span>${n}</span></button>`; };
  $('chips').innerHTML=AUTO.map(([id,n])=>chip(id,n)).join('')+liveCols().map(c=>chip(c.id,c.name)).join('')+'<button class="chip add" data-f="__new">+ Colección</button>';
  $('chips').classList.toggle('hide', total===0);
  const isCustom=!!cols[filter];
  $('col-edit').classList.toggle('hide',!isCustom);
  const k=$('sort').value;
  list.sort(k==='title'?(a,b)=>a.title.localeCompare(b.title,'es'):k==='author'?(a,b)=>(a.author||'').localeCompare(b.author||'','es'):k==='added'?(a,b)=>b.added-a.added:(a,b)=>(b.opened||b.added)-(a.opened||a.added));
  const fname= filter==='all'? '' : (AUTO.find(a=>a[0]===filter)||[0,cols[filter]&&cols[filter].name])[1];
  $('count').textContent= total? `${list.length} ${list.length===1?'libro':'libros'}${fname?' · '+fname:''}` : 'Libros';
  $('grid-empty').classList.toggle('hide', !(total>0&&list.length===0));
  $('grid-empty').textContent= isCustom? 'Esta colección está vacía. Añade libros desde el menú «•••» de cada libro.' : q? 'Ningún libro coincide con la búsqueda.' : 'No hay libros aquí todavía.';
  $('empty').classList.toggle('hide', total>0);
  $('bar-row').classList.toggle('hide', total===0);
  $('search').classList.toggle('hide', total===0);
  const last=Object.values(metas).filter(m=>m.opened&&!m.deleted).sort((a,b)=>b.opened-a.opened)[0];
  const c=$('cont');
  if(last && !q && filter==='all'){ c.classList.remove('hide'); c.dataset.id=last.id;
    c.innerHTML=`${coverHTML(last)}<div style="flex:1"><small>Continuar leyendo</small><b>${esc(last.title)}</b><small>${esc(last.author||'')}</small><div class="bar" style="margin-top:10px"><i style="width:${pct(last)}%"></i></div><small style="margin-top:6px">${pct(last)}% leído</small></div>`;
  } else c.classList.add('hide');
  $('grid').innerHTML=list.map(m=>`<div class="bk" role="button" tabindex="0" data-id="${esc(m.id)}">${coverHTML(m)}<button class="more" data-more="${esc(m.id)}" aria-label="Opciones">${ICON_MORE}</button><div class="t">${esc(m.title)}</div><div class="m"><span class="tag">${m.type==='pdf'?'PDF':'EPUB'}</span>${m.ocr==='running'?'Texto '+Math.round(100*(m.ocrDone||0)/(m.pages||1))+'%':isDone(m)?'Terminado':(m.pct?pct(m)+'%':'Nuevo')}</div></div>`).join('');
  $('note-local').textContent= mode==='local'&&total? 'Sin cuenta: tus libros solo están en este dispositivo.' : '';
}
$('chips').addEventListener('click',async e=>{
  const b=e.target.closest('[data-f]'); if(!b) return;
  if(b.dataset.f==='__new'){ const c=await newCollection(); if(c){ filter=c.id; ls.set('lector-filter',filter); renderLib(); } return; }
  filter=b.dataset.f; ls.set('lector-filter',filter); renderLib();
});
async function newCollection(){
  const n=await dialog({title:'Nueva colección',html:'<textarea style="min-height:56px" placeholder="Nombre, por ejemplo: Fantasía"></textarea>',buttons:[{label:'Cancelar',value:null},{label:'Crear',value:'__ta',cls:'pri'}]});
  const name=(n||'').trim().slice(0,60); if(!name) return null;
  const dup=liveCols().find(c=>c.name.toLowerCase()===name.toLowerCase()); if(dup){ toast('Ya tienes una colección con ese nombre'); return dup; }
  const c={id:'c'+uid8(),name,updated:Date.now()}; cols[c.id]=c; saveCols(); return c;
}
$('col-edit').onclick=async()=>{
  const c=cols[filter]; if(!c) return;
  const v=await dialog({title:c.name,html:'<p class="muted">Los libros no se borran al borrar la colección.</p>',buttons:[{label:'Cancelar',value:null},{label:'Borrar colección',value:'del',cls:'dang'},{label:'Renombrar',value:'ren',cls:'pri'}]});
  if(v==='ren'){ const t=await dialog({title:'Renombrar colección',html:`<textarea style="min-height:56px">${esc(c.name)}</textarea>`,buttons:[{label:'Cancelar',value:null},{label:'Guardar',value:'__ta',cls:'pri'}]}); if(t&&t.trim()){ c.name=t.trim().slice(0,60); c.updated=Date.now(); saveCols(); renderLib(); } }
  if(v==='del'){ const ok=await dialog({title:`¿Borrar «${c.name}»?`,html:'<p class="muted">Solo se borra la colección; los libros siguen en tu biblioteca.</p>',buttons:[{label:'Cancelar',value:false},{label:'Borrar',value:true,cls:'dang'}]}); if(!ok) return;
    c.deleted=true; c.updated=Date.now(); for(const m of Object.values(metas)) if((m.cols||[]).includes(c.id)){ m.cols=m.cols.filter(x=>x!==c.id); saveMeta(m); }
    filter='all'; ls.set('lector-filter',filter); saveCols(); renderLib(); }
};
async function chooseCollections(m){
  const draw=()=>liveCols().map(c=>`<label class="ck"><input type="checkbox" value="${esc(c.id)}" ${(m.cols||[]).includes(c.id)?'checked':''}> ${esc(c.name)}</label>`).join('')||'<p class="muted">Aún no tienes colecciones.</p>';
  const v=await dialog({title:'Colecciones',html:`<div id="ck-list">${draw()}</div><button class="lnk" id="ck-new" style="margin-top:8px">+ Nueva colección</button>`,buttons:[{label:'Cancelar',value:null},{label:'Guardar',value:'ok',cls:'pri'}],onOpen:()=>{
    $('ck-new').onclick=async()=>{ const sel=[...document.querySelectorAll('#ck-list input:checked')].map(i=>i.value); $('dlg').classList.add('hide'); const c=await newCollection(); if(c) sel.push(c.id); m.cols=[...new Set(sel)]; saveMeta(m); renderLib(); chooseCollections(m); };
  }});
  if(v!=='ok') return;
  m.cols=[...document.querySelectorAll('#ck-list input:checked')].map(i=>i.value); saveMeta(m); renderLib();
}
$('search').oninput=renderLib; $('sort').onchange=()=>{ ls.set('lector-sort',$('sort').value); renderLib(); };
$('sort').value=ls.get('lector-sort','recent');
$('cont').onclick=()=>openBook($('cont').dataset.id);
$('grid').addEventListener('click',e=>{
  const mo=e.target.closest('[data-more]'); if(mo){ e.stopPropagation(); return bookMenu(mo.dataset.more); }
  const b=e.target.closest('.bk'); if(b) openBook(b.dataset.id);
});
$('grid').addEventListener('keydown',e=>{ if(e.key==='Enter'){ const b=e.target.closest('.bk'); if(b) openBook(b.dataset.id);} });
async function bookMenu(id){
  const m=metas[id]; if(!m) return;
  const v=await dialog({title:m.title, html:`<p class="muted">${esc(m.author||'Autor desconocido')} · ${m.type==='pdf'?'PDF':'EPUB'} · ${pct(m)}% leído · ${(m.hls||[]).length} notas${m.driveId?' · en tu Drive':''}</p>`,
    buttons:[{label:'Colecciones',value:'cols'},{label:isDone(m)?'Marcar como no terminado':'Marcar como terminado',value:'fin'},{label:'Renombrar',value:'ren'},{label:'Eliminar',value:'del',cls:'dang'},{label:'Cerrar',value:null}]});
  if(v==='cols') return chooseCollections(m);
  if(v==='fin'){ m.finished=!isDone(m); saveMeta(m); renderLib(); toast(m.finished?'Marcado como terminado':'Marcado como no terminado'); return; }
  if(v==='ren'){
    const t=await dialog({title:'Renombrar libro',html:`<textarea style="min-height:60px">${esc(m.title)}</textarea>`,buttons:[{label:'Cancelar',value:null},{label:'Guardar',value:'__ta',cls:'pri'}]});
    if(t&&t.trim()){ m.title=t.trim().slice(0,200); saveMeta(m); renderLib(); }
  }
  if(v==='del'){
    const ok=await dialog({title:'¿Eliminar este libro?',html:`<p class="muted">Se borrarán «${esc(m.title)}», su progreso y sus notas${m.imported?'. El archivo original seguirá en tu Google Drive':m.driveId?'. El archivo irá a la papelera de tu Google Drive (puedes recuperarlo durante 30 días)':''}.</p>`,buttons:[{label:'Cancelar',value:false},{label:'Eliminar',value:true,cls:'dang'}]});
    if(!ok) return;
    await idbDelFile(id); await idbDelFile(id+TXTKEY); await idbDelFile(id+':ocr'); if(ocrJob&&ocrJob.id===id) ocrJob.stop=true;
    if(m.ocrFile&&token){ try{ await api(`/drive/v3/files/${encodeURIComponent(m.ocrFile)}`,{method:'DELETE'}); }catch{} }
    if(m.driveId&&token&&!m.imported){ try{ await trashBook(m.driveId); }catch{} }
    saveMeta({id:m.id, driveId:m.driveId||null, title:m.title, deleted:true});
    renderLib(); toast('Libro eliminado');
  }
}

/* ---------- añadir libros ---------- */
$('fab').onclick=async()=>{
  if(mode!=='google'||!API_KEY) return $('file').click();
  const v=await dialog({title:'Añadir libro',html:'<p class="muted">Elige libros EPUB o PDF de tu Google Drive (de cualquier carpeta) o súbelos desde este dispositivo.</p>',buttons:[{label:'Cancelar',value:null},{label:'De este dispositivo',value:'dev'},{label:'De Google Drive',value:'drive',cls:'pri'}]});
  if(v==='dev') $('file').click(); else if(v==='drive') pickFromDrive();
};
$('file').onchange=async e=>{
  const files=[...e.target.files]; e.target.value='';
  for(const f of files){ try{ await addFile(f); }catch{ toast('No se pudo leer «'+f.name+'»'); } }
  renderLib();
};
const bookType=(name,mime)=>{ name=String(name||'').toLowerCase(); return name.endsWith('.pdf')||mime==='application/pdf'?'pdf':name.endsWith('.epub')||mime==='application/epub+zip'?'epub':null; };
async function addFile(f){
  const type=bookType(f.name,f.type);
  if(!type){ toast('Solo EPUB o PDF: «'+f.name+'»'); return; }
  toast('Añadiendo «'+f.name+'»…');
  const m=await makeBook(await f.arrayBuffer(), f.name, type, {size:f.size});
  const blob=await idbGetFile(m.id);
  if(mode==='google'){
    if(!token){ toast('«'+m.title+'» añadido. Se subirá a Drive al conectar con Google.'); setSync('Hay libros sin subir a tu Drive','Conectar con Google'); return; }
    try{ toast('Subiendo «'+m.title+'» a tu Drive…'); m.driveId=await uploadBook(blob, fileName(m)); saveMeta(m); toast('«'+m.title+'» guardado en tu Drive'); }
    catch(e){ toast(e&&e.needsLogin?'Conecta con Google para subir el libro.':'No se pudo subir a Drive; se reintentará más tarde.'); }
  } else toast('«'+m.title+'» añadido');
}
async function makeBook(buf, fname, type, extra){
  const m={id:uid8(), type, title:String(fname).replace(/\.(epub|pdf)$/i,''), author:'', added:Date.now(), opened:0, pct:0, loc:null, hls:[], ...extra};
  try{
    if(type==='epub'){
      const bk=ePub(buf.slice(0)); const md=await bk.loaded.metadata;
      if(md.title) m.title=md.title; if(md.creator) m.author=md.creator;
      try{ const u=await bk.coverUrl(); if(u) m.cover=await imgToCover(u); }catch{}
      try{ await bk.ready; }catch{} try{ bk.destroy(); }catch{}
    } else {
      const doc=await pdfjsLib.getDocument({data:new Uint8Array(buf.slice(0))}).promise;
      try{ const info=await doc.getMetadata(); if(info.info?.Title && !/^(untitled|\(?anonymous\)?)$/i.test(info.info.Title)) m.title=String(info.info.Title); if(info.info?.Author) m.author=String(info.info.Author); }catch{}
      try{ m.cover=await pdfCover(doc); }catch{}
      m.pages=doc.numPages; doc.destroy();
    }
  }catch{}
  const blob=new Blob([buf],{type:type==='pdf'?'application/pdf':'application/epub+zip'});
  await idbPutFile(m.id, blob);
  saveMeta(m); renderLib();
  return m;
}

/* ---------- importar desde Google Drive (Google Picker) ---------- */
let pickerReady=null;
function loadPicker(){ if(!pickerReady) pickerReady=loadScript('https://apis.google.com/js/api.js').then(()=>new Promise((r,j)=>gapi.load('picker',{callback:r,onerror:j}))); return pickerReady; }
async function pickFromDrive(){
  if(mode!=='google'){ const v=await dialog({title:'Importar desde Google Drive',html:'<p class="muted">Para elegir libros de tu Drive tienes que iniciar sesión con Google.</p>',buttons:[{label:'Cancelar',value:null},{label:'Iniciar sesión',value:'in',cls:'pri'}]}); if(v!=='in'||!(await signIn(true))) return; }
  if(!token && !(await signIn(false))) return;
  if(!API_KEY){ toast('La importación desde Drive aún no está configurada.'); return; }
  try{ await loadPicker(); }catch{ toast('No se pudo abrir Google Drive. Revisa tu conexión.'); return; }
  const P=google.picker;
  const view=new P.DocsView(P.ViewId.DOCS).setMimeTypes('application/pdf,application/epub+zip,application/octet-stream').setIncludeFolders(true).setSelectFolderEnabled(false).setMode(P.DocsViewMode.LIST);
  const picker=new P.PickerBuilder()
    .addView(view)
    .enableFeature(P.Feature.MULTISELECT_ENABLED)
    .setOAuthToken(token).setDeveloperKey(API_KEY).setAppId(APP_ID).setOrigin(location.origin)
    .setLocale('es').setTitle('Elige libros EPUB o PDF')
    .setSize(Math.min(1051,innerWidth-10),Math.min(650,innerHeight-10))
    .setCallback(async d=>{
      if(d[P.Response.ACTION]!==P.Action.PICKED) return;
      for(const doc of d[P.Response.DOCUMENTS]) await importDriveFile(doc[P.Document.ID], doc[P.Document.NAME], doc[P.Document.MIME_TYPE]);
      renderLib();
    }).build();
  picker.setVisible(true);
}
async function importDriveFile(id,name,mime){
  const type=bookType(name,mime);
  if(!type){ toast('«'+name+'» no es un EPUB ni un PDF'); return; }
  const dup=Object.values(metas).find(m=>m.driveId===id&&!m.deleted);
  if(dup){ toast('«'+dup.title+'» ya está en tu biblioteca'); return; }
  try{
    toast('Descargando «'+name+'» de tu Drive…');
    const r=await api(`/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    const buf=await r.arrayBuffer();
    const m=await makeBook(buf, name, type, {size:buf.byteLength, driveId:id, imported:true});
    toast('«'+m.title+'» añadido desde tu Drive');
  }catch(e){ toast(e&&e.needsLogin?'Conecta con Google e inténtalo otra vez.':'No se pudo descargar «'+name+'» de tu Drive.'); }
}
async function getFile(m){
  let b=await idbGetFile(m.id);
  if(!b && m.driveId && mode==='google'){
    if(!token){ const ok=await signIn(false); if(!ok) return null; }
    try{ b=await downloadBook(m); idbPutFile(m.id,b); }catch(e){ return null; }
  }
  return b;
}


/* ---------- PDF → modo texto ---------- */
const TXTKEY=':txt2';
const xesc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'');
async function pdfTextBook(buf){
  const key=cur.id+TXTKEY;
  let eb=await idbGetFile(key);
  if(eb && cur.tmap) return eb;
  const me=cur;
  if(me.ocr==='done' && me.ocrFile && me.tmap && token){
    try{ $('loading').textContent='Descargando el texto reconocido de tu Drive…'; const b=await (await api(`/drive/v3/files/${encodeURIComponent(me.ocrFile)}?alt=media`)).blob(); const eb2=new Blob([b],{type:'application/epub+zip'}); await idbPutFile(key,eb2); return eb2; }catch{}
  }
  if(me.scanned) return 'scanned';
  const r=await pdfToEpub(buf.slice(0),(i,n)=>{ if(cur===me) $('loading').textContent=`Preparando modo texto… página ${i} de ${n}`; }, me);
  if(r.scanned){ me.scanned=true; saveMeta(me); return 'scanned'; }
  me.tmap=r.tmap; me.tch=r.tch; me.pages=r.pages; saveMeta(me);
  await idbPutFile(key, r.blob);
  return r.blob;
}
async function pdfToEpub(buf, onProg, m){
  const doc=await pdfjsLib.getDocument({data:new Uint8Array(buf)}).promise;
  const n=doc.numPages;
  const {pages,chars}=await extractTextPages(doc,onProg);
  const marks=await outlineMarks(doc);
  doc.destroy();
  if(chars/n<60) return {scanned:true};
  return buildTextEpub(pages,marks,n,m);
}
async function extractTextPages(doc,onProg){
  const n=doc.numPages, pages=[]; let chars=0;
  for(let i=1;i<=n;i++){
    const p=await doc.getPage(i), tc=await p.getTextContent();
    const lines=[]; let ln=null;
    for(const it of tc.items){
      if(!('str' in it)) continue;
      const x=it.transform[4], y=it.transform[5], h=Math.abs(it.transform[3])||it.height||10;
      if(it.str===''){ if(it.hasEOL&&ln){ lines.push(ln); ln=null; } continue; }
      if(ln && Math.abs(ln.y-y)<h*0.5){
        const gap=x-ln.xe; ln.t+=(gap>h*0.15&&!/\s$/.test(ln.t)&&!/^\s/.test(it.str)?' ':'')+it.str; ln.xe=Math.max(ln.xe,x+(it.width||0)); ln.h=Math.max(ln.h,h);
      } else { if(ln) lines.push(ln); ln={x,y,xe:x+(it.width||0),h,t:it.str}; }
      if(it.hasEOL){ lines.push(ln); ln=null; }
    }
    if(ln) lines.push(ln);
    const L=lines.map(l=>({...l,t:l.t.replace(/\s+/g,' ').trim()})).filter(l=>l.t);
    chars+=L.reduce((a,l)=>a+l.t.length,0);
    pages.push(L);
    if(onProg&&(i%3===0||i===n)) onProg(i,n);
    p.cleanup();
  }
  return {pages,chars};
}
async function outlineMarks(doc){
  let marks=[];
  try{ const ol=await doc.getOutline(); if(ol) for(const o of ol){ let d=o.dest; if(typeof d==='string') d=await doc.getDestination(d); if(Array.isArray(d)&&d[0]){ const pi=await doc.getPageIndex(d[0]); marks.push({title:String(o.title||'').trim()||('Página '+(pi+1)), page:pi+1}); } } }catch{}
  return marks;
}
async function buildTextEpub(pages,marks,n,m){
  // cabeceras y pies repetidos
  const norm=t=>t.toLowerCase().replace(/\d+/g,'#').replace(/\s+/g,' ');
  const freq={}; pages.forEach(L=>{ const seen=new Set(); [L[0],L[1],L[L.length-1],L[L.length-2]].forEach(l=>{ if(l){ const k=norm(l.t); if(!seen.has(k)){ seen.add(k); freq[k]=(freq[k]||0)+1; } } }); });
  const thr=Math.max(3,n*0.3);
  const isNum=t=>/^[\s\-–—.·|]*([0-9]+|[ivxlcdm]+)[\s\-–—.·|]*$/i.test(t);
  pages.forEach((L,pi)=>{ const edge=new Set([0,1,L.length-1,L.length-2]); pages[pi]=L.filter((l,i)=>!(edge.has(i)&&(isNum(l.t)||freq[norm(l.t)]>=thr))); });
  // párrafos
  const allH=[]; pages.forEach(L=>L.forEach(l=>allH.push(l.h))); allH.sort((a,b)=>a-b);
  const bodyH=allH[Math.floor(allH.length/2)]||10;
  const paras=[]; let open=null;
  const endsSentence=t=>/[.!?:;»"”)\]…]$/.test(t);
  pages.forEach((L,pi)=>{
    const page=pi+1;
    if(!L.length) return;
    const gaps=[]; for(let i=1;i<L.length;i++){ const g=L[i-1].y-L[i].y; if(g>0) gaps.push(g); } gaps.sort((a,b)=>a-b);
    const med=gaps[Math.floor(gaps.length/2)]||bodyH*1.3;
    const minX=Math.min(...L.map(l=>l.x)), maxW=Math.max(...L.map(l=>l.xe-l.x));
    L.forEach((l,i)=>{
      const big=l.h>bodyH*1.3 && l.t.length<120;
      if(big){ if(open){ paras.push(open); open=null; } const last=paras[paras.length-1]; if(last&&last.h&&last.page===page&&last.t.length<160) last.t+=' '+l.t; else paras.push({h:true,t:l.t,page}); return; }
      let brk=!open;
      if(open && i>0){ const prev=L[i-1], g=prev.y-l.y;
        if(g>med*1.45||g<0) brk=true;
        else if(endsSentence(prev.t)&&(prev.xe-prev.x)<maxW*0.82) brk=true;
        else if(l.x>minX+bodyH*1.0&&endsSentence(prev.t)) brk=true; }
      if(open && i===0){ // continúa desde la página anterior
        brk=endsSentence(open.t)||!/^[a-záéíóúñü(«"“¿¡,;]/.test(l.t);
      }
      if(brk){ if(open) paras.push(open); open={t:l.t,page,start:true}; }
      else if(/[A-Za-zÀ-ÿ]-$/.test(open.t)&&/^[a-záéíóúñü]/.test(l.t)) open.t=open.t.slice(0,-1)+l.t;
      else open.t+=' '+l.t;
    });
  });
  if(open) paras.push(open);
  // capítulos
  marks=marks.filter(m=>m.page>=1&&m.page<=n).sort((a,b)=>a.page-b.page);
  const ch=[]; marks.forEach(m=>{ if(!ch.length||ch[ch.length-1].page!==m.page) ch.push({...m}); });
  if(ch.length<2){ const hs=[]; paras.forEach(pr=>{ if(pr.h&&pr.t.length<90&&(!hs.length||hs[hs.length-1].page!==pr.page)) hs.push({title:pr.t,page:pr.page}); }); if(hs.length>=2&&hs.length<=300){ ch.length=0; hs.forEach(x=>ch.push(x)); } }
  if(ch.length<2){ ch.length=0; const step=n<=40?10:15; for(let p=1;p<=n;p+=step) ch.push({title:`Páginas ${p}–${Math.min(n,p+step-1)}`,page:p}); }
  if(ch[0].page>1) ch.unshift({title:'Inicio',page:1});
  const tmap=new Array(n); ch.forEach((c,ci)=>{ const end=ci+1<ch.length?ch[ci+1].page:n+1; for(let p=c.page;p<end;p++) tmap[p-1]=ci; });
  const bodies=ch.map(()=>[]), anchored=new Set();
  for(const pr of paras){
    const ci=tmap[pr.page-1]; let a='';
    for(let p=pr.page; p>=1 && !anchored.has(p) && tmap[p-1]===ci; p--){ a+=`<span id="p${p}"></span>`; anchored.add(p); if(p<pr.page) break; }
    bodies[ci].push(pr.h?`<h2>${a}${xesc(pr.t)}</h2>`:`<p>${a}${xesc(pr.t)}</p>`);
  }
  for(let p=1;p<=n;p++) if(!anchored.has(p)) bodies[tmap[p-1]].push(`<span id="p${p}"></span>`);
  // EPUB
  const z=new JSZip(), title=xesc(m.title||'Libro');
  z.file('mimetype','application/epub+zip',{compression:'STORE'});
  z.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const items=ch.map((c,i)=>`<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine=ch.map((c,i)=>`<itemref idref="c${i}"/>`).join('');
  z.file('content.opf',`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${xesc(m.id)}</dc:identifier><dc:title>${title}</dc:title><dc:language>es</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items}</manifest><spine>${spine}</spine></package>`);
  z.file('nav.xhtml',`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Índice</title></head><body><nav epub:type="toc"><ol>${ch.map((c,i)=>`<li><a href="c${i}.xhtml">${xesc(c.title)}</a></li>`).join('')}</ol></nav></body></html>`);
  ch.forEach((c,i)=>z.file(`c${i}.xhtml`,`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="es"><head><title>${xesc(c.title)}</title></head><body>${bodies[i].join('\n')||'<p></p>'}</body></html>`));
  const blob=await z.generateAsync({type:'blob',mimeType:'application/epub+zip'});
  return {blob,tmap,pages:n,tch:ch.map(c=>({title:String(c.title).slice(0,120),page:c.page}))};
}


/* ---------- OCR para PDF escaneados (Tesseract, en el dispositivo) ---------- */
let ocrJob=null;
const BASE=new URL('.',location.href).href.replace(/\/$/,'');
const SIMD=(()=>{ try{ return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])); }catch{ return false; } })();
function loadScript(src){ return new Promise((res,rej)=>{ if(document.querySelector(`script[data-src="${src}"]`)) return res(); const sc=document.createElement('script'); sc.src=src; sc.dataset.src=src; sc.onload=res; sc.onerror=rej; document.head.appendChild(sc); }); }
function ocrPct(m){ return Math.round(100*(m.ocrDone||0)/(m.pages||1)); }
function updateOcrUI(){
  const m=cur; const b=$('b-view');
  if(m&&m.type==='pdf'&&!tmode){
    if(ocrJob&&ocrJob.id===m.id) b.textContent=`Texto ${ocrPct(m)}%`;
    else b.textContent='Texto';
  }
  if(!cur) renderLib();
}
async function ocrPrompt(m){
  if(ocrJob&&ocrJob.id===m.id){
    const v=await dialog({title:'Reconociendo el texto',html:`<p class="muted">Página ${m.ocrDone||0} de ${m.pages||'?'} (${ocrPct(m)}%). Puedes seguir leyendo mientras tanto; deja la app abierta. Cuando termine, el botón «Texto» abrirá el libro en modo texto.</p>`,buttons:[{label:'Detener',value:'stop',cls:'dang'},{label:'Seguir leyendo',value:null,cls:'pri'}]});
    if(v==='stop'){ ocrJob.stop=true; toast('Reconocimiento en pausa. Puedes continuarlo cuando quieras.'); }
    return;
  }
  const resume=m.ocrDone>0;
  const v=await dialog({title:'PDF escaneado',html:`<p class="muted">Este PDF son imágenes de páginas, así que no tiene texto. La app puede <b>reconocer el texto</b> (OCR) en español e inglés, directamente en tu dispositivo y sin enviar nada a ningún sitio.</p><p class="muted">Tarda unos segundos por página${m.pages?` (este tiene ${m.pages})`:''}. Puedes seguir leyendo mientras tanto, con la app abierta. ${resume?`Ya hay ${m.ocrDone} páginas hechas.`:'La primera vez descarga unos 8 MB de diccionarios.'}</p>`,
    buttons:[{label:'Ahora no',value:null},{label:resume?'Continuar':'Reconocer texto',value:'go',cls:'pri'}]});
  if(v==='go') startOcr(m);
}
async function startOcr(m){
  if(ocrJob){ if(ocrJob.id!==m.id) toast('Ya se está reconociendo otro libro. Espera a que termine.'); return; }
  const job={id:m.id,stop:false}; ocrJob=job;
  let worker=null, doc=null, wl=null;
  try{
    const blob=await getFile(m); if(!blob) throw new Error('nofile');
    m.ocr='running'; saveMeta(m); updateOcrUI();
    toast('Reconociendo el texto… puedes seguir leyendo.');
    await loadScript('tesseract.min.js');
    const core=SIMD?'tesseract-core-simd-lstm.js':'tesseract-core-lstm.js';
    worker=await Tesseract.createWorker(['spa','eng'],1,{workerPath:BASE+'/worker.min.js',corePath:BASE+'/'+core,langPath:BASE,gzip:true,workerBlobURL:false});
    doc=await pdfjsLib.getDocument({data:new Uint8Array(await blob.arrayBuffer())}).promise;
    const n=doc.numPages; m.pages=n;
    const store=(await idbGetFile(m.id+':ocr'))||{v:1,pages:{}};
    try{ wl=await navigator.wakeLock.request('screen'); }catch{}
    for(let i=1;i<=n&&!job.stop;i++){
      if(store.pages[i]) continue;
      const p=await doc.getPage(i), vp1=p.getViewport({scale:1}), sc=Math.min(3,1700/vp1.width), vp=p.getViewport({scale:sc});
      const c=document.createElement('canvas'); c.width=Math.round(vp.width); c.height=Math.round(vp.height);
      const ctx=c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height);
      await p.render({canvasContext:ctx,viewport:vp}).promise; p.cleanup();
      const {data}=await worker.recognize(c);
      store.pages[i]=(data.lines||[]).filter(l=>{ const t=(l.text||'').trim(); return t&&(l.confidence==null||l.confidence>35)&&(t.length>2||/^\d+$/.test(t)); }).map(l=>({x:l.bbox.x0,xe:l.bbox.x1,y:c.height-l.bbox.y1,h:Math.max(1,l.bbox.y1-l.bbox.y0),t:l.text.replace(/\s+/g,' ').trim()}));
      c.width=c.height=0;
      await idbPutFile(m.id+':ocr',store);
      m.ocrDone=Object.keys(store.pages).length;
      if(i%5===0||i===n) saveMeta(m); else metas[m.id]=m;
      updateOcrUI();
    }
    if(job.stop){ m.ocr='paused'; saveMeta(m); }
    else{
      const marks=await outlineMarks(doc);
      const pages=[]; for(let i=1;i<=n;i++) pages.push(store.pages[i]||[]);
      const r=await buildTextEpub(pages,marks,n,m);
      await idbPutFile(m.id+TXTKEY,r.blob);
      m.tmap=r.tmap; m.tch=r.tch; m.ocr='done'; saveMeta(m);
      toast(`«${m.title}» ya se puede leer en modo texto`);
      if(mode==='google'&&token){ try{ m.ocrFile=await uploadAppData('ocr_'+m.id+'.epub',r.blob); saveMeta(m); }catch{} }
    }
  }catch(e){
    m.ocr='paused'; saveMeta(m);
    toast(e&&e.message==='nofile'?'No se encuentra el archivo del libro en este dispositivo.':'No se pudo continuar el reconocimiento de texto. Comprueba tu conexión la primera vez e inténtalo de nuevo.');
  }finally{
    try{ if(worker) await worker.terminate(); }catch{}
    try{ if(doc) doc.destroy(); }catch{}
    try{ if(wl) wl.release(); }catch{}
    ocrJob=null; updateOcrUI(); renderLib();
  }
}
async function uploadAppData(name,blob){
  const bnd='lector'+Date.now(), meta=JSON.stringify({name,parents:['appDataFolder']});
  const body=new Blob([`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: ${blob.type||'application/octet-stream'}\r\n\r\n`,blob,`\r\n--${bnd}--`]);
  return (await (await api('/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+bnd},body})).json()).id;
}


/* ---------- importar notas de Kindle (My Clippings.txt o cuaderno exportado en HTML) ---------- */
const KCOL={yellow:'#ffd54a',amarillo:'#ffd54a',blue:'#6fb6ff',azul:'#6fb6ff',pink:'#ff8fb8',rosa:'#ff8fb8',orange:'#ffb74d',naranja:'#ffb74d',green:'#8be08b',verde:'#8be08b',purple:'#c39bff',morado:'#c39bff',violeta:'#c39bff'};
function parseClippings(txt){
  const books={};
  for(const raw of txt.replace(/^\uFEFF/,'').split(/\r?\n==========\r?\n?/)){
    const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/); while(lines.length&&!lines[0].trim()) lines.shift();
    if(lines.length<2) continue;
    const title=lines[0].replace(/^\uFEFF/,'').trim(), meta=lines[1];
    const text=lines.slice(2).join('\n').trim();
    const type=/bookmark|marcador/i.test(meta)?'bm':/\b(note|nota)\b/i.test(meta)?'note':'hl';
    const pg=(meta.match(/(?:page|p[aá]gina)\s+([0-9ivxlcdm]+)/i)||[])[1]||'';
    const lm=meta.match(/(?:location|loc\.|posici[oó]n|ubicaci[oó]n)\s+(\d+)(?:\s*-\s*(\d+))?/i);
    const l0=lm?Number(lm[1]):null, l1=lm&&lm[2]?Number(lm[2]):l0;
    (books[title]=books[title]||[]).push({type,text,page:pg,l0,l1});
  }
  return books;
}
function parseNotebookHtml(html){
  const d=new DOMParser().parseFromString(html,'text/html');
  const title=((d.querySelector('.bookTitle')||{}).textContent||'Libro de Kindle').trim();
  const items=[]; let last=null;
  d.querySelectorAll('.noteHeading').forEach(h=>{
    const head=h.textContent.replace(/\s+/g,' ').trim(); let t=h.nextElementSibling; while(t&&!t.classList.contains('noteText')) t=t.nextElementSibling;
    const text=t?t.textContent.trim():'';
    const pg=(head.match(/(?:page|p[aá]gina)\s+([0-9ivxlcdm]+)/i)||[])[1]||'';
    const lm=head.match(/(?:location|posici[oó]n|ubicaci[oó]n)\s+(\d+)/i);
    const col=(head.match(/\((\w+)\)/)||[])[1]; const span=h.querySelector('[class*="highlight_"]'); const cc=span&&(span.className.match(/highlight_(\w+)/)||[])[1];
    if(/^\s*(note|nota)\b/i.test(head)){ if(last&&!last.note) last.note=text; else items.push({type:'note',text,page:pg,l0:lm?Number(lm[1]):null}); return; }
    if(/bookmark|marcador/i.test(head)) return;
    last={type:'hl',text,page:pg,l0:lm?Number(lm[1]):null,color:KCOL[(col||cc||'').toLowerCase()]};
    items.push(last);
  });
  return {[title]:items};
}
/* cuaderno de Kindle exportado en PDF: «Pos. 25 | Resaltar (Naranja)» + frase + fecha + «Nota: …» */
async function parseNotebookPdf(buf){
  const doc=await pdfjsLib.getDocument({data:new Uint8Array(buf)}).promise;
  const {pages}=await extractTextPages(doc);
  let title=''; try{ const info=await doc.getMetadata(); title=(info.info&&info.info.Title)||''; }catch{}
  doc.destroy();
  const lines=[]; pages.forEach(L=>L.forEach(l=>lines.push(l.t.trim())));
  const HEAD=/^(?:(pos\.?|posici[oó]n|ubicaci[oó]n|loc\.?|location|p[aá]g\.?|p[aá]gina|page)\s*([0-9ivxlcdm]+)(?:\s*-\s*\d+)?\s*[|·•-]\s*)?(resaltar|resaltado|subrayado|subrayar|destacado|highlight|bookmark|marcador)\b\s*(?:\(([^)]+)\))?\s*(?:[|·•-]\s*(?:(pos\.?|posici[oó]n|loc\.?|location|p[aá]g\.?|p[aá]gina|page)\s*([0-9ivxlcdm]+)))?\s*$/i;
  const DATE=/^(\d{1,2}\s+(de\s+)?[a-záéíóúñ]{3,}\.?\s+(de\s+)?\d{4}|[a-z]{3,}\.?\s+\d{1,2},\s*\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})$/i;
  const NOTE=/^(nota|note)\s*:\s*(.*)$/i;
  const items=[]; let curIt=null, state='idle';
  const add=(t,x)=>{ if(!t) return x; if(/[A-Za-zÀ-ÿ]-$/.test(x)&&/^[a-záéíóúñü]/.test(t)) return x.slice(0,-1)+t; return x?x+' '+t:t; };
  for(const ln of lines){
    if(!ln) continue;
    const h=ln.match(HEAD);
    if(h){
      const kind=/bookmark|marcador/i.test(h[3])?'bm':'hl';
      const unit=(h[1]||h[5]||''), num=h[2]||h[6]||'';
      curIt={type:kind,text:'',color:KCOL[String(h[4]||'').toLowerCase().trim()],page:/p[aá]g|page/i.test(unit)?num:'',l0:/pos|loc|ubic/i.test(unit)?Number(num):null};
      items.push(curIt); state=kind==='bm'?'idle':'quote'; continue;
    }
    if(DATE.test(ln)){ state='idle'; continue; }
    const n=ln.match(NOTE);
    if(n){ if(curIt&&curIt.type==='hl'&&!curIt.note){ curIt.note=n[2]; state='note'; } else { curIt={type:'hl',text:'',note:n[2],noteOnly:true}; items.push(curIt); state='note'; } continue; }
    if(state==='quote') curIt.text=add(ln,curIt.text);
    else if(state==='note') curIt.note=add(ln,curIt.note);
  }
  const book=title.replace(/^(bloc de notas|notebook|cuaderno)\s*[:_-]?\s*/i,'').trim()||'Cuaderno de Kindle';
  return {[book]:items.filter(i=>i.type!=='bm'&&(i.text||i.note))};
}
function attachNotes(items){
  const out=[]; const hls=items.filter(i=>i.type==='hl');
  for(const it of items){
    if(it.type==='hl'){ out.push(it); continue; }
    if(it.type==='bm') continue;
    if(it.type!=='note'||!it.text) continue;
    const host=hls.filter(h=>!h.note&&h.l0!=null&&it.l0!=null&&it.l0>=h.l0-1&&it.l0<=(h.l1||h.l0)+1).pop();
    if(host) host.note=it.text; else out.push({type:'hl',text:'',note:it.text,page:it.page,noteOnly:true});
  }
  return out;
}
const kNorm=c=>{ if(/[\u2018\u2019\u201B\u2032`´]/.test(c)) return "'"; if(/[\u201C\u201D\u201E\u2033«»]/.test(c)) return '"'; if(/[\u2010-\u2015]/.test(c)) return '-'; if(c==='\u00AD'||c==='\u200B') return ''; if(/\s/.test(c)) return ' '; return c.toLowerCase(); };
function normStr(t){ let o='',sp=true; for(const ch of t){ const c=kNorm(ch); if(!c) continue; if(c===' '){ if(sp) continue; sp=true; } else sp=false; o+=c; } return o.trim(); }
function indexDoc(doc){
  const w=doc.createTreeWalker(doc.body||doc.documentElement,NodeFilter.SHOW_TEXT); let s='',o='',map=[],sp=true;
  for(let n=w.nextNode(); n; n=w.nextNode()){ const t=n.nodeValue; for(let i=0;i<t.length;i++){ const c=kNorm(t[i]); if(!c) continue; if(c===' '){ if(sp) continue; sp=true; } else sp=false; s+=c; o+=c===' '?' ':(c.length===1&&t[i].length===1?t[i]:c); map.push([n,i]); } }
  return {s,o,map};
}
async function kindleImport(file){
  if(!cur) return;
  let books;
  try{
    const head=new Uint8Array(await file.slice(0,5).arrayBuffer());
    if(String.fromCharCode(...head)==='%PDF-'||/\.pdf$/i.test(file.name)){ books=await parseNotebookPdf(await file.arrayBuffer()); const k=Object.keys(books)[0]; if(k==='Cuaderno de Kindle'){ const nm=file.name.replace(/\.pdf$/i,'').replace(/^(bloc de notas|notebook|cuaderno)\s*[:_-]*\s*/i,'').replace(/\s*\(\d+\)$/,'').replace(/_/g,' ').trim(); if(nm){ books={[nm]:books[k]}; } } }
    else { const txt=await file.text(); books=/<html|class="noteText"/i.test(txt)?parseNotebookHtml(txt):parseClippings(txt); }
  }catch{ return toast('No se pudo leer el archivo'); }
  const titles=Object.keys(books).filter(t=>books[t].some(i=>i.type!=='bm'));
  if(!titles.length) return toast('No hay subrayados ni notas en ese archivo');
  const words=t=>new Set(normStr(t).replace(/\(.*?\)/g,'').split(/[^a-z0-9áéíóúñü]+/).filter(w=>w.length>2));
  const mine=words(cur.title+' '+(cur.author||''));
  const score=t=>{ const w=words(t); let k=0; w.forEach(x=>{ if(mine.has(x)) k++; }); return k/Math.max(1,w.size); };
  titles.sort((a,b)=>score(b)-score(a));
  let pick=titles[0];
  if(titles.length>1||score(pick)<0.5){
    const v=await dialog({title:'¿De qué libro son las notas?',html:`<p class="muted">Elige el libro de Kindle cuyas notas quieres poner en «${esc(cur.title)}».</p><div id="kin-list" style="max-height:45vh;overflow:auto">${titles.slice(0,60).map((t,i)=>`<label class="ck"><input type="radio" name="kb" value="${i}" ${i===0?'checked':''}> ${esc(t)} <small style="color:var(--mute)">(${books[t].filter(x=>x.type!=='bm').length})</small></label>`).join('')}</div>`,buttons:[{label:'Cancelar',value:null},{label:'Importar',value:'ok',cls:'pri'}]});
    if(v!=='ok') return; const r=document.querySelector('#kin-list input:checked'); pick=titles[Number(r?r.value:0)];
  }
  const items=attachNotes(books[pick]);
  if(cur.type==='pdf'&&!tmode){ toast('Para colocar los subrayados en su sitio, la app usa el modo Texto'); await switchView('text'); if(!tmode){ toast('Este PDF no tiene texto: haz primero el reconocimiento (OCR).'); return; } }
  if(!book) return;
  const have=new Set((cur.hls||[]).flatMap(h=>[h.text,h.ktext]).filter(Boolean).map(normStr));
  const todo=items.filter(it=>!(it.text&&have.has(normStr(it.text))));
  const me=cur, found=[]; let n=0;
  $('loading').classList.remove('hide');
  const pending=todo.filter(it=>it.text&&!it.noteOnly).map(it=>({it,q:normStr(it.text)})).filter(x=>x.q.length>=3);
  const sections=[]; book.spine.each(sec=>sections.push(sec));
  for(const sec of sections){
    if(cur!==me) return;
    if(!pending.some(p=>!p.cfi)) break;
    $('loading').textContent=`Colocando notas de Kindle… sección ${++n} de ${sections.length}`;
    try{
      await sec.load(book.load.bind(book)); const doc=sec.document; if(!doc){ continue; }
      const ix=indexDoc(doc);
      for(const p of pending){ if(p.cfi) continue;
        let at=ix.s.indexOf(p.q), len=p.q.length;
        if(at<0&&p.q.length>60){ const head=p.q.slice(0,60); at=ix.s.indexOf(head); if(at>=0){ const tail=p.q.slice(-40), te=ix.s.indexOf(tail,at); len= te>at&&te-at<p.q.length*1.6? te-at+tail.length : Math.min(p.q.length, ix.s.length-at); } }
        if(at<0) continue;
        while(at>0&&/[a-z0-9áéíóúñüàèìòùç]/.test(ix.s[at-1])&&/[a-z0-9áéíóúñüàèìòùç]/.test(ix.s[at])){ at--; len++; }
        const a=ix.map[at], b=ix.map[Math.min(ix.map.length-1,at+len-1)];
        const r=doc.createRange(); r.setStart(a[0],a[1]); r.setEnd(b[0],b[1]+1);
        p.cfi=sec.cfiFromRange(r); p.real=r.toString().replace(/\s+/g,' ').trim(); p.ch=chapterOfCfi(p.cfi);
      }
    }catch{}
    try{ sec.unload(); }catch{}
  }
  $('loading').classList.add('hide');
  if(cur!==me) return;
  let placed=0, loose=0;
  for(const it of todo){
    const p=pending.find(x=>x.it===it);
    const h={id:uid8(), text:(it.text||it.note||'').slice(0,2000), ktext:it.text||'', note:it.noteOnly?'':(it.note||''), color:it.color||COLORS.amarillo, at:Date.now(), kindle:true};
    if(it.noteOnly){ h.text='Nota de Kindle'; h.note=it.note; }
    if(p&&p.cfi){ h.cfi=p.cfi; if(p.real&&p.real.length<=h.text.length+40) h.text=p.real.slice(0,2000); if(p.ch) h.ch=p.ch; placed++; } else { h.loose=true; h.kpage=it.page||''; loose++; }
    cur.hls=[...(cur.hls||[]),h]; if(h.cfi) drawHl(h);
  }
  saveMeta(cur); renderNav();
  const skipped=items.length-todo.length;
  dialog({title:'Notas de Kindle importadas',html:`<p class="muted">${placed} subrayados colocados en su sitio.${loose?` ${loose} no se encontraron igual en este libro (otra edición o traducción); están en la lista como «sin ubicar».`:''}${skipped?` ${skipped} ya estaban.`:''}</p>`,buttons:[{label:'Vale',value:null,cls:'pri'}]});
}
$('kin-file').onchange=e=>{ const f=e.target.files[0]; if(f) kindleImport(f); };

/* ---------- lector ---------- */
let cur=null, book=null, rend=null, pdf=null, pdfPage=1, chromeOn=false, selCfi=null, selText='';
async function openBook(id, target){
  const m=metas[id]; if(!m) return;
  lastAct=Date.now(); prevScreen=null;
  cur=m; m.opened=Date.now(); saveMeta(m);
  $('rd').classList.remove('hide'); $('lib').classList.add('hide'); $('fab').classList.add('hide');
  $('loading').classList.remove('hide'); $('loading').textContent= m.driveId?'Abriendo libro… (la primera vez en este dispositivo se descarga de tu Drive)':'Abriendo libro…';
  $('rd-title').textContent=m.title; $('tb-title').textContent=m.title;
  applyReaderLook(); hideChrome();
  history.pushState({reader:1},'');
  const blob=await getFile(m);
  if(cur!==m) return;
  if(!blob){ $('loading').textContent= m.driveId?'No se pudo descargar el libro de tu Drive. Comprueba tu conexión e inténtalo de nuevo.':'Este libro no está en este dispositivo. Ábrelo donde lo añadiste.'; showChrome(); return; }
  curBuf=await blob.arrayBuffer();
  await renderCurrent(target);
}
let curBuf=null, tmode=false;
async function renderCurrent(target){
  const m=cur; if(!m||!curBuf) return;
  $('b-view').classList.toggle('hide', m.type!=='pdf');
  try{
    if(m.type==='pdf' && m.view==='text'){
      const r=await pdfTextBook(curBuf);
      if(cur!==m) return;
      if(r==='scanned'){ m.view='page'; saveMeta(m); tmode=false; await openPdf(curBuf.slice(0)); $('loading').classList.add('hide'); updateOcrUI(); ocrPrompt(m); return; }
      else { tmode=true; await openEpub(await r.arrayBuffer(), target); }
    } else if(m.type==='pdf'){ tmode=false; await openPdf(curBuf.slice(0), target); if(!m.view&&!ls.get('lector-tip-txt',false)){ ls.set('lector-tip-txt',true); toast('Consejo: toca el centro y pulsa «Texto» para leer este PDF con letra ajustable.'); } }
    else { tmode=false; await openEpub(curBuf.slice(0), target); }
    $('b-view').textContent= tmode?'Página':'Texto';
    $('b-view').setAttribute('aria-label', tmode?'Ver página original del PDF':'Leer el PDF en modo texto');
    updateOcrUI();
    $('loading').classList.add('hide');
  }catch(e){ $('loading').classList.remove('hide'); $('loading').textContent='No se pudo abrir el libro. Puede que tenga DRM, contraseña o esté dañado.'; showChrome(); }
}
function teardown(){
  browse=null; $('back-pill').classList.add('hide');
  try{ if(rend) rend.destroy(); if(book) book.destroy(); }catch{}
  try{ if(pdf) pdf.destroy(); }catch{}
  rend=book=pdf=null; $('epub').innerHTML='';
  ['sheet-nav','sheet-set','pop'].forEach(i=>$(i).classList.add('hide'));
}
async function switchView(v, target){
  const m=cur; if(!m||m.type!=='pdf'||!curBuf) return;
  let tgt=target;
  if(v==='text' && !tgt && pdf && m.tmap){ const ci=m.tmap[pdfPage-1]; if(ci!=null) tgt=`c${ci}.xhtml#p${pdfPage}`; }
  if(v==='page' && tmode && m.pages){ m.loc=m.tpage||Math.max(1,Math.round((m.pct||0)*(m.pages-1))+1); m.pageAt=Date.now(); }
  const fromPage=pdfPage;
  teardown(); m.view=v; saveMeta(m);
  $('loading').classList.remove('hide'); $('loading').textContent= v==='text'?'Preparando modo texto…':'Abriendo página original…';
  if(v==='text' && !tgt) tgt={page:fromPage};
  await renderCurrent(tgt);
}
function closeBook(){
  if(!cur) return;
  teardown(); cur=null; curBuf=null; tmode=false;
  $('rd').classList.add('hide'); $('lib').classList.remove('hide'); $('fab').classList.remove('hide');
  renderLib(); syncNow();
}
$('b-back').onclick=()=>{ if(history.state&&history.state.reader) history.back(); else closeBook(); };
addEventListener('popstate',()=>{ if(cur) closeBook(); });

const THEMES={white:['#ffffff','#141414'],sepia:['#f4ecd8','#3b2f1e'],night:['#1b1b1b','#d6d6d6'],black:['#000000','#bdbdbd']};
const FONTS={Literata:"Literata, Georgia, serif", Georgia:"Georgia, 'Times New Roman', serif", Atkinson:"'Atkinson Hyperlegible', Inter, sans-serif", Original:null};
function applyWarm(){ $('warm').style.opacity=String(S.warm||0); }
function applyReaderLook(){
  applyWarm();
  const r=$('rd'); r.classList.remove('sepia','night','black'); if(S.theme!=='white') r.classList.add(S.theme);
  r.style.setProperty('--mx', S.mx+'px');
  r.classList.toggle('two', !!(S.spread&&S.flow!=='scroll'));
  r.classList.toggle('pdfpage', !!(pdf&&!rend));
  const mc=document.querySelector('meta[name=theme-color]'); if(mc) mc.content= cur? THEMES[S.theme][0] : '#ffffff';
  if(rend) styleRend();
  if(pdf) renderPdf();
}
function styleRend(){
  const [bg,fg]=THEMES[S.theme];
  rend.themes.override('color',fg,true); rend.themes.override('background',bg,true);
  rend.themes.override('line-height',String(S.lh),true);
  if(FONTS[S.font]) rend.themes.override('font-family',FONTS[S.font],true); else rend.themes.override('font-family','inherit');
  rend.themes.fontSize(S.size+'%');
  try{ rend.resize(); }catch{}
}

/* EPUB */
async function openEpub(buf, target){
  $('rd').classList.remove('pdfpage');
  const LOC=tmode?'tloc':'loc', LOCS=tmode?'tlocs':'locs';
  $('pdfwrap').classList.add('hide'); $('epub').classList.remove('hide');
  book=ePub(buf);
  rend=book.renderTo('epub', S.flow==='scroll'? {width:'100%',height:'100%',flow:'scrolled',manager:'continuous',allowScriptedContent:false} : {width:'100%',height:'100%',flow:'paginated',spread:S.spread?'auto':'none',minSpreadWidth:900,allowScriptedContent:false});
  rend.hooks.content.register(c=>{ try{ c.addStylesheet('https://fonts.googleapis.com/css2?family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,600;1,7..72,400&family=Atkinson+Hyperlegible:wght@400;700&display=swap'); c.addStylesheetRules({'::selection':{background:'rgba(232,115,12,.35)'},'p':{'text-align':'justify',hyphens:'auto'}}); }catch{} });
  styleRend();
  rend.on('relocated',onRelocated);
  rend.on('selected',(cfi,contents)=>{ selCfi=cfi; try{ selText=contents.window.getSelection().toString().trim(); }catch{ selText=''; } showPop(contents); });
  rend.on('click',e=>{ const w=e.view; if(w&&w.getSelection&&String(w.getSelection())) return; tapAt(frameX(e)); });
  let sx=0,sy=0;
  rend.on('touchstart',e=>{ const t=e.changedTouches[0]; sx=t.screenX; sy=t.screenY; });
  rend.on('touchend',e=>{ if(S.flow==='scroll'&&rend) return; const t=e.changedTouches[0]; const dx=t.screenX-sx, dy=t.screenY-sy; if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.5){ const w=e.view; if(w&&String(w.getSelection())) return; dx<0?next():prev(); } });
  rend.on('keyup',keyNav);
  let start=cur[LOC]||undefined;
  if(typeof target==='string') start=target;
  else if(target&&target.page&&cur.tmap){ const ci=cur.tmap[target.page-1]; if(ci!=null) start=`c${ci}.xhtml#p${target.page}`; }
  else if(tmode&&cur.tmap&&(cur.pageAt||0)>(cur.textAt||0)&&cur.loc){ const pg=Number(cur.loc), ci=cur.tmap[pg-1]; if(ci!=null) start=`c${ci}.xhtml#p${pg}`; }
  await rend.display(start);
  buildEpubChapters();
  { let ch=false; (cur.hls||[]).forEach(h=>{ if(h.cfi&&!h.ch){ const c=chapterOfCfi(h.cfi); if(c){ h.ch=c; ch=true; } } }); if(ch) saveMeta(cur); }
  (cur.hls||[]).forEach(drawHl);
  if(!cur.cover&&!tmode){ const me=cur; book.loaded.metadata.then(async md=>{ try{ if(md.creator&&!me.author) me.author=md.creator; const u=await book.coverUrl(); if(u) me.cover=await imgToCover(u); saveMeta(me); }catch{} }); }
  const me=cur;
  book.ready.then(async()=>{
    if(me[LOCS]){ try{ book.locations.load(me[LOCS]); }catch{} }
    else { await book.locations.generate(1600); me[LOCS]=book.locations.save(); idbPutMeta(me); }
    if(cur===me) numberChapters();
    const l=rend && rend.currentLocation(); if(l&&l.start) onRelocated(l);
  });
}
function frameX(e){ try{ const fr=e.view.frameElement.getBoundingClientRect(); return fr.left+e.clientX; }catch{ return innerWidth/2; } }
function onRelocated(loc){
  if(!cur||!loc||!loc.start||!book) return;
  readTick(); measureScreen(loc);
  setBmIcon();
  if(!browse) cur[tmode?'tloc':'loc']=loc.start.cfi;
  if(tmode&&!browse) cur.textAt=Date.now();
  if(tmode){ const me=cur; try{ book.getRange(loc.start.cfi).then(r=>{ const pg=pageFromRange(r); if(pg&&cur===me){ if(!browse) me.tpage=pg; showChapter(epubChapter(loc.start.index), epubInfo(loc,me.pct,pg), $('slider').value/1000); } }).catch(()=>{}); }catch{} }
  let p=null;
  if(book.locations && book.locations.length()){ p=book.locations.percentageFromCfi(loc.start.cfi); }
  if(p!=null){ if(!browse) cur.pct=p; $('slider').value=Math.round(p*1000); }
  showChapter(epubChapter(loc.start.index), epubInfo(loc,p,cur.tpage), p);
  if(!browse) saveMeta(cur);
}
/* capítulos */
let chList=[], curCh=-1;
/* qué cuenta como capítulo: sí prólogo, capítulos y epílogo; no portada, copyright, dedicatoria, agradecimientos, sobre el autor… */
const MATTER=/^\s*(cover|portada|cubierta|title(\s*page)?|half[-\s]?title|t[ií]tulo|p[aá]gina de t[ií]tulo|copyright|cr[eé]ditos|derechos|legal|dedication|dedicatoria|epigraph|ep[ií]grafe|(table\s+of\s+)?contents|[ií]ndice|contenidos?|sumario|also\s+by|other\s+(books|titles)|otros\s+(libros|t[ií]tulos)|del\s+mismo\s+autor|de\s+la\s+misma\s+autora|praise|elogios|acknowledg(e)?ments?|agradecimientos?|about\s+the\s+authors?|sobre\s+(el|la|los)\s+autor(a|es)?|acerca\s+de(l|\s+la)\s+autor(a)?|meet\s+the\s+author|biograf[ií]a|author'?s'?\s+note|a\s+note\s+(from|on|to)|nota\s+(de\s+la\s+autora|del\s+autor|de\s+los\s+autores|para\s+el\s+lector|sobre)|glossary|glosario|maps?|mapas?|pronunciation|gu[ií]a\s+de\s+pronunciaci[oó]n|dramatis\s+personae|cast\s+of\s+characters|personajes|newsletter|discover\s+more|sneak\s+peek|excerpt|extracto|avance|teaser|bonus|reading\s+group|book\s+club|discussion\s+questions|gu[ií]a\s+de\s+lectura|start\s+reading|inicio|oceanofpdf|landmarks?|playlist|banda\s+sonora|soundtrack|jerarqu[ií]a|[aá]rbol\s+geneal[oó]gico|family\s+tree|ap[eé]ndices?|appendix|cronolog[ií]a|timeline|extras?|contenido\s+(extra|adicional)|preview|adelanto|lee\s+(un|el)\s+(fragmento|primer)|keep\s+reading|sigue\s+leyendo|content\s+warning|aviso\s+de\s+contenido|trigger\s+warning|advertencia)\b/i;
const PART=/^\s*(part|parte|book|libro)\s+([ivxlcdm]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|uno|dos|tres|cuatro|cinco|primer[ao]?|segund[ao]|tercer[ao]?|cuart[ao]|quint[ao])\b/i;
let chTotal=0;
const STORY=/^\s*((cap[ií]tulo|chapter|cap\.|ch\.)\s*[0-9a-záéíóúñ]+|\d+\.?(\s|$)|[ivxlcdm]+\.?(\s|$)|pr[oó]logo|prologue|ep[ií]logo|epilogue|interludio|interlude|pre[aá]mbulo)/i;
const EXTRA=/\b(extra|bonus|adicional)\b/i;
/* tamaño aproximado de cada sección del índice (para distinguir capítulos de páginas sueltas) */
function chapterSizes(){
  try{
    if(pdf||chList.some(c=>c.page)) { return chList.map((c,i)=>{ const nx=chList.slice(i+1).find(x=>x.page>c.page); return nx? nx.page-c.page : ((cur.pages||c.page)-c.page+1); }); }
    const L=book&&book.locations&&book.locations._locations; if(!L||!L.length) return null;
    const per={}; for(const cfi of L){ const m=String(cfi).match(/epubcfi\(\/6\/(\d+)/); if(m){ const k=Number(m[1])/2-1; per[k]=(per[k]||0)+1; } }
    const share={}; chList.forEach(c=>{ share[c.idx]=(share[c.idx]||0)+1; });
    return chList.map((c,i)=>{ let tot=0; const nx=chList.slice(i+1).find(x=>x.idx>c.idx); const end=nx?nx.idx:c.idx+1; for(let k=c.idx;k<end;k++) tot+=per[k]||0; return Math.max(tot/(share[c.idx]||1),0.2); });
  }catch{ return null; }
}
function numberChapters(){
  const bt=normStr((cur&&cur.title)||''), au=normStr((cur&&cur.author)||'').split(' ').filter(w=>w.length>3);
  const other=c=>{ const t=normStr(c.title); return MATTER.test(c.title)||PART.test(c.title)||(bt&&(t===bt||bt.startsWith(t)||t.startsWith(bt)))||/^(sobre|about|acerca)\b/i.test(c.title)||(au.length&&au.some(w=>t.includes(w))&&!STORY.test(c.title)); };
  const cand=chList.filter(c=>!other(c));
  const story=cand.filter(c=>STORY.test(c.title));
  const strict= story.length>=3 && story.length>=cand.length*0.6;
  const okv=chList.map(c=> strict? (STORY.test(c.title)&&!EXTRA.test(c.title)&&!other(c)) : !other(c));
  if(!strict){
    // sin «Capítulo N»: lo corto al principio y al final del libro (mapas, playlist, extras…) no cuenta como capítulo
    const sz=chapterSizes();
    if(sz){ const v=sz.filter((x,i)=>okv[i]).sort((a,b)=>a-b), med=v[Math.floor(v.length/2)]||0;
      if(med>0){ for(let i=0;i<chList.length&&(!okv[i]||sz[i]<med*0.3);i++){ okv[i]=false; } for(let i=chList.length-1;i>=0&&(!okv[i]||sz[i]<med*0.3);i--){ okv[i]=false; } }
      // y lo «extra» al final, aunque sea largo
      for(let i=chList.length-1;i>=0&&(!okv[i]||EXTRA.test(chList[i].title));i--) okv[i]=false;
    }
  }
  let k=0; chList.forEach((c,i)=>{ c.num= okv[i]? ++k : 0; }); chTotal=k;
}
function niceTitle(t){ t=String(t||'').trim(); if(t.length>3&&t===t.toUpperCase()&&/[A-ZÁÉÍÓÚÑ]/.test(t)) t=t.toLowerCase().replace(/(^|[\s\-—:(«"“])([a-záéíóúñü])/g,(m,a,b)=>a+b.toUpperCase()); return t; }
function buildEpubChapters(){
  chList=[];
  try{ const walk=(items,d)=>items.forEach(it=>{ const sec=book.spine.get(it.href.split('#')[0]); if(sec) chList.push({title:it.label.trim(),href:it.href,idx:sec.index}); if(it.subitems&&it.subitems.length&&d<1) walk(it.subitems,d+1); }); walk(book.navigation?book.navigation.toc:[],0); }catch{}
  chList=chList.map((c,o)=>({...c,o})).sort((a,b)=>a.idx-b.idx||a.o-b.o);
  numberChapters();
}
const fmtLeft=n=>n==null?null:n<=0?'última página del capítulo':`quedan ${n} pág. del capítulo`;
function epubInfo(loc,p,tpage){
  const tl=timeLeftEpub(loc);
  if(tmode){ const ci=epubChapter(loc.start.index), nx=cur.tch&&cur.tch[ci+1]; return {pageCur:tpage||null,pageTot:cur.pages||null,left:nx&&tpage?fmtLeft(nx.page-tpage):null,time:tl}; }
  const n=book.locations&&book.locations.length(); const tot=n?Math.max(1,Math.round(n*1600/1500)):null;
  const d=loc.start.displayed;
  return {pageCur:tot&&p!=null?Math.min(tot,Math.max(1,Math.ceil(p*tot))):null,pageTot:tot,approx:true,left:d?fmtLeft(d.total-d.page):null,time:tl};
}
function epubChapter(idx){ let r=-1; chList.forEach((c,i)=>{ if(c.idx<=idx) r=i; }); return r; }
function pdfChapter(page){ let r=-1; chList.forEach((c,i)=>{ if(c.page<=page) r=i; }); return r; }
function showChapter(i, info, p){
  curCh=i; info=info||{};
  const c=chList[i];
  const tt=c?niceTitle(c.title):'', same=c&&c.num&&Number((tt.match(/^(?:cap[ií]tulo|chapter)\s+(\d+)$/i)||[])[1])===c.num;
  const label= c? (same? `${tt} de ${chTotal}` : tt+(c.num&&chTotal>1?` · ${c.num} de ${chTotal}`:'')) : '';
  const pg= info.pageTot&&info.pageCur? `${info.approx?'≈ ':''}pág. ${info.pageCur} de ${info.pageTot}` : info.pageTot? `${info.approx?'≈ ':''}${info.pageTot} pág.` : '';
  const pc= p!=null? Math.round(p*100)+'%' : '';
  $('rd-loc').textContent=label||pg; $('rd-pct').textContent=[label?pg:'',pc].filter(Boolean).join(' · ');
  $('bb-loc').textContent=label||pg; $('bb-pct').textContent=[label?pg:'',pc,info.left].filter(Boolean).join(' · ');
  $('bb-time').textContent=info.time||''; $('rd-time').textContent=info.time?info.time.split(' · ')[0]:'';
}
function pageFromRange(r){
  try{ const n=r.startContainer, doc=n.ownerDocument||n; let last=null;
    for(const el of doc.querySelectorAll('span[id^="p"]')){ if(!/^p\d+$/.test(el.id)) continue; const pos=el.compareDocumentPosition(n); if(pos&Node.DOCUMENT_POSITION_FOLLOWING||pos===0) last=el; else break; }
    return last? Number(last.id.slice(1)) : null; }catch{ return null; }
}
function drawHl(h){ if(!rend||!h.cfi) return; try{ rend.annotations.remove(h.cfi,'highlight'); rend.annotations.highlight(h.cfi,{id:h.id},()=>editHl(h.id),'hl',{fill:h.color,'fill-opacity':'0.4','mix-blend-mode':'multiply'}); }catch{} }

/* PDF */
async function openPdf(buf){
  tmode=false; $('rd').classList.add('pdfpage');
  $('epub').classList.add('hide'); $('pdfwrap').classList.remove('hide');
  pdf=await pdfjsLib.getDocument({data:new Uint8Array(buf)}).promise;
  let startPg=Number(cur.loc)||1;
  if((cur.textAt||0)>(cur.pageAt||0)){ if(cur.tpage) startPg=cur.tpage; else if(cur.pct!=null) startPg=Math.round(cur.pct*(pdf.numPages-1))+1; }
  pdfPage=Math.min(Math.max(1,startPg),pdf.numPages); cur.pages=pdf.numPages;
  chList=[]; try{ const mk=await outlineMarks(pdf); const seen=new Set(); mk.sort((a,b)=>a.page-b.page).forEach(m=>{ if(!seen.has(m.page)){ seen.add(m.page); chList.push(m); } }); }catch{}
  if(chList.length<2&&cur.tch) chList=cur.tch.map(c=>({...c}));
  numberChapters();
  if(!cur.cover){ try{ cur.cover=await pdfCover(pdf); cur.pages=pdf.numPages; saveMeta(cur); }catch{} }
  await renderPdf();
}
let pdfTask=null;
/* recorte automático de márgenes blancos */
const cropCache=new Map(); let bookCrop=null, cropDoc=null;
async function pageBox(p){
  const key=p.pageNumber; if(cropCache.has(key)) return cropCache.get(key);
  const vp1=p.getViewport({scale:1}), sc=Math.min(1,320/vp1.width), vp=p.getViewport({scale:sc});
  const c=document.createElement('canvas'); c.width=Math.ceil(vp.width); c.height=Math.ceil(vp.height);
  const x=c.getContext('2d',{willReadFrequently:true}); x.fillStyle='#fff'; x.fillRect(0,0,c.width,c.height);
  await p.render({canvasContext:x,viewport:vp}).promise;
  const d=x.getImageData(0,0,c.width,c.height).data, W=c.width, H=c.height;
  let x0=W,y0=H,x1=-1,y1=-1;
  for(let y=0;y<H;y++){ let n=0; for(let i=0;i<W;i++){ const o=(y*W+i)*4; if(d[o]+d[o+1]+d[o+2]<690){ n++; if(i<x0)x0=i; if(i>x1)x1=i; } } if(n){ if(y<y0)y0=y; y1=y; } }
  c.width=c.height=0;
  const box= x1<0? null : {x0:x0/W,y0:y0/H,x1:(x1+1)/W,y1:(y1+1)/H};
  cropCache.set(key,box); return box;
}
const unionBox=(a,b)=>!a?b:!b?a:{x0:Math.min(a.x0,b.x0),y0:Math.min(a.y0,b.y0),x1:Math.max(a.x1,b.x1),y1:Math.max(a.y1,b.y1)};
async function computeBookCrop(){
  if(cropDoc===pdf) return; cropDoc=pdf; cropCache.clear(); bookCrop=null;
  const n=pdf.numPages, picks=[...new Set([.15,.3,.45,.6,.75,.9].map(f=>Math.min(n,Math.max(1,Math.round(f*n)))))];
  const boxes=[]; for(const i of picks){ try{ const b=await pageBox(await pdf.getPage(i)); if(b) boxes.push(b); }catch{} }
  if(!boxes.length) return;
  // márgenes típicos del libro (mediana), para que el tamaño no salte de una página a otra
  const med=k=>{ const v=boxes.map(b=>b[k]).sort((a,b)=>a-b); return v[Math.floor(v.length/2)]; };
  bookCrop={x0:med('x0'),y0:med('y0'),x1:med('x1'),y1:med('y1')};
}
async function renderPdf(){
  if(!pdf||!cur) return;
  if(pdfTask){ try{ pdfTask.cancel(); }catch{} }
  const doc=pdf, p=await pdf.getPage(pdfPage);
  const st=$('stage'), vp1=p.getViewport({scale:1});
  let box={x0:0,y0:0,x1:1,y1:1};
  if(S.crop){ try{ await computeBookCrop(); const pb=await pageBox(p); if(pb) box=unionBox(bookCrop,pb); }catch{} if(pdf!==doc) return;
    const pad=0.012; box={x0:Math.max(0,box.x0-pad),y0:Math.max(0,box.y0-pad),x1:Math.min(1,box.x1+pad),y1:Math.min(1,box.y1+pad)}; }
  const bw=(box.x1-box.x0)*vp1.width, bh=(box.y1-box.y0)*vp1.height;
  const s=Math.min(st.clientWidth/bw, st.clientHeight/bh);
  const dpr=Math.min(devicePixelRatio||1,3), sc=s*dpr;
  const vp=p.getViewport({scale:sc, offsetX:-box.x0*vp1.width*sc, offsetY:-box.y0*vp1.height*sc});
  const c=$('pdfc'); c.width=Math.round(bw*sc); c.height=Math.round(bh*sc); c.style.width=(bw*s)+'px'; c.style.height=(bh*s)+'px';
  pdfTask=p.render({canvasContext:c.getContext('2d'),viewport:vp});
  try{ await pdfTask.promise; }catch{}
  pdfTask=null;
  if(!cur) return;
  readTick();
  const pp=pdf.numPages>1?(pdfPage-1)/(pdf.numPages-1):1;
  if(!browse){ cur.loc=pdfPage; cur.pageAt=Date.now(); cur.pct=pp; }
  setBmIcon();
  const ci=pdfChapter(pdfPage), nx=chList[ci+1];
  showChapter(ci,{pageCur:pdfPage,pageTot:pdf.numPages,left:ci>=0&&nx?fmtLeft(nx.page-pdfPage):null,time:timeLeftPdf(ci)},pp);
  $('slider').value=Math.round(pp*1000);
  if(!browse) saveMeta(cur);
}
let pdfSx=0,pdfSy=0,lastTouch=0;
const readArea=t=>t===$('rd')||t===$('stage')||t===$('epub')||!!t.closest('#pdfwrap')||t.id==='rd-head'||t.id==='rd-foot'||!!t.closest('#rd-head,#rd-foot');
$('rd').addEventListener('touchstart',e=>{ if(!readArea(e.target)) return; lastTouch=Date.now(); pdfSx=e.touches[0].clientX; pdfSy=e.touches[0].clientY; },{passive:true});
$('rd').addEventListener('touchend',e=>{ if(!readArea(e.target)) return; e.preventDefault(); const t=e.changedTouches[0], dx=t.clientX-pdfSx, dy=t.clientY-pdfSy; if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.5) dx<0?next():prev(); else if(Math.abs(dx)<10&&Math.abs(dy)<10) tapAt(t.clientX); });
$('rd').addEventListener('click',e=>{ if(!readArea(e.target)) return; if(Date.now()-lastTouch>800) tapAt(e.clientX); });

/* navegación */
function next(){ hidePop(); noteTurn(1); if(rend) rend.next(); else if(pdf&&pdfPage<pdf.numPages){ pdfPage++; renderPdf(); } }
function prev(){ hidePop(); noteTurn(-1); if(rend) rend.prev(); else if(pdf&&pdfPage>1){ pdfPage--; renderPdf(); } }
function tapAt(x){ silentReconnect(); if(!$('pop').classList.contains('hide')) return hidePop(); if(rend&&S.flow==='scroll') return toggleChrome(); const w=innerWidth; if(x<w*.25) prev(); else if(x>w*.75) next(); else toggleChrome(); }
function keyNav(e){ if(e.key==='ArrowRight'||e.key==='PageDown') next(); if(e.key==='ArrowLeft'||e.key==='PageUp') prev(); }
document.addEventListener('keyup',e=>{ if(cur && !e.target.closest('textarea,input')) keyNav(e); });
function toggleChrome(){ chromeOn?hideChrome():showChrome(); }
function showChrome(){ chromeOn=true; $('chrome').classList.remove('hide'); }
function hideChrome(){ chromeOn=false; $('chrome').classList.add('hide'); }
$('slider').oninput=()=>{ $('bb-pct').textContent=Math.round($('slider').value/10)+'%'; };
$('slider').onchange=()=>{ const p=$('slider').value/1000; startBrowse();
  if(rend&&book.locations.length()) rend.display(book.locations.cfiFromPercentage(p));
  else if(pdf){ pdfPage=Math.max(1,Math.round(p*(pdf.numPages-1))+1); renderPdf(); } };
addEventListener('resize',()=>{ if(pdf) renderPdf(); });

/* selección → subrayar */
/* colores: los 4 de siempre + recientes + cualquiera (selector o código HTML) */
function normColor(v){ v=String(v||'').trim(); if(!v) return null; if(/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) v='#'+v; if(!CSS.supports('color',v)) return null; const x=document.createElement('canvas').getContext('2d'); x.fillStyle='#000'; x.fillStyle=v; return x.fillStyle; }
function recentColors(){ return (S.recent||[]).filter(c=>!Object.values(COLORS).includes(c)).slice(0,4); }
function useColor(c){ if(Object.values(COLORS).includes(c)) return; S.recent=[c,...(S.recent||[]).filter(x=>x!==c)].slice(0,6); saveSet(); }
const PICK_ICON='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.5 3.3A1.5 1.5 0 0 1 12 22z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/></svg>';
function showPop(contents){
  const pop=$('pop');
  pop.innerHTML=Object.entries(COLORS).map(([n,c])=>`<button class="dot" style="background:${c}" data-c="${c}" aria-label="Subrayar en ${n}"></button>`).join('')
    +recentColors().map(c=>`<button class="dot" style="background:${esc(c)}" data-c="${esc(c)}" aria-label="Subrayar en ${esc(c)}"></button>`).join('')
    +`<button class="dot pick" data-pick aria-label="Elegir otro color">${PICK_ICON}</button><button class="tx" data-note>Nota</button><button class="tx" data-def>Definir</button><button class="tx" data-copy>Copiar</button>`;
  let top=80,left=innerWidth/2;
  try{ const r=contents.window.getSelection().getRangeAt(0).getBoundingClientRect(); const fr=contents.window.frameElement.getBoundingClientRect(); top=fr.top+r.top-62; left=fr.left+r.left+r.width/2; if(top<60) top=fr.top+r.bottom+12; }catch{}
  pop.classList.remove('hide');
  const w=pop.offsetWidth; pop.style.left=Math.max(8,Math.min(innerWidth-w-8,left-w/2))+'px'; pop.style.top=Math.max(8,top)+'px';
}
function hidePop(){ $('pop').classList.add('hide'); }
$('pop').addEventListener('click',async e=>{
  const b=e.target.closest('button'); if(!b||!selCfi||!cur) return;
  if(b.dataset.def!==undefined){ const t=selText; clearSel(); return lookup(t); }
  if(b.dataset.copy!==undefined){ try{ await navigator.clipboard.writeText(selText); toast('Copiado'); }catch{ toast('No se pudo copiar'); } return clearSel(); }
  let color=b.dataset.c||COLORS.amarillo;
  if(b.dataset.pick!==undefined){ const keep=selCfi, kt=selText; hidePop(); const c=await colorDialog(S.recent&&S.recent[0]||'#ff9800'); selCfi=keep; selText=kt; if(!c) return clearSel(); color=c; }
  useColor(color);
  const h={id:uid8(), cfi:selCfi, text:selText.slice(0,2000), color, note:'', at:Date.now(), ch:chapterOfCfi(selCfi)};
  if(b.dataset.note!==undefined){ hidePop(); const n=await dialog({title:'Añadir nota',html:`<p class="muted" style="font-family:Literata,serif">«${esc(h.text.slice(0,180))}${h.text.length>180?'…':''}»</p><textarea placeholder="Escribe tu nota"></textarea>`,buttons:[{label:'Cancelar',value:null},{label:'Guardar',value:'__ta',cls:'pri'}]}); if(n===null) return clearSel(); h.note=n.trim(); }
  cur.hls=[...(cur.hls||[]),h]; saveMeta(cur); drawHl(h); clearSel(); toast(h.note?'Nota guardada':'Subrayado guardado');
});
function clearSel(){ hidePop(); selCfi=null; try{ rend.getContents().forEach(c=>c.window.getSelection().removeAllRanges()); }catch{} }

/* marcapáginas (toca para poner o quitar) */
function cfiCmp(a,b){ try{ return new ePub.CFI().compare(a,b); }catch{ return a<b?-1:a>b?1:0; } }
function curBookmark(){
  if(!cur) return null;
  const bms=(cur.hls||[]).filter(h=>h.bm);
  if(pdf&&!rend) return bms.find(h=>Number(h.mark)===pdfPage)||null;
  const l=rend&&rend.currentLocation(); if(!l||!l.start) return null;
  const inPage=c=>c&&cfiCmp(c,l.start.cfi)>=0&&cfiCmp(c,l.end.cfi)<=0;
  return bms.find(h=>tmode? inPage(h.bcfi) : inPage(h.mark))||null;
}
function setBmIcon(){ const b=$('b-mark'); const on=!!curBookmark(); b.classList.toggle('on',on); b.setAttribute('aria-label',on?'Quitar marcapáginas':'Poner marcapáginas'); }
$('b-mark').onclick=()=>{
  if(!cur) return;
  const ex=curBookmark();
  if(ex){ cur.hls=cur.hls.filter(h=>h!==ex); saveMeta(cur); setBmIcon(); toast('Marcapáginas quitado'); return; }
  const l=rend&&rend.currentLocation();
  const label=(($('bb-loc').textContent||$('rd-loc').textContent||'').split(' · ').slice(-1)[0]||'Página')+(pdf&&!rend?'':` · ${$('rd-pct').textContent}`);
  const h={id:uid8(), bm:true, color:'#e8730c', note:'', at:Date.now()};
  if(pdf&&!rend){ h.mark=pdfPage; const c=chList[pdfChapter(pdfPage)]; h.text=`Pág. ${pdfPage}`+(c?` · ${c.title}`:''); }
  else if(tmode){ h.bcfi=l&&l.start.cfi; h.mark=cur.tpage||Math.max(1,Math.round((cur.pct||0)*((cur.pages||1)-1))+1); h.text=`Pág. ${h.mark} · ${label}`; }
  else { h.mark=l&&l.start.cfi; h.text=label; }
  if(!h.mark&&!h.bcfi) return;
  cur.hls=[...(cur.hls||[]),h]; saveMeta(cur); setBmIcon(); toast('Marcapáginas puesto');
};

/* volver a donde ibas tras saltar a otra parte */
let browse=null;
function startBrowse(){
  if(browse||!cur) return;
  if(pdf&&!rend) browse={page:pdfPage,label:`pág. ${pdfPage}`};
  else { const l=rend&&rend.currentLocation(); if(!l||!l.start) return; browse={cfi:l.start.cfi,label:$('rd-pct').textContent||''}; }
  $('bp-back').textContent=`↩ Volver a donde ibas${browse.label?' ('+browse.label+')':''}`;
  $('back-pill').classList.remove('hide');
}
function endBrowse(goBack){
  const b=browse; browse=null; $('back-pill').classList.add('hide');
  if(!b) return;
  if(goBack){ if(b.page){ pdfPage=b.page; renderPdf(); } else if(rend) rend.display(b.cfi); }
  else { if(pdf&&!rend) renderPdf(); else if(rend){ const l=rend.currentLocation(); if(l) onRelocated(l); } }
}
$('bp-back').onclick=()=>endBrowse(true);
$('bp-stay').onclick=()=>{ endBrowse(false); toast('Seguirás leyendo desde aquí'); };

/* paneles */
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('.sheet').classList.add('hide'));
let navTab='toc';
$('b-nav').onclick=()=>{ $('sheet-set').classList.add('hide'); $('sheet-nav').classList.remove('hide'); navTab='toc'; renderNav(); };
$('tab-toc').onclick=()=>{ navTab='toc'; renderNav(); }; $('tab-hl').onclick=()=>{ navTab='hl'; renderNav(); };
function renderNav(){
  $('tab-toc').setAttribute('aria-selected',navTab==='toc'); $('tab-hl').setAttribute('aria-selected',navTab==='hl');
  const B=$('nav-body');
  if(navTab==='toc'){
    if(!rend){
      B.innerHTML= chList.length? `<div class="toc">${chList.map((c,i)=>`<a data-page="${c.page}" class="${i===curCh?'cur':''} ${c.num?'':'mat'}"><span>${esc(niceTitle(c.title))}</span><small>${c.num?c.num+' · ':''}pág. ${c.page}</small></a>`).join('')}</div>` : '<p class="muted">Este PDF no trae índice. Pulsa «Texto» arriba y la app creará uno con los títulos que encuentre.</p>';
    } else {
      const curHref=chList[curCh]&&chList[curCh].href;
      const rows=[]; const walk=(items,d)=>items.forEach(it=>{ const ch=chList.find(c=>c.href===it.href); rows.push(`<a class="${d?'sub':''} ${it.href===curHref?'cur':''} ${ch&&!ch.num?'mat':''}" data-href="${esc(it.href)}">${esc(niceTitle(it.label))}${ch&&ch.num?`<small style="float:right;color:var(--pm)">${ch.num}</small>`:''}</a>`); if(it.subitems&&d<2) walk(it.subitems,d+1); });
      walk(book.navigation?book.navigation.toc:[],0);
      B.innerHTML=`<div class="toc">${rows.join('')||'<p class="muted">Este libro no trae índice.</p>'}</div>`;
    }
    const cc=B.querySelector('.cur'); if(cc) setTimeout(()=>cc.scrollIntoView({block:'center'}),30);
  } else {
    const hl=[...(cur.hls||[])].sort((a,b)=>(b.bm?1:0)-(a.bm?1:0)||b.at-a.at);
    B.innerHTML= '<div class="hl-tools"><button id="kin-btn">⬇ Importar notas de Kindle</button></div>' + (hl.length? hl.map(h=>`<div class="hl" data-go="${esc(h.id)}" style="--c:${esc(h.color)}">${h.bm?'<small class="kind">🔖 Marcapáginas</small>':''}${h.kindle?`<small class="kind">Kindle${h.loose?' · sin ubicar en este libro'+(h.kpage?` (pág. ${esc(h.kpage)} en Kindle)`:''):''}</small>`:''}<q>${esc(h.text)}</q>${h.note?`<div class="nt">${esc(h.note)}</div>`:''}<div class="act"><button data-edit="${esc(h.id)}">${h.bm?'Añadir nota':'Editar nota'}</button><button data-del="${esc(h.id)}">Borrar</button></div></div>`).join('')
      : '<p class="muted">Aún no hay nada. Toca 🔖 arriba para poner un marcapáginas, o mantén pulsado un texto para subrayarlo.</p>');
  }
}
$('nav-body').addEventListener('click',async e=>{
  if(e.target.closest('#kin-btn')){ $('kin-file').value=''; $('kin-file').click(); return; }
  const a=e.target.closest('[data-href]'); if(a){ startBrowse(); rend.display(a.dataset.href); $('sheet-nav').classList.add('hide'); hideChrome(); return; }
  const ap=e.target.closest('[data-page]'); if(ap&&pdf){ startBrowse(); pdfPage=Number(ap.dataset.page); renderPdf(); $('sheet-nav').classList.add('hide'); hideChrome(); return; }
  const ed=e.target.closest('[data-edit]'); if(ed){ e.stopPropagation(); await editHl(ed.dataset.edit); return renderNav(); }
  const de=e.target.closest('[data-del]'); if(de){ e.stopPropagation(); const h=cur.hls.find(x=>x.id===de.dataset.del); const ok=await dialog({title:'¿Borrar esta nota?',buttons:[{label:'Cancelar',value:false},{label:'Borrar',value:true,cls:'dang'}]}); if(!ok) return; cur.hls=cur.hls.filter(x=>x.id!==h.id); if(h.cfi&&rend){ try{ rend.annotations.remove(h.cfi,'highlight'); }catch{} } saveMeta(cur); return renderNav(); }
  const g=e.target.closest('[data-go]'); if(g){ const h=cur.hls.find(x=>x.id===g.dataset.go); if(!h) return;
    if(h.loose){ if(pdf&&h.kpage&&/^\d+$/.test(h.kpage)){ startBrowse(); pdfPage=Math.min(pdf.numPages,Number(h.kpage)); renderPdf(); $('sheet-nav').classList.add('hide'); hideChrome(); } else toast('Esta nota de Kindle no se encontró en el texto de este libro'); return; }
    startBrowse();
    if(rend&&tmode&&h.bcfi) rend.display(h.bcfi); else if(rend&&(h.cfi||!tmode)) rend.display(h.cfi||h.mark); else if(rend&&tmode&&h.mark&&cur.tmap){ const ci=cur.tmap[h.mark-1]; rend.display(`c${ci}.xhtml#p${h.mark}`); } else if(pdf&&h.cfi){ $('sheet-nav').classList.add('hide'); return switchView('text',h.cfi); } else if(pdf&&h.mark){ pdfPage=h.mark; renderPdf(); }
    $('sheet-nav').classList.add('hide'); hideChrome(); }
});
async function colorDialog(start){
  const v=await dialog({title:'Otro color',html:`<div class="cpick"><input type="color" id="cp-in" value="${esc(normColor(start)||'#ff9800')}" aria-label="Selector de color"><input id="cp-hex" value="${esc(normColor(start)||'#ff9800')}" placeholder="#ff9800 o un nombre, p. ej. coral" aria-label="Código de color HTML" autocomplete="off" spellcheck="false"></div><div id="cp-prev" class="cprev">Así se verá el subrayado</div><p class="muted" style="font-size:13px">Usa el selector o escribe un código HTML (#ff9800, rgb(255,152,0), coral…).</p>`,
    buttons:[{label:'Cancelar',value:null},{label:'Usar color',value:'ok',cls:'pri'}],
    onOpen:()=>{ const pv=()=>{ const c=normColor($('cp-hex').value); $('cp-prev').style.background=c?c+'66':'transparent'; $('cp-hex').style.borderColor=c?'':'#c62828'; if(c&&/^#[0-9a-f]{6}$/i.test(c)) $('cp-in').value=c; };
      $('cp-in').oninput=()=>{ $('cp-hex').value=$('cp-in').value; pv(); }; $('cp-hex').oninput=pv; pv(); }});
  if(v!=='ok') return null;
  const c=normColor($('cp-hex').value); if(!c){ toast('Ese color no es válido'); return null; }
  return c;
}
async function editHl(id){
  const h=(cur.hls||[]).find(x=>x.id===id); if(!h) return;
  let color=h.color;
  const palette=[...Object.values(COLORS),...recentColors()]; if(h.cfi&&!palette.includes(h.color)) palette.push(h.color);
  const dots= h.cfi? `<div class="hl-cols">${palette.map(c=>`<button class="hdot" data-c="${esc(c)}" aria-label="Color ${esc(c)}" aria-pressed="${c===h.color}" style="background:${esc(c)}"></button>`).join('')}<button class="hdot pick" data-pick aria-label="Elegir otro color">${PICK_ICON}</button></div>` : '';
  const v=await dialog({title:h.cfi?'Subrayado':'Marcapáginas',html:`<p class="muted" style="font-family:Literata,serif">«${esc(h.text.slice(0,180))}${h.text.length>180?'…':''}»</p>${dots}<textarea placeholder="Nota (opcional)">${esc(h.note||'')}</textarea>`,
    buttons:[{label:'Borrar',value:'del',cls:'dang'},{label:'Cancelar',value:null},{label:'Guardar',value:'save',cls:'pri'}],
    onOpen:()=>{ $('dlg-b').querySelectorAll('.hdot').forEach(b=>b.onclick=()=>{
      if(b.dataset.pick!==undefined){ const note=$('dlg-b').querySelector('textarea').value; $('dlg').classList.add('hide'); colorDialog(color).then(c=>{ if(c){ useColor(c); h.color=c; drawHl(h); saveMeta(cur); } if(note!==(h.note||'')){ h.note=note.trim(); saveMeta(cur); } editHl(h.id); }); return; }
      color=b.dataset.c; $('dlg-b').querySelectorAll('.hdot').forEach(x=>x.setAttribute('aria-pressed',x===b)); }); }});
  if(v===null) return;
  if(color!==h.color) useColor(color);
  if(v==='del'){ cur.hls=cur.hls.filter(x=>x.id!==h.id); if(h.cfi&&rend){ try{ rend.annotations.remove(h.cfi,'highlight'); }catch{} } saveMeta(cur); toast('Borrado'); return; }
  h.note=($('dlg-b').querySelector('textarea')||{value:''}).value.trim();
  if(color!==h.color){ h.color=color; drawHl(h); }
  saveMeta(cur);
}

/* ajustes */
$('b-view').onclick=()=>{ const m=cur; if(!m) return; if(!tmode && m.scanned && m.ocr!=='done') return ocrPrompt(m); hideChrome(); switchView(tmode?'page':'text'); };
$('b-set').onclick=()=>{ $('sheet-nav').classList.add('hide'); $('sheet-set').classList.remove('hide'); renderSet(); };
$('set-body').addEventListener('input',e=>{ if(e.target.id==='warm-r'){ S.warm=Number(e.target.value)/100; saveSet(); applyWarm(); e.target.previousElementSibling.textContent=`Luz cálida · ${Math.round(S.warm*200)}%`; } });
function renderSet(){
  const sw=Object.entries(THEMES).map(([k,[bg,fg]])=>`<button class="sw" style="background:${bg};color:${fg};border:1px solid #8884" data-k="theme" data-v="${k}" aria-pressed="${S.theme===k}">${{white:'Blanco',sepia:'Sepia',night:'Noche',black:'Negro'}[k]}</button>`).join('');
  $('set-body').innerHTML=`
   <h4>Tema</h4><div class="seg">${sw}</div>
   ${pdf?`<h4>Página</h4><div class="seg"><button data-k="crop" data-v="1" aria-pressed="${S.crop}">Recortar márgenes</button><button data-k="crop" data-v="0" aria-pressed="${!S.crop}">Página completa</button></div><p class="muted" style="margin-top:12px">Para elegir tamaño y tipo de letra, pulsa «Texto» arriba: el texto se recoloca a tu pantalla.</p>`:`
   <h4>Tamaño de letra · ${S.size}%</h4><div class="seg"><button data-k="size" data-v="-10" style="font-size:14px">A−</button><button data-k="size" data-v="10" style="font-size:22px">A+</button></div>
   <h4>Tipo de letra</h4><div class="seg">${Object.keys(FONTS).map(f=>`<button data-k="font" data-v="${f}" aria-pressed="${S.font===f}" style="font-family:${FONTS[f]||'inherit'}">${f==='Original'?'Del libro':f}</button>`).join('')}</div>
   <h4>Interlineado</h4><div class="seg">${[[1.35,'Compacto'],[1.6,'Normal'],[1.9,'Amplio']].map(([v,l])=>`<button data-k="lh" data-v="${v}" aria-pressed="${S.lh==v}">${l}</button>`).join('')}</div>`}
   <h4>Márgenes</h4><div class="seg">${[[10,'Estrechos'],[24,'Normales'],[44,'Anchos']].map(([v,l])=>`<button data-k="mx" data-v="${v}" aria-pressed="${S.mx==v}">${l}</button>`).join('')}</div>
   ${pdf?'':`<h4>Pantalla ancha u horizontal</h4><div class="seg"><button data-k="spread" data-v="1" aria-pressed="${S.spread}">Dos páginas</button><button data-k="spread" data-v="0" aria-pressed="${!S.spread}">Una página</button></div>`}
   ${pdf?'':`<h4>Pasar de página</h4><div class="seg"><button data-k="flow" data-v="paged" aria-pressed="${S.flow!=='scroll'}">Páginas</button><button data-k="flow" data-v="scroll" aria-pressed="${S.flow==='scroll'}">Scroll continuo</button></div>`}
   <h4>Luz cálida · ${Math.round((S.warm||0)*200)}%</h4><input type="range" id="warm-r" min="0" max="50" value="${Math.round((S.warm||0)*100)}" style="width:100%;accent-color:#e8730c" aria-label="Luz cálida">`;
}
$('set-body').addEventListener('click',e=>{
  const b=e.target.closest('[data-k]'); if(!b) return; const k=b.dataset.k, v=b.dataset.v;
  if(k==='size') S.size=Math.max(70,Math.min(220,S.size+Number(v)));
  else if(k==='lh'||k==='mx') S[k]=Number(v); else if(k==='crop') S.crop=v==='1';
  else if(k==='spread'){ S.spread=v==='1'; try{ if(rend&&S.flow!=='scroll') rend.spread(S.spread?'auto':'none',900); }catch{} }
  else if(k==='flow'){ if(S.flow===v||(v==='paged'&&S.flow!=='scroll')) return; S.flow=v; saveSet(); renderSet(); const l=rend&&rend.currentLocation(); const at=l&&l.start&&l.start.cfi; teardown(); $('loading').classList.remove('hide'); $('loading').textContent='Cambiando modo…'; renderCurrent(at); return; }
  else S[k]=v;
  saveSet(); applyReaderLook(); renderSet();
});


/* =================== DICCIONARIO Y TRADUCCIÓN =================== */
function bookLang(){ let l=''; try{ l=(book&&book.packaging&&book.packaging.metadata&&book.packaging.metadata.language)||''; }catch{} if(!l&&cur&&cur.lang) l=cur.lang; return String(l||'es').slice(0,2).toLowerCase(); }
async function lookup(raw){
  const text=String(raw||'').trim().replace(/\s+/g,' ').slice(0,300); if(!text) return;
  const word=text.split(' ').length<=3? text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'') : '';
  const lang=bookLang(), other= lang==='es'?'en':'es';
  const v=dialog({title:word||'Traducción',html:`<div id="lk-body"><p class="muted">Buscando…</p></div><p class="muted" style="font-size:12px;margin-top:12px" id="lk-links"></p>`,buttons:[{label:'Cerrar',value:null,cls:'pri'}]});
  const enc=encodeURIComponent;
  $('lk-links').innerHTML=`Más: <a href="https://www.google.com/search?q=${enc((lang==='es'?'significado ':'define ')+(word||text))}" target="_blank" rel="noopener">Google</a> · <a href="https://translate.google.com/?sl=${lang}&tl=${other}&text=${enc(text)}" target="_blank" rel="noopener">Traductor de Google</a>${lang==='es'&&word?` · <a href="https://dle.rae.es/${enc(word.toLowerCase())}" target="_blank" rel="noopener">RAE</a>`:''}`;
  const parts=[];
  const tr=fetch(`https://api.mymemory.translated.net/get?q=${enc(text)}&langpair=${lang}|${other}`).then(r=>r.json()).then(j=>{ const t=j&&j.responseData&&j.responseData.translatedText; if(t&&!/MYMEMORY WARNING|QUERY LENGTH/i.test(t)) return `<h4 style="margin:4px 0">Traducción (${other==='es'?'español':'inglés'})</h4><p style="font-family:Literata,serif;font-size:18px;margin:4px 0 12px">${esc(t)}</p>`; return ''; }).catch(()=>'');
  let def=Promise.resolve('');
  if(word){
    if(lang==='en') def=fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${enc(word.toLowerCase())}`).then(r=>r.ok?r.json():[]).then(j=>{ const e=j&&j[0]; if(!e) return ''; const ms=(e.meanings||[]).slice(0,3).map(m=>`<p style="margin:6px 0"><i>${esc(m.partOfSpeech||'')}</i> ${esc(((m.definitions||[])[0]||{}).definition||'')}</p>`).join(''); return ms?`<h4 style="margin:4px 0">Definición (inglés)${e.phonetic?` · ${esc(e.phonetic)}`:''}</h4>${ms}`:''; }).catch(()=>'');
    else if(lang==='es') def=fetch(`https://es.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=${enc(word.toLowerCase())}`).then(r=>r.json()).then(j=>{ const pg=Object.values((j.query||{}).pages||{})[0]; const tx=pg&&pg.extract; if(!tx) return ''; const sec=tx.split(/\n== (?!Español)/)[0]; const L=sec.split('\n').map(x=>x.trim()); const lines=[]; for(let i=0;i<L.length&&lines.length<4;i++){ if(/^\d+$/.test(L[i])){ let j=i+1; while(j<L.length&&!L[j]) j++; if(L[j]&&!/^=/.test(L[j])) lines.push(L[i]+' '+L[j]); } else if(/^\d+\s+\S/.test(L[i])) lines.push(L[i]); } if(!lines.length){ const alt=sec.split('\n').filter(x=>x.length>25&&!/^=/.test(x)).slice(0,2); if(!alt.length) return ''; return `<h4 style="margin:4px 0">Definición</h4>${alt.map(x=>`<p style="margin:6px 0">${esc(x)}</p>`).join('')}`; } return `<h4 style="margin:4px 0">Definición (Wikcionario)</h4>${lines.map(x=>`<p style="margin:6px 0">${esc(x.replace(/^(\d+)\s*/,'$1. '))}</p>`).join('')}`; }).catch(()=>'');
  }
  const [d,t]=await Promise.all([def,tr]);
  const body=$('lk-body'); if(!body) return;
  body.innerHTML=(d+t)||`<p class="muted">${navigator.onLine?'No he encontrado nada. Prueba con los enlaces de abajo.':'Sin conexión: el diccionario y la traducción necesitan internet.'}</p>`;
  return v;
}

/* =================== TIEMPO DE LECTURA, RITMO Y ESTADÍSTICAS =================== */
const DEV=ls.get('lector-dev',null)||(()=>{ const d='d'+uid8(); ls.set('lector-dev',d); return d; })();
let stats=ls.get('lector-stats',{dev:{},goal:12,goalAt:0});
stats.dev=stats.dev||{}; stats.dev[DEV]=stats.dev[DEV]||{days:{}};
const dayKey=(t=new Date())=>`${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
let lastAct=0, prevScreen=null, statsDirty=false;
function saveStats(){ ls.set('lector-stats',stats); statsDirty=true; }
function readTick(){
  const now=Date.now(), dt=now-lastAct; lastAct=now;
  if(!cur||document.visibilityState!=='visible'||browse) return;
  if(dt>1000&&dt<180000){ const k=dayKey(), d=stats.dev[DEV].days; d[k]=Math.round((d[k]||0)+dt/1000); cur.readSecs=Math.round((cur.readSecs||0)+dt/1000); saveStats(); }
}
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') lastAct=Date.now(); else { if(cur) readTick(); } });
/* ritmo: caracteres por minuto (EPUB y modo Texto) y páginas por minuto (PDF página) */
let turnAt=0;
function noteTurn(dir){
  const now=Date.now(), dt=(now-turnAt)/60000; turnAt=now;
  if(dir<=0||browse||dt<0.03||dt>4) { prevScreen=null; return; }
  if(rend&&prevScreen&&prevScreen.chars>80){ const cpm=prevScreen.chars/dt; if(cpm>80&&cpm<4000){ S.cpm=Math.round(S.cpm? S.cpm*0.85+cpm*0.15 : cpm); saveSet(); } }
  else if(pdf&&!rend){ const ppm=1/dt; if(ppm>0.05&&ppm<6){ S.ppm=S.ppm? S.ppm*0.85+ppm*0.15 : ppm; saveSet(); } }
}
function measureScreen(loc){
  try{ if(!loc.end||S.flow==='scroll'){ prevScreen=null; return; } Promise.all([book.getRange(loc.start.cfi),book.getRange(loc.end.cfi)]).then(([a,b])=>{ if(!a||!b) return; const r=a.cloneRange(); r.setEnd(b.endContainer,b.endOffset); prevScreen={chars:r.toString().length}; }).catch(()=>{}); }catch{}
}
const fmtDur=min=>{ if(min==null||!isFinite(min)) return ''; if(min<1) return 'menos de 1 min'; if(min<60) return `${Math.round(min)} min`; const h=Math.floor(min/60), m=Math.round(min%60); return m? `${h} h ${m} min` : `${h} h`; };
let locSpine=null, locSpineBook=null;
function timeLeftEpub(loc){
  try{
    const L=book.locations&&book.locations._locations; if(!L||!L.length) return '';
    if(locSpineBook!==book){ locSpine=L.map(c=>{ const m=String(c).match(/epubcfi\(\/6\/(\d+)/); return m?Number(m[1])/2-1:0; }); locSpineBook=book; }
    const cpm=S.cpm||1000, li=Math.max(0,book.locations.locationFromCfi(loc.start.cfi));
    const ci=epubChapter(loc.start.index), nx=chList.slice(ci+1).find(c=>c.idx>loc.start.index);
    let end=L.length; if(nx){ const k=locSpine.findIndex(s=>s>=nx.idx); if(k>=0) end=k; }
    const ch=Math.max(0,(end-li))*1600/cpm, bk=Math.max(0,(L.length-li))*1600/cpm;
    return [ci>=0&&nx?`${fmtDur(ch)} de capítulo`:'', `${fmtDur(bk)} de libro`].filter(Boolean).join(' · ');
  }catch{ return ''; }
}
function timeLeftPdf(ci){
  if(!pdf) return ''; const ppm=S.ppm||0.7, nx=chList[ci+1];
  const ch= ci>=0&&nx? (nx.page-pdfPage)/ppm : null, bk=(pdf.numPages-pdfPage+1)/ppm;
  return [ch!=null?`${fmtDur(ch)} de capítulo`:'', `${fmtDur(bk)} de libro`].filter(Boolean).join(' · ');
}
function mergeStats(rs){
  let changed=false;
  if(rs&&rs.dev){ for(const [d,v] of Object.entries(rs.dev)){ if(d!==DEV) stats.dev[d]=v; } if(JSON.stringify(rs.dev[DEV]||{})!==JSON.stringify(stats.dev[DEV])) changed=true; if((rs.goalAt||0)>(stats.goalAt||0)){ stats.goal=rs.goal; stats.goalAt=rs.goalAt; } else if((stats.goalAt||0)>(rs.goalAt||0)) changed=true; ls.set('lector-stats',stats); }
  else changed=true;
  statsDirty=false; return changed;
}
const statsForSync=()=>stats;
setInterval(()=>{ if(statsDirty&&mode==='google'&&token) scheduleSync(); },60000);
function daySecs(k){ let s=0; for(const v of Object.values(stats.dev)) s+=(v.days&&v.days[k])||0; return s; }
function renderStats(){
  const now=new Date(), today=dayKey(now);
  const days=[]; for(let i=6;i>=0;i--){ const t=new Date(now); t.setDate(now.getDate()-i); days.push({k:dayKey(t),d:t,s:daySecs(dayKey(t))}); }
  let streak=0; for(let i=0;i<3650;i++){ const t=new Date(now); t.setDate(now.getDate()-i); const s=daySecs(dayKey(t)); if(s>=60) streak++; else if(i>0) break; }
  let total=0; const allDays={}; for(const v of Object.values(stats.dev)) for(const [k,s] of Object.entries(v.days||{})){ allDays[k]=(allDays[k]||0)+s; total+=s; }
  const yr=now.getFullYear(); let yearSecs=0; for(const [k,s] of Object.entries(allDays)) if(k.startsWith(yr+'-')) yearSecs+=s;
  const fin=Object.values(metas).filter(m=>!m.deleted&&m.finishedAt&&new Date(m.finishedAt).getFullYear()===yr).sort((a,b)=>b.finishedAt-a.finishedAt);
  const goal=stats.goal||12, max=Math.max(60,...days.map(d=>d.s));
  const wd=['dom','lun','mar','mié','jue','vie','sáb'];
  const top=Object.values(metas).filter(m=>!m.deleted&&m.readSecs).sort((a,b)=>b.readSecs-a.readSecs).slice(0,5);
  $('st-body').innerHTML=`
   <div class="st-grid">
     <div class="st-card"><b>${fmtDur(daySecs(today)/60)||'0 min'}</b><span>hoy</span></div>
     <div class="st-card"><b>${streak} ${streak===1?'día':'días'}</b><span>racha seguida</span></div>
     <div class="st-card"><b>${fmtDur(yearSecs/60)||'0 min'}</b><span>leído en ${yr}</span></div>
     <div class="st-card"><b>${S.cpm?Math.round(S.cpm/5.5*60).toLocaleString('es-ES'):'—'}</b><span>palabras por hora</span></div>
   </div>
   <h3 class="st-h">Últimos 7 días</h3>
   <div class="st-bars">${days.map(d=>`<div class="st-bar"><i style="height:${Math.round(100*d.s/max)}%"></i><small>${Math.round(d.s/60)}′</small><span>${d.k===today?'hoy':wd[d.d.getDay()]}</span></div>`).join('')}</div>
   <h3 class="st-h">Objetivo ${yr}</h3>
   <div class="st-goal"><div class="bar" style="height:10px;border-radius:5px"><i style="width:${Math.min(100,100*fin.length/goal)}%;background:var(--acc)"></i></div><p><b>${fin.length} de ${goal}</b> libros terminados <button id="st-goal" class="lnk" style="margin:0 0 0 8px">Cambiar objetivo</button></p></div>
   ${fin.length?`<div class="st-list">${fin.map(m=>`<div>${coverHTML(m)}<span>${esc(m.title)}<small>${new Date(m.finishedAt).toLocaleDateString('es-ES',{day:'numeric',month:'short'})}</small></span></div>`).join('')}</div>`:'<p class="muted">Cuando termines un libro aparecerá aquí.</p>'}
   ${top.length?`<h3 class="st-h">Más tiempo leyendo</h3>${top.map(m=>`<div class="st-row"><span>${esc(m.title)}</span><b>${fmtDur(m.readSecs/60)}</b></div>`).join('')}`:''}
   <p class="muted" style="font-size:12px;margin-top:22px">Tiempo total: ${fmtDur(total/60)||'0 min'}. Solo cuenta el tiempo con un libro abierto y la pantalla activa.</p>`;
  $('st-goal').onclick=async()=>{ const n=await dialog({title:'Objetivo anual',html:`<p class="muted">¿Cuántos libros quieres terminar en ${yr}?</p><textarea style="min-height:50px" inputmode="numeric">${goal}</textarea>`,buttons:[{label:'Cancelar',value:null},{label:'Guardar',value:'__ta',cls:'pri'}]}); const v=parseInt(n,10); if(v>0&&v<1000){ stats.goal=v; stats.goalAt=Date.now(); saveStats(); scheduleSync(); renderStats(); } };
}

/* =================== BUSCAR EN EL LIBRO =================== */
let searchHit=null, searchRun=0;
function openSearch(){ $('sheet-nav').classList.add('hide'); $('sheet-set').classList.add('hide'); $('sheet-search').classList.remove('hide'); setTimeout(()=>$('sq').focus(),50); }
$('sq-form').addEventListener('submit',e=>{ e.preventDefault(); runSearch($('sq').value); });
async function runSearch(q){
  const run=++searchRun, qn=normStr(q||''); const out=$('sq-res');
  if(qn.length<2){ out.innerHTML='<p class="muted">Escribe al menos 2 letras.</p>'; return; }
  out.innerHTML='<p class="muted" id="sq-st">Buscando…</p>'; const res=[]; const me=cur;
  const show=()=>{ out.innerHTML=(res.length?`<p class="muted">${res.length>=300?'Más de 300':res.length} resultado${res.length===1?'':'s'}</p>`:'<p class="muted">Sin resultados.</p>')+res.slice(0,300).map((r,i)=>`<a class="sr" data-i="${i}"><small>${esc(r.where)}</small><span>${r.html}</span></a>`).join(''); out.querySelectorAll('.sr').forEach(a=>a.onclick=()=>goHit(res[a.dataset.i])); };
  const exc=(s0,at,len,s=s0)=>{ const a=Math.max(0,at-50), b=Math.min(s.length,at+len+60); return (a>0?'…':'')+esc(s.slice(a,at))+'<mark>'+esc(s.slice(at,at+len))+'</mark>'+esc(s.slice(at+len,b))+(b<s.length?'…':''); };
  if(rend&&book){
    const secs=[]; book.spine.each(x=>secs.push(x));
    for(const sec of secs){
      if(run!==searchRun||cur!==me) return; const st=$('sq-st'); if(st) st.textContent=`Buscando… ${res.length} encontrados`;
      try{ await sec.load(book.load.bind(book)); const doc=sec.document; const ix=indexDoc(doc); let at=ix.s.indexOf(qn);
        const ci=epubChapter(sec.index), where=chList[ci]?niceTitle(chList[ci].title):'';
        while(at>=0&&res.length<300){ const a=ix.map[at], b=ix.map[at+qn.length-1]; const r=doc.createRange(); r.setStart(a[0],a[1]); r.setEnd(b[0],b[1]+1); res.push({cfi:sec.cfiFromRange(r),where,html:exc(ix.o,at,qn.length)}); at=ix.s.indexOf(qn,at+qn.length); }
      }catch{}
      try{ sec.unload(); }catch{}
      if(res.length>=300) break;
    }
  } else if(pdf){
    for(let i=1;i<=pdf.numPages&&res.length<300;i++){
      if(run!==searchRun||cur!==me) return; if(i%10===0){ const st=$('sq-st'); if(st) st.textContent=`Buscando… página ${i} de ${pdf.numPages}`; }
      try{ const tc=await (await pdf.getPage(i)).getTextContent(); const raw=tc.items.map(x=>x.str+(x.hasEOL?' ':'')).join(''); let s='',o='',sp=true; for(const ch of raw){ const c=kNorm(ch); if(!c) continue; if(c===' '){ if(sp) continue; sp=true; } else sp=false; s+=c; o+=c===' '?' ':ch; } let at=s.indexOf(qn); while(at>=0&&res.length<300){ res.push({page:i,where:`Pág. ${i}`,html:exc(o,at,qn.length)}); at=s.indexOf(qn,at+qn.length); } }catch{}
    }
  }
  if(run===searchRun) show();
}
function goHit(r){
  startBrowse(); $('sheet-search').classList.add('hide'); hideChrome();
  if(r.page){ pdfPage=r.page; renderPdf(); return; }
  if(searchHit){ try{ rend.annotations.remove(searchHit,'highlight'); }catch{} }
  searchHit=r.cfi; rend.display(r.cfi).then(()=>{ try{ rend.annotations.highlight(r.cfi,{},()=>{},'srch',{fill:'#ffeb3b','fill-opacity':'0.6'}); }catch{} });
}

/* =================== EXPORTAR NOTAS =================== */
function spineOfCfi(c){ const m=String(c||'').match(/epubcfi\(\/6\/(\d+)/); return m?Number(m[1])/2-1:null; }
function chapterOfCfi(c){ const i=spineOfCfi(c); if(i==null||!chList.length) return ''; const ci=epubChapter(i); return chList[ci]?niceTitle(chList[ci].title):''; }
function sortedNotes(m){
  const isOpen=cur===m;
  return (m.hls||[]).filter(h=>!h.bm||h.note).map(h=>({...h, ch:h.ch||(isOpen&&h.cfi?chapterOfCfi(h.cfi):'')}))
    .sort((a,b)=>{ const sa=spineOfCfi(a.cfi), sb=spineOfCfi(b.cfi); if(sa!=null&&sb!=null&&sa!==sb) return sa-sb; if(a.cfi&&b.cfi) return cfiCmp(a.cfi,b.cfi); return (Number(a.mark)||0)-(Number(b.mark)||0)||a.at-b.at; });
}
function notesHtml(books, forDoc){
  const date=new Date().toLocaleDateString('es-ES',{day:'numeric',month:'long',year:'numeric'});
  let h=`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Notas</title><style>body{font-family:Georgia,serif;max-width:720px;margin:2em auto;padding:0 1em;line-height:1.5;color:#222}h1{font-size:1.8em;margin-bottom:.1em}h2{margin-top:2em;border-bottom:1px solid #ddd}h3{color:#666;font-size:1em;margin:1.4em 0 .4em}blockquote{margin:.6em 0;padding:.2em .8em;border-left:4px solid #ffd54a;background:#fafafa}.n{margin:.2em 0 1em .8em;font-family:Arial,sans-serif;font-size:.95em}.meta{color:#888;font-size:.8em;font-family:Arial,sans-serif}</style></head><body>`;
  if(books.length>1) h+=`<h1>Mis notas y subrayados</h1><p class="meta">${books.length} libros · exportado el ${date} desde Atril</p>`;
  for(const m of books){
    const ns=sortedNotes(m); if(!ns.length) continue;
    h+= books.length>1? `<h2>${esc(m.title)}</h2>` : `<h1>${esc(m.title)}</h1>`;
    h+=`<p class="meta">${esc(m.author||'')}${m.author?' · ':''}${ns.filter(x=>!x.bm&&x.text).length} subrayados · ${ns.filter(x=>x.note).length} notas${books.length>1?'':` · exportado el ${date} desde Atril`}</p>`;
    let lastCh=null;
    for(const n of ns){
      if(n.ch&&n.ch!==lastCh){ h+=`<h3>${esc(n.ch)}</h3>`; lastCh=n.ch; }
      if(n.bm){ h+=`<p class="n">🔖 ${esc(n.text||'')} — ${esc(n.note)}</p>`; continue; }
      h+=`<blockquote style="border-left-color:${esc(n.color||'#ffd54a')}">${esc(n.text||'')}</blockquote>`;
      if(n.note) h+=`<p class="n"><b>Nota:</b> ${esc(n.note)}</p>`;
    }
  }
  return h+'</body></html>';
}
function notesMd(books){
  let t= books.length>1? `# Mis notas y subrayados\n\n`:'';
  for(const m of books){ const ns=sortedNotes(m); if(!ns.length) continue; t+=`${books.length>1?'##':'#'} ${m.title}\n${m.author?`*${m.author}*\n`:''}\n`; let lastCh=null;
    for(const n of ns){ if(n.ch&&n.ch!==lastCh){ t+=`${books.length>1?'###':'##'} ${n.ch}\n\n`; lastCh=n.ch; } if(n.bm){ t+=`- 🔖 ${n.text||''} — ${n.note}\n\n`; continue; } t+=`> ${(n.text||'').replace(/\n/g,'\n> ')}\n\n`; if(n.note) t+=`**Nota:** ${n.note}\n\n`; } }
  return t;
}
async function exportNotes(books){
  books=books.filter(m=>sortedNotes(m).length);
  if(!books.length) return toast('No hay notas ni subrayados que exportar');
  const name=(books.length>1?'Mis notas':'Notas - '+books[0].title).replace(/[\\/:*?"<>|]+/g,'_').slice(0,90);
  const canShare=!!(navigator.canShare&&navigator.canShare({files:[new File(['x'],'a.html',{type:'text/html'})]}));
  const v=await dialog({title:'Exportar notas',html:`<p class="muted">${books.length>1?`${books.length} libros`:`«${esc(books[0].title)}»`}. Elige cómo:</p>`,
    buttons:[...(mode==='google'?[{label:'Guardar en Google Docs',value:'gdoc',cls:'pri'}]:[]),...(canShare?[{label:'Compartir…',value:'share'}]:[]),{label:'Descargar HTML',value:'html'},{label:'Descargar Markdown',value:'md'},{label:'Cancelar',value:null}]});
  if(!v) return;
  const html=notesHtml(books), md=notesMd(books);
  const dl=(data,type,ext)=>{ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([data],{type})); a.download=name+ext; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },2000); };
  if(v==='html') return dl(html,'text/html','.html');
  if(v==='md') return dl(md,'text/markdown','.md');
  if(v==='share'){ try{ await navigator.share({title:name,files:[new File([html],name+'.html',{type:'text/html'})]}); }catch{} return; }
  if(v==='gdoc'){
    if(!token&&!(await signIn(false))) return;
    try{ toast('Creando el documento en tu Drive…');
      const parent=await folderId(), bnd='lector'+Date.now(), meta=JSON.stringify({name,parents:[parent],mimeType:'application/vnd.google-apps.document'});
      const body=`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--${bnd}--`;
      const j=await (await api('/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+bnd},body})).json();
      const link=j.webViewLink||`https://docs.google.com/document/d/${j.id}/edit`;
      dialog({title:'Documento creado',html:`<p class="muted">Está en tu Drive, en la carpeta «${FOLDER}».</p><p><a href="${esc(link)}" target="_blank" rel="noopener">Abrir en Google Docs</a></p>`,buttons:[{label:'Vale',value:null,cls:'pri'}]});
    }catch(e){ toast(e&&e.needsLogin?'Conecta con Google e inténtalo otra vez.':'No se pudo crear el documento en Drive.'); }
  }
}

/* =================== REPASO DE SUBRAYADOS =================== */
let rvColor='all';
function showScreen(id){ ['lib','review','stats'].forEach(x=>$(x).classList.toggle('hide',x!==id)); $('fab').classList.toggle('hide',id!=='lib'); scrollTo(0,0); if(id==='lib') renderLib(); }
function renderReview(){
  const q=normStr($('rv-q').value||'');
  const all=[]; for(const m of Object.values(metas)){ if(m.deleted) continue; for(const h of sortedNotes(m)){ if(h.bm) continue; all.push({m,h}); } }
  const colors=[...new Set(all.map(x=>x.h.color).filter(Boolean))];
  $('rv-cols').innerHTML=`<button class="chip" data-c="all" aria-pressed="${rvColor==='all'}">Todos<span>${all.length}</span></button>`+colors.map(c=>`<button class="chip" data-c="${esc(c)}" aria-pressed="${rvColor===c}"><i style="width:14px;height:14px;border-radius:50%;background:${esc(c)};display:inline-block"></i><span>${all.filter(x=>x.h.color===c).length}</span></button>`).join('');
  let list=all.filter(x=>(rvColor==='all'||x.h.color===rvColor)&&(!q||normStr((x.h.text||'')+' '+(x.h.note||'')+' '+x.m.title).includes(q)));
  list.sort((a,b)=>(b.m.opened||0)-(a.m.opened||0)||0);
  let lastBook=null, html='';
  for(const {m,h} of list){
    if(m!==lastBook){ html+=`<h3 class="rv-book">${esc(m.title)}<small>${esc(m.author||'')}</small></h3>`; lastBook=m; }
    html+=`<div class="hl rv" data-b="${esc(m.id)}" data-h="${esc(h.id)}" style="--c:${esc(h.color||'#ffd54a')}">${h.ch?`<small class="kind">${esc(h.ch)}</small>`:''}<q>${esc(h.text||'')}</q>${h.note?`<div class="nt">${esc(h.note)}</div>`:''}</div>`;
  }
  $('rv-list').innerHTML= html || `<p class="muted" style="text-align:center;padding:30px 0">${all.length?'Nada coincide con la búsqueda.':'Aún no tienes subrayados. Mantén pulsado un texto mientras lees para subrayarlo.'}</p>`;
}
$('rv-q').addEventListener('input',renderReview);
$('rv-cols').addEventListener('click',e=>{ const b=e.target.closest('[data-c]'); if(!b) return; rvColor=b.dataset.c; renderReview(); });
$('rv-list').addEventListener('click',e=>{ const d=e.target.closest('.rv'); if(!d) return; const m=metas[d.dataset.b], h=m&&(m.hls||[]).find(x=>x.id===d.dataset.h); if(!m||!h) return;
  if(h.loose) return toast('Esta nota de Kindle no está ubicada en el libro');
  showScreen('lib'); if(m.type==='pdf'&&h.cfi&&m.view!=='text'){ m.view='text'; saveMeta(m); } openBook(m.id, h.cfi||undefined); });
$('btn-review').onclick=()=>{ showScreen('review'); renderReview(); };
$('rv-back').onclick=()=>showScreen('lib');
$('rv-exp').onclick=()=>exportNotes(Object.values(metas).filter(m=>!m.deleted));
$('btn-stats').onclick=()=>{ showScreen('stats'); renderStats(); };
$('st-back').onclick=()=>showScreen('lib');
$('b-search').onclick=openSearch;

/* arranque */
(async()=>{
  try{ pdfjsLib.GlobalWorkerOptions.workerSrc='pdf.worker.min.js'; }catch{}
  idb=await openIDB();
  ((await idbAllMeta())||[]).forEach(m=>metas[m.id]=m);
  renderAcct(); renderLib();
  if(!mode) showWelcome();
  else if(mode==='google') setSync('Toca para conectar con tu Google Drive','Conectar con Google');
  if('serviceWorker' in navigator){ try{ navigator.serviceWorker.register('sw.js'); }catch{} }
  initAuth();
  const pend=Object.values(metas).find(m=>m.ocr==='running'&&!m.deleted);
  if(pend) setTimeout(async()=>{ if(await idbGetFile(pend.id)){ toast(`Continuando el reconocimiento de texto de «${pend.title}»`); startOcr(pend); } else { pend.ocr='paused'; saveMeta(pend); } },1500);
})();
}
