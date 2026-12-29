/* 鹿鹿上學區：private household sync candidate. No legacy anonymous RPC. */
(function(root, factory) {
  const exported = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined') {
    const cfg = window.__XIAOXIANG_CONFIG__;
    if (cfg && window.supabase) {
      const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true,
          flowType: 'pkce', storageKey: 'xiao-xiang-school-google-v2' }
      });
      window.__xxSecure = exported.create({client, storage: window.localStorage,
        reload: () => window.location.reload(),
        redirectTo: () => window.location.origin + window.location.pathname});
      document.addEventListener('visibilitychange', () => { if (document.hidden) window.__xxSecure.lock(); });
    }
  }
})(globalThis, function() {
  "use strict";
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const validDoc = v => object(v) && v.version === 1 && object(v.progress) &&
    Array.isArray(v.attempts) && Array.isArray(v.wrongQuestions) && Array.isArray(v.seenTeach);
  const clone = v => JSON.parse(JSON.stringify(v));
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function create({client, storage, reload=()=>{}, redirectTo=()=>'', now=Date.now}) {
    let session = null, uid = null, initialized = false, start = null, pin = null, pinUntil = 0, archiveSequence=0,
      active = null, pending = null, conflict = null, listeners = new Set(), status = 'loading',
      message = '確認家長登入狀態中…', member = false, storageError = false;
    const keyFor = id => 'xiao-xiang-school-v2:' + id;
    const read = (key) => { try { const a=storage.getItem(key); return a ? JSON.parse(a) : null; } catch (_) {return null;} };
    const write = (key, value) => { try {storage.setItem(key,JSON.stringify(value));return true;} catch(_){storageError=true;return false;} };
    const emit = () => listeners.forEach(fn=>{try{fn(info())}catch(_){}});
    const set = (s,m) => {status=s; message=m;emit();};
    const info = () => ({status,message, configured:true, authenticated:!!uid,
      member, bound: !!active, conflict: !!conflict, storageError,
      parentUnlocked: !!pin && now()<pinUntil});
    const scope = () => active && uid ? keyFor(uid)+':' : '';
    const scopeKey = name => scope()+name;
    function lock(){const previous=pin;pin=null;pinUntil=0;if(previous&&uid)rpc('school_v2_lock',{p_parent_token:previous}).catch(()=>{});emit();}
    function token(){if(!pin||now()>=pinUntil){lock();return null;}return pin;}
    const alive = id => uid===id;
    const saveLocal = () => {if(active&&uid&&!write(keyFor(uid),active))set('error','本機儲存空間不足，請先下載進度備份。')}
    async function rpc(name,args={}) {
      if(!uid) throw Error('請先使用家長 Google 帳號登入');
      const r=await client.rpc(name,args);if(r.error)throw Error('雲端連線或權限驗證失敗');
      return Array.isArray(r.data) ? r.data[0] : r.data;
    }
    function checkRemote(r){
      if(!r || r.authorized!==true || typeof r.household_id!=='string' || !Number.isSafeInteger(Number(r.revision)) ||
          Number(r.revision)<0 || (r.progress!==null&&!validDoc(r.progress)))throw Error('這個帳號尚未獲授權同步鹿鹿上學區');
      return {...r,revision:Number(r.revision)};
    }
    async function remote(){const r=checkRemote(await rpc('school_v2_get'));member=true;return r;}
    async function init(){
      if(start)return start;
      start=(async()=>{
        try {
          const r=await client.auth.getSession();
          if(r.error)throw r.error;
          session=r.data.session;uid=session?.user?.id??null;
          if(uid){const cached=read(keyFor(uid));if(cached?.bound===true&&validDoc(cached.doc)&&Number.isSafeInteger(cached.revision))active=cached;}
          set(uid?(active?'ready':'unbound'):'local-only',uid?(active?'已登入，確認同步':'已登入，需家長確認連結此裝置'):'這台裝置可離線遊玩；家長可登入同步');
          client.auth.onAuthStateChange((event,s)=>{
            const id=s?.user?.id??null;
            if(!initialized)return;
            if(id!==uid){lock();session=null;uid=null;active=null;conflict=null;reload();return;}
            session=s;
          });
        }catch(_){set('local-only','登入狀態暫時無法確認；原進度保留在本機。');}
        finally{initialized=true;emit();}
        return info();
      })(); return start;
    }
    async function signIn(){
      const r=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:redirectTo(),queryParams:{prompt:'select_account'}}});
      if(r.error)throw Error('Google 登入失敗，原本進度仍保留');
    }
    async function signOut(){
      lock();const r=await client.auth.signOut({scope:'local'});
      if(r.error)throw Error('登出未完成，請重試');reload();
    }
    async function unlock(ask=(question)=>globalThis.prompt(question),confirmFn=(question)=>globalThis.confirm(question)){
      await init();if(!uid)throw Error('請先登入家長帳號，無法使用算術題略過');
      const owner=uid;
      const current=await remote();
      if(!alive(owner))throw Error('登入狀態已變更');
      const already=token();if(already)return true;
      if(!current.pin_set){
        if(!confirmFn('首次家長設定：請家長設定專用 6–12 位數 PIN；請勿告訴小朋友。不能用生日等易猜數字。'))return false;
        const a=await ask('設定家長 PIN（6–12 位數）');if(a===null)return false;
        const b=await ask('請再輸入一次同一個 PIN');if(a!==b||!/^\d{6,12}$/.test(a))throw Error('PIN 格式錯誤或不一致');
        const result=await rpc('school_v2_set_pin',{p_pin:a});
        if(result?.ok!==true)throw Error('PIN 設定未成功，請稍後重試');
      }
      const p=await ask('家長區：輸入已設定的家長 PIN');if(p===null)return false;
      if(!/^\d{6,12}$/.test(p))throw Error('PIN 格式錯誤');
      const result=await rpc('school_v2_unlock',{p_pin:p});
      if(!alive(owner))throw Error('登入狀態已變更');
      if(result?.ok!==true||typeof result.token!=='string')throw Error('PIN 驗證失敗或暫時鎖定，請稍後再試');
      pin=result.token;pinUntil=Math.min(now()+5*60*1000,Date.parse(result.expires_at)||0);emit();return !!token();
    }
    function activeDoc(){return active? clone(active.doc):null;}
    function updateDoc(doc){
      if(!active||!uid)return false;
      if(!validDoc(doc))throw Error('Invalid progress document');
      if(!equal(active.doc,doc)){active.doc=clone(doc);active.dirty=true;saveLocal();}
      return true;
    }
    function archive(doc,why){if(!uid||!validDoc(doc))return false;return write(keyFor(uid)+':backup:'+String(now())+':'+(++archiveSequence)+':'+why,clone(doc));}
    async function bind(mode,legacy,opts={}){
      await init();if(!token())throw Error('需先驗證家長 PIN');
      if(!uid)throw Error('需登入');
      const owner=uid, current=await remote();
      if(!alive(owner))throw Error('登入狀態已變更');
      if(mode==='remote'){
        if(!current.progress)throw Error('雲端尚無進度；請選擇匯入這台裝置');
        if(active?.doc&&!archive(active.doc,'before-remote'))throw Error('無法先備份本機進度，已停止');
        active={bound:true,doc:clone(current.progress),revision:current.revision,dirty:false,household:current.household_id};
      }else if(mode==='local'){
        if(!validDoc(legacy))throw Error('本機進度格式無效');
        if(!opts.confirmed)throw Error('必須由家長明確確認匯入');
        if(!archive(legacy,'before-local-import'))throw Error('無法先備份本機進度，已停止');
        const res=await rpc('school_v2_save',{p_household_id:current.household_id,p_expected_revision:current.revision,p_progress:legacy,p_parent_token:token(),p_import:true});
        if(!alive(owner))throw Error('登入狀態已變更');
        if(res?.ok!==true)throw Error('遠端進度已更新，未覆蓋任何資料，請重新確認');
        active={bound:true,doc:clone(legacy),revision:Number(res.revision),dirty:false,household:current.household_id};
      }else throw Error('Invalid binding mode');
      conflict=null;saveLocal();set('synced','已連結家長帳號並同步；原本裝置資料仍保留');return activeDoc();
    }
    async function sync(){
      await init();
      if(!uid||!active)return null;
      if(pending)return pending;
      const owner=uid;
      pending=(async()=>{
        try{
          set('syncing','同步中…');
          const r=await remote();
          if(!alive(owner)||!active)return null;
          if(active.household!==r.household_id){set('error','家庭授權已變更；本機備份未上傳');return null;}
          if(active.revision!==r.revision){
            if(active.dirty){conflict={revision:r.revision};set('conflict','另一台裝置已更新；兩份進度保留，請由家長選擇。');return null;}
            if(!r.progress)throw Error('雲端資料尚未建立');
            // A clean revision already exists remotely; no redundant large local archive.
            active={...active,doc:clone(r.progress),revision:r.revision,dirty:false};saveLocal();
            set('synced','已同步另一台裝置的進度');return activeDoc();
          }
          if(active.dirty){
            const payload=clone(active.doc), expected=active.revision;
            const res=await rpc('school_v2_save',{p_household_id:r.household_id,p_expected_revision:expected,p_progress:payload,p_parent_token:token(),p_import:false});
            if(!alive(owner)||!active)return null;
            if(res?.ok!==true){conflict={revision:res?.revision};set('conflict',res?.error==='parent_required'?'更新需要家長驗證；本機進度未刪除。':'同步未覆蓋；請家長確認兩份進度');return null;}
            active.revision=Number(res.revision);
            active.dirty=!equal(active.doc,payload);saveLocal();
          }
          conflict=null;set('synced','進度已同步');return null;
        }catch(_){set('offline','雲端同步暫時不可用，進度先保留在本機');return null;}
        finally{pending=null;}
      })();
      return pending;
    }
    async function resolve(choice){
      if(!conflict||!active)throw Error('目前沒有待確認的衝突');
      const doc=clone(active.doc); if(choice==='remote')return bind('remote',doc);
      if(choice==='local')return bind('local',doc,{confirmed:true});
      throw Error('Invalid conflict choice');
    }
    function subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);}
    return {init,info,scope,scopeKey,activeDoc,updateDoc,sync,bind,resolve,unlock,lock,token,signIn,signOut,subscribe,archive,remote};
  }
  return {create,validDoc};
});

