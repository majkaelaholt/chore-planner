(() => {
  const STORAGE_KEY = 'householdChorePlanner.v1';
  const SYNC_META_KEY = 'householdChorePlanner.syncMeta.v1';
  const DEVICE_META_KEY = 'householdChorePlanner.device.v1';
  const CATEGORIES = ['Cleaning','Laundry','Pets','Maintenance / Routine','Deep Clean'];
  const CATEGORY_EMOJI = {
    'Cleaning':'🧽','Laundry':'🧺','Pets':'🐾','Maintenance / Routine':'🔧','Deep Clean':'✨'
  };
  const importanceLabel = {essential:'Essential', regular:'Regular', low:'Low stakes'};
  const dayMs = 86400000;
  let plannerWeekStart = startOfWeek(new Date());
  let plannerViewMode = 'week';
  const expandedLaundryDates = new Set();
  const expandedDailyDates = new Set();
  const todayCollapsedGroups = new Set();
  let activeCategory = 'All';
  let choreFilters = { importance:'all', effort:'all', tag:'all', status:'all' };
  let choreSort = { key:'name', dir:'asc' };
  let selectedChoreIds = new Set();
  let energyMode = 'soon';
  let capacityMode = 'bare';
  let capacityDraft = [];
  let overviewShowAll = false;
  let toastTimer;
  let autoCloudTimer = null;
  let cloudRetryTimer = null;
  let cloudPollTimer = null;
  let cloudSyncReady = false;
  let cloudSyncBusy = false;
  let cloudSyncInitDone = false;
  let cloudRetryCount = 0;
  let cloudStatusText = 'Cloud sync not checked yet';
  let cloudStatusKind = 'idle';

  const starter = () => ({
    version: 2.6,
    settings: {
      grace: { essential: 1, regular: 2, low: 4 },
      supabaseUrl: '', supabaseKey: '', syncId: 'mak-household', autoSync: true
    },
    chores: [
      // Everyday / frequent cleaning
      makeChore('Clean the Kitchen','Cleaning',2,'days','essential','either','completion',0,'Kitchen'),
      makeChore('Vacuum','Cleaning',4,'days','regular','either','completion',1,'Bedroom + office / wherever needed'),
      makeChore('Dust','Cleaning',7,'days','regular','either','completion',2,'Often paired with Wipe Surfaces'),
      makeChore('Wipe Surfaces','Cleaning',7,'days','regular','either','completion',2,'Non-kitchen • bedroom + office • often paired with Dust'),
      makeChore('Clean Under the Bed','Cleaning',2,'weeks','regular','either','completion',8,'Trash, toys, hair + dust bunnies'),

      // Household organization / routine
      makeChore('Organize Junk Drawer','Maintenance / Routine',2,'weeks','low','either','completion',10,'Bedroom TV catch-all drawer'),
      makeChore('Organize Products','Maintenance / Routine',1,'months','low','either','completion',21,'Product storage areas'),
      makeChore('Organize Office Closet','Maintenance / Routine',2,'months','low','either','completion',45,'Go through + move things to storage if needed'),
      makeChore('Empty Trashes','Maintenance / Routine',7,'days','regular','either','completion',3,'Consolidate household trash cans'),

      // Pets
      makeChore('Kitty Litter','Pets',2,'days','essential','either','completion',0,'Two litter boxes • 3 cats'),
      makeChore('Wash & Fill Water Bowls','Pets',7,'days','essential','either','completion',5,'Two large gravity water bowls'),
      makeChore('Clean Oakley Kennel','Pets',2,'weeks','regular','either','completion',12,'Wash blankets, wipe down + go through toys'),

      // Laundry
      makeChore('Wash Bedding','Laundry',7,'days','regular','either','completion',4,''),
      makeChore('Wash Office Bedding','Laundry',1,'months','regular','either','completion',18,'Office throw blankets'),
      makeChore('Laundry','Laundry',4,'days','regular','either','completion',1,'Clothes • roughly twice a week'),

      // Deep-clean / occasional chores
      makeChore('Clean Mini Fridge','Deep Clean',1,'months','low','either','completion',20,'Office mini fridge • toss old items + wipe down'),
      makeChore('Wash Curtains','Deep Clean',3,'months','low','either','completion',60,''),
      makeChore('Clean Windows','Deep Clean',2,'months','low','either','completion',35,'Windex inside of windows'),

      // Maintenance / personal routine items
      makeChore('Clean PC','Maintenance / Routine',2,'months','low','either','completion',45,'Take apart, dust + wipe down'),
      makeChore('Go Through Closet','Maintenance / Routine',1,'months','low','either','completion',25,'Clothes • sell/donate what is not being worn'),
      makeChore('Wash Water Bottle','Maintenance / Routine',3,'days','regular','either','completion',0,'Daily Owala bottle'),
      makeChore('Change Filters','Maintenance / Routine',2,'months','regular','either','fixed',55,'Air purifier + A/C unit filter when in use'),
      makeChore('Organize Office Entertainment Stand','Maintenance / Routine',1,'months','low','either','completion',16,'Office TV shelves • knickknacks + crafting items')
    ],
    instances: [],
    history: [],
    lastAutoPlanAt: null,
    customDefault: null
  });

  // Default chores start with no fabricated completion history. starterDueInDays seeds
  // the first planning cycle so Reset gives a usable week without claiming a chore
  // was completed when it was not.
  function makeChore(name, category, recurrenceValue, recurrenceUnit, importance, assignee, scheduleBehavior, starterDueInDays=0, areas='') {
    const due = addDays(today(), Number(starterDueInDays)||0);
    return {
      id: uid('chore'), name, category, recurrenceType:'interval', recurrenceValue, recurrenceUnit, importance, assignee,
      scheduleBehavior, dateMeaning:scheduleBehavior==='fixed'?'fixed':'target', effort:'auto', areas, tags: [], graceOverride: null,
      lastCompleted: null, lastDueSatisfied: null,
      startDate: toISO(due), nextDueOverride: null,
      // anchorDate is kept for backward-compatible imports, but startDate is the v1.4 schedule anchor.
      anchorDate: toISO(due),
      active: true, createdAt: new Date().toISOString()
    };
  }

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return starter();
      const parsed = JSON.parse(raw);
      const normalized=normalizeState(parsed);
      // Persist safe normalization repairs (for example an impossible stale
      // Next-due override or open occurrence before a newly-later Start date)
      // so the repaired state can also be picked up by normal cloud auto-sync.
      if(stableStringify(parsed)!==stableStringify(normalized))localStorage.setItem(STORAGE_KEY,JSON.stringify(normalized));
      return normalized;
    } catch (e) { console.warn(e); return starter(); }
  }

  function normalizeState(s) {
    const source={...(s||{})};
    delete source.__sync;
    const base = starter();
    const chores = Array.isArray(source.chores) ? source.chores.map(normalizeChore) : base.chores;
    const instances = pruneInvalidOpenInstances(normalizeInstancesForVersion(source.instances,source.version,chores),chores);
    const history = normalizeHistoryRows(source.history,instances);
    const settings={...base.settings, ...(source.settings||{}), grace:{...base.settings.grace, ...((source.settings||{}).grace||{})}};
    // v2.4 retired person/ownership settings. Drop legacy names when old backups
    // are normalized so future exports stay household-focused too.
    delete settings.people;
    return {
      ...base,
      ...source,
      settings,
      version: 2.6,
      chores,
      instances,
      history,
      customDefault: normalizeDefaultSnapshot(source.customDefault,source.version)
    };
  }

  function normalizeInstancesForVersion(instances,sourceVersion=0,chores=[]){
    let list=Array.isArray(instances)?instances.map(i=>({
      ...i,
      pinned: Boolean(i.pinned),
      skipped: Boolean(i.skipped),
      skippedAt: i.skippedAt||null,
      skipSource: i.skipSource||null,
      // v2.3: older completions sometimes had only a UTC timestamp. Preserve
      // the explicit local day when present; otherwise recover the calendar day
      // in the device's local timezone instead of slicing the UTC date.
      completedDate: i.completedDate||(i.completedAt?localDateFromTimestamp(i.completedAt):null),
      manualPlan: Boolean(i.manualPlan||i.snoozed||i.plannedFromForecast),
      // v2 keeps the intended plan date intact when a chore becomes late.
      // Older versions sometimes carried a missed chore forward by overwriting
      // scheduledDate. We cannot always reconstruct that older plan, so preserve
      // the best date available and stop mutating it going forward.
      plannedDate: i.plannedDate||i.scheduledDate||i.originalDue||null
    })):[];
    if(Number(sourceVersion)<1.8){
      const currentWeekEnd=toISO(endOfWeek(today()));
      // Before v1.8, pressing Auto-plan created future-week instances that were
      // indistinguishable from the forecast. Keep completed, one-off and manually
      // moved/planned items, but let untouched future auto-plan rows fall back to
      // the new continuous forecast model.
      list=list.filter(i=>{
        if(i.completed||i.cancelled||i.oneOff||i.snoozed||i.plannedFromForecast||!i.choreId)return true;
        return !i.scheduledDate||i.scheduledDate<=currentWeekEnd;
      });
    }
    if(Number(sourceVersion)<1.9) list=repairSkippedFirstCalendarOccurrences(list,chores);
    if(Number(sourceVersion)<2){
      list=list.map(i=>({
        ...i,
        // scheduledDate remains the canonical plan date for compatibility;
        // plannedDate is an explicit alias used by the v2 scheduling model.
        plannedDate:i.scheduledDate||i.plannedDate||i.originalDue||null,
        pinned:Boolean(i.pinned),
        skipped:Boolean(i.skipped),
        skippedAt:i.skippedAt||null,
        skipSource:i.skipSource||null,
        manualPlan:Boolean(i.manualPlan||i.snoozed||i.plannedFromForecast)
      }));
    }
    return list;
  }

  function pruneInvalidOpenInstances(instances,chores=[]){
    const byId=new Map((chores||[]).map(c=>[c.id,c]));
    return (instances||[]).filter(i=>{
      if(i.completed||i.skipped||i.cancelled||i.oneOff||!i.choreId)return true;
      const chore=byId.get(i.choreId);
      if(!chore?.startDate)return true;
      const occurrence=i.originalDue||i.plannedDate||i.scheduledDate;
      // A routine cannot have an active occurrence before its current Start date.
      // This can happen after moving the schedule forward while an old planned
      // instance is still stored locally/cloud-side. Drop only the open stale row;
      // completed/skipped history is deliberately preserved above.
      return !occurrence||occurrence>=chore.startDate;
    });
  }

  function normalizeHistoryRows(history,instances=[]){
    if(!Array.isArray(history))return [];
    const instanceByHistoryId=new Map(instances.map(i=>[i.id,i]));
    return history.map(h=>{
      if(h.action==='skipped'||!h.completedAt)return h;
      const linked=instanceByHistoryId.get(h.instanceId);
      return {
        ...h,
        completedDate:h.completedDate||linked?.completedDate||localDateFromTimestamp(h.completedAt)
      };
    });
  }

  function repairSkippedFirstCalendarOccurrences(instances,chores){
    const byId=new Map((chores||[]).map(c=>[c.id,c]));
    return instances.map(i=>{
      if(i.completed||i.cancelled||!i.plannedFromForecast||!i.snoozed||!i.choreId||!i.originalDue||!i.scheduledDate)return i;
      const chore=byId.get(i.choreId);
      if(!chore||(chore.recurrenceType||'interval')==='interval')return i;
      const start=chore.startDate||chore.anchorDate;
      if(!start)return i;
      const first=toISO(firstCalendarOccurrenceOnOrAfter(chore,parseISO(start)));
      const second=toISO(firstCalendarOccurrenceOnOrAfter(chore,addDays(parseISO(first),1)));
      // v1.10 could skip the first calendar occurrence when a chore had older
      // completion history. If the user then moved the immediately-following
      // forecast back onto that missing first date, restore it as that first
      // occurrence so the following date remains in the forecast.
      if(i.scheduledDate===first&&i.originalDue===second){
        return {...i,originalDue:first,snoozed:false,repairedFirstOccurrence:true};
      }
      return i;
    });
  }

  function normalizeChore(c) {
    const out={...c,tags:normalizeTags(c.tags)};
    out.recurrenceType=out.recurrenceType||'interval';
    out.recurrenceValue=Math.max(1,Number(out.recurrenceValue)||1);
    out.recurrenceUnit=out.recurrenceUnit||'days';
    out.weekday=Number.isInteger(Number(out.weekday))?Number(out.weekday):0;
    out.monthDay=Math.min(31,Math.max(1,Number(out.monthDay)||1));
    out.monthOrdinal=String(out.monthOrdinal??'1');
    out.monthWeekday=Number.isInteger(Number(out.monthWeekday))?Number(out.monthWeekday):0;
    out.nextDueOverride=out.nextDueOverride||null;
    out.lastDueSatisfied=out.lastDueSatisfied||null;
    out.lastSkippedDue=out.lastSkippedDue||null;
    out.lastRolledDue=out.lastRolledDue||null;
    out.dateMeaning=out.dateMeaning||(((out.recurrenceType||'interval')==='interval'&&out.scheduleBehavior==='fixed')?'fixed':'target');
    out.effort=['auto','quick','medium','bigger'].includes(out.effort)?out.effort:'auto';
    if(!out.startDate){
      // v1.3 stored an anchor one interval before the first due date. Migrate that into a real first-due/start date.
      const legacyBase=out.anchorDate||out.lastCompleted||(out.createdAt?out.createdAt.slice(0,10):toISO(today()));
      if(out.lastCompleted && out.scheduleBehavior!=='fixed') out.startDate=out.anchorDate||out.lastCompleted;
      else out.startDate=toISO(addInterval(parseISO(legacyBase),out.recurrenceValue,out.recurrenceUnit));
    }
    out.anchorDate=out.startDate;
    // A one-cycle override from before the routine's current Start date is stale
    // by definition. Clearing it prevents an old target from resurrecting after
    // the schedule has intentionally been moved forward.
    if(out.nextDueOverride&&out.startDate&&out.nextDueOverride<out.startDate)out.nextDueOverride=null;
    return out;
  }

  function normalizeDefaultSnapshot(snapshot,sourceVersion=0){
    if(!snapshot||!Array.isArray(snapshot.chores)) return null;
    let chores=snapshot.chores.map(normalizeChore);
    if(Number(sourceVersion)<1.9&&snapshot.savedAt){
      const savedDate=String(snapshot.savedAt).slice(0,10);
      chores=chores.map(c=>{
        if((c.recurrenceType||'interval')==='interval'||!c.nextDueOverride||!c.startDate||savedDate>=c.startDate)return c;
        const first=toISO(firstCalendarOccurrenceOnOrAfter(c,parseISO(c.startDate)));
        const second=toISO(firstCalendarOccurrenceOnOrAfter(c,addDays(parseISO(first),1)));
        // Old custom-default snapshots could capture the skipped second
        // calendar occurrence as Next due even when the default was saved
        // before the first Start-date occurrence happened. Restore the first
        // occurrence as the natural next due in that narrow case.
        if(first===c.startDate&&c.nextDueOverride===second)return {...c,nextDueOverride:null};
        return c;
      });
    }
    return {...snapshot,chores};
  }

  function loadSyncMeta(){
    try{return JSON.parse(localStorage.getItem(SYNC_META_KEY)||'{}')||{};}catch{return {};}
  }
  function writeSyncMeta(patch={}){
    const next={...loadSyncMeta(),...patch};
    localStorage.setItem(SYNC_META_KEY,JSON.stringify(next));
    refreshSyncIndicators();
    return next;
  }
  function defaultDeviceName(){
    const ua=navigator.userAgent||'';
    if(/iPhone/i.test(ua))return 'iPhone';
    if(/iPad/i.test(ua))return 'iPad';
    if(/Android/i.test(ua))return 'Android';
    if(/Macintosh|Mac OS X/i.test(ua))return 'Mac';
    if(/Windows/i.test(ua))return 'Windows PC';
    return 'This device';
  }
  function loadDeviceMeta(){
    try{
      const existing=JSON.parse(localStorage.getItem(DEVICE_META_KEY)||'{}')||{};
      if(existing.id){
        const fixed={...existing,name:(existing.name||defaultDeviceName()).trim()||defaultDeviceName()};
        if(fixed.name!==existing.name)localStorage.setItem(DEVICE_META_KEY,JSON.stringify(fixed));
        return fixed;
      }
    }catch{}
    const created={id:uid('device'),name:defaultDeviceName(),createdAt:new Date().toISOString()};
    localStorage.setItem(DEVICE_META_KEY,JSON.stringify(created));
    return created;
  }
  function saveDeviceName(name){
    const current=loadDeviceMeta();
    const next={...current,name:(name||'').trim()||defaultDeviceName()};
    localStorage.setItem(DEVICE_META_KEY,JSON.stringify(next));
    return next;
  }
  function stableStringify(value){
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return `[${value.map(stableStringify).join(',')}]`;
    return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  function simpleHash(text){
    let h=2166136261;
    for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}
    return (h>>>0).toString(16).padStart(8,'0');
  }
  function cloudPayloadFor(inputState=state){
    const payload=JSON.parse(JSON.stringify(inputState));
    delete payload.__sync;
    payload.settings=payload.settings||{};
    payload.settings.supabaseKey='';
    return payload;
  }
  function cloudUserState(rawState){
    const copy=JSON.parse(JSON.stringify(rawState||{}));
    delete copy.__sync;
    return copy;
  }
  function cloudRevisionInfo(rawState){
    const info=rawState?.__sync||{};
    return {
      revision:Math.max(0,Number(info.revision)||0),
      writerId:String(info.writerId||''),
      writerName:String(info.writerName||''),
      writtenAt:String(info.writtenAt||'')
    };
  }
  function stateFingerprint(inputState=state){return simpleHash(stableStringify(cloudPayloadFor(inputState)));}
  function hasCloudConfig(){return Boolean((state.settings.supabaseUrl||'').trim()&&(state.settings.supabaseKey||'').trim());}
  function formatSyncClock(value){
    if(!value)return '';
    const d=new Date(value);if(Number.isNaN(d.getTime()))return '';
    return d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  }
  function formatSyncAge(value){
    if(!value)return '';
    const d=new Date(value);if(Number.isNaN(d.getTime()))return '';
    const diff=Math.max(0,Date.now()-d.getTime());
    if(diff<45000)return 'just now';
    if(diff<3600000)return `${Math.max(1,Math.round(diff/60000))}m ago`;
    return formatSyncClock(value);
  }
  function refreshSyncIndicators(kind=cloudStatusKind){
    const meta=loadSyncMeta();
    const mobile=document.getElementById('mobileSyncStatus');
    const mobileDot=document.getElementById('mobileSyncDot');
    const detail=document.getElementById('cloudSyncDetails');
    const last=meta.lastSyncedAt||meta.lastCloudUpdatedAt||'';
    const pending=hasCloudConfig()&&hasPendingLocalChanges();
    let mobileText='Saved locally';
    if(!hasCloudConfig())mobileText='Cloud sync not set up';
    else if(state.settings.autoSync===false)mobileText=last?'Manual sync · '+formatSyncClock(last):'Automatic sync off';
    else if(kind==='conflict'||kind==='error')mobileText='Sync needs attention';
    else if(kind==='syncing'||pending)mobileText='Saving…';
    else if(last)mobileText=`Synced • ${formatSyncClock(last)}`;
    else mobileText='Cloud sync ready';
    if(mobile)mobile.textContent=mobileText;
    if(mobileDot){
      mobileDot.classList.toggle('connected',hasCloudConfig()&&!pending&&kind!=='error'&&kind!=='conflict');
      mobileDot.classList.toggle('syncing',kind==='syncing'||pending);
      mobileDot.classList.toggle('error',kind==='error'||kind==='conflict');
    }
    if(detail){
      const bits=[];
      if(last)bits.push(`Last synced ${formatSyncAge(last)}`);
      if(Number.isFinite(Number(meta.lastSeenRevision)))bits.push(`cloud revision ${Number(meta.lastSeenRevision)||0}`);
      if(meta.lastWriterName)bits.push(`last changed by ${meta.lastWriterName}`);
      detail.textContent=bits.join(' • ')||'No successful cloud sync recorded on this device yet.';
    }
  }
  function setCloudStatus(text,kind='idle'){
    cloudStatusText=text;
    cloudStatusKind=kind;
    const el=document.getElementById('cloudSyncStatus');if(el)el.textContent=text;
    const dot=document.getElementById('syncDot');
    if(dot){dot.classList.toggle('connected',hasCloudConfig());dot.classList.toggle('syncing',kind==='syncing');dot.classList.toggle('error',kind==='error'||kind==='conflict');}
    refreshSyncIndicators(kind);
  }
  function updateSidebarSavedStatus(cloud=false){
    const status=document.getElementById('sidebarStatus');if(!status)return;
    const meta=loadSyncMeta();
    const time=cloud?formatSyncClock(meta.lastSyncedAt||meta.lastCloudUpdatedAt):new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    status.textContent=cloud?`Synced to cloud • ${time||'just now'}`:`Saved locally • ${time}`;
    refreshSyncIndicators(cloud?'connected':(cloudStatusKind==='conflict'||cloudStatusKind==='error'?cloudStatusKind:'syncing'));
  }
  function hasPendingLocalChanges(){
    const meta=loadSyncMeta();
    return !meta.lastSyncedHash||stateFingerprint(state)!==meta.lastSyncedHash;
  }
  function clearCloudRetry(){
    clearTimeout(cloudRetryTimer);cloudRetryTimer=null;cloudRetryCount=0;
  }
  function scheduleCloudRetry(){
    if(state.settings.autoSync===false||!hasCloudConfig()||!cloudSyncReady||!hasPendingLocalChanges())return;
    clearTimeout(cloudRetryTimer);
    const delays=[3000,8000,20000,45000,90000];
    const delay=delays[Math.min(cloudRetryCount,delays.length-1)];
    cloudRetryCount=Math.min(cloudRetryCount+1,delays.length-1);
    setCloudStatus(`Cloud save failed — retrying in ${Math.round(delay/1000)}s…`,'error');
    cloudRetryTimer=setTimeout(()=>{cloudRetryTimer=null;scheduleAutoCloudSave(0);},delay);
  }
  function saveState(message='Saved',options={}) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    updateSidebarSavedStatus(false);
    if (message) toast(message);
    if(!options.skipCloud)scheduleAutoCloudSave();
  }
  function scheduleAutoCloudSave(delay=900){
    if(state.settings.autoSync===false||!hasCloudConfig())return;
    clearTimeout(autoCloudTimer);autoCloudTimer=null;
    if(!hasPendingLocalChanges())return;
    if(cloudRetryTimer){setCloudStatus('Changes queued — waiting for automatic retry…','syncing');return;}
    if(!cloudSyncReady){setCloudStatus('Local changes waiting for sync…','syncing');return;}
    if(cloudSyncBusy){setCloudStatus('Changes queued — finishing current sync first…','syncing');return;}
    setCloudStatus('Local change waiting to sync…','syncing');
    autoCloudTimer=setTimeout(()=>{autoCloudTimer=null;autoPushCloud();},Math.max(0,delay));
  }
  function schedulePendingCloudSave(delay=200){
    if(state.settings.autoSync===false||!hasCloudConfig()||!cloudSyncReady||cloudSyncBusy||cloudRetryTimer)return;
    if(hasPendingLocalChanges())scheduleAutoCloudSave(delay);
  }

  function uid(prefix='id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`; }
  function normalizeTags(value) {
    const raw = Array.isArray(value) ? value : (typeof value==='string' ? value.split(',') : []);
    const seen = new Set();
    return raw.map(v=>String(v).trim()).filter(Boolean).filter(v=>{const k=v.toLowerCase();if(seen.has(k))return false;seen.add(k);return true;});
  }
  function tagKey(value='') { return String(value).trim().toLowerCase(); }
  function tagMarkup(tags=[]) { return normalizeTags(tags).map(t=>`<span class="tag-pill">${esc(t)}</span>`).join(''); }
  function today() { const d = new Date(); d.setHours(0,0,0,0); return d; }
  function parseISO(s) { const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d); }
  function toISO(d) { const x = new Date(d); x.setMinutes(x.getMinutes()-x.getTimezoneOffset()); return x.toISOString().slice(0,10); }
  function localDateFromTimestamp(timestamp) {
    if(!timestamp)return null;
    const d=new Date(timestamp);
    return Number.isNaN(d.getTime())?String(timestamp).slice(0,10):toISO(d);
  }
  function addDays(d,n) { const x = new Date(d); x.setDate(x.getDate()+n); return x; }
  function daysBetween(a,b) { return Math.round((parseDateish(b)-parseDateish(a))/dayMs); }
  function parseDateish(x) { if (x instanceof Date) { const d=new Date(x); d.setHours(0,0,0,0); return d; } return parseISO(x); }
  function startOfWeek(d) { const x=new Date(d); x.setHours(0,0,0,0); const mondayOffset=(x.getDay()+6)%7; return addDays(x,-mondayOffset); }
  function endOfWeek(d) { return addDays(startOfWeek(d),6); }
  function sameDate(a,b) { return toISO(parseDateish(a))===toISO(parseDateish(b)); }
  function formatShort(d) { return parseDateish(d).toLocaleDateString(undefined,{month:'short',day:'numeric'}); }
  function formatLong(d) { return parseDateish(d).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'}); }
  function relativeDate(iso) {
    if (!iso) return 'Never';
    const diff = daysBetween(today(), iso);
    if (diff===0) return 'Today';
    if (diff===1) return 'Tomorrow';
    if (diff===-1) return 'Yesterday';
    if (diff>1 && diff<7) return `In ${diff} days`;
    if (diff< -1 && diff>-7) return `${Math.abs(diff)} days ago`;
    return formatShort(iso);
  }
  const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const ORDINAL_LABEL={1:'1st',2:'2nd',3:'3rd',4:'4th',5:'5th','-1':'Last'};
  function recurrenceText(c) {
    const type=c.recurrenceType||'interval';
    const n=Math.max(1,Number(c.recurrenceValue)||1);
    if(type==='weekly') return `${n===1?'Every week':`Every ${n} weeks`} on ${WEEKDAYS[Number(c.weekday)||0]}`;
    if(type==='monthly-day') return `${n===1?'Every month':`Every ${n} months`} on the ${ordinalDay(Number(c.monthDay)||1)}`;
    if(type==='monthly-weekday') return `${n===1?'Every month':`Every ${n} months`} on the ${ORDINAL_LABEL[String(c.monthOrdinal)]||'1st'} ${WEEKDAYS[Number(c.monthWeekday)||0]}`;
    const unit=n===1?(c.recurrenceUnit||'days').replace(/s$/,''):(c.recurrenceUnit||'days');
    return `Every ${n} ${unit}`;
  }
  function ordinalDay(n){
    const mod100=n%100;if(mod100>=11&&mod100<=13)return `${n}th`;
    return `${n}${({1:'st',2:'nd',3:'rd'}[n%10]||'th')}`;
  }
  function addInterval(date,value,unit){
    const x=new Date(date);const n=Math.max(1,Number(value)||1);
    if(unit==='days') x.setDate(x.getDate()+n);
    if(unit==='weeks') x.setDate(x.getDate()+7*n);
    if(unit==='months') x.setMonth(x.getMonth()+n);
    return x;
  }
  function addRecurrence(date,chore){ return addInterval(date,chore.recurrenceValue,chore.recurrenceUnit); }
  function monthsBetweenAnchors(a,b){return (b.getFullYear()-a.getFullYear())*12+(b.getMonth()-a.getMonth());}
  function nthWeekdayOfMonth(year,month,weekday,ordinal){
    const ord=Number(ordinal);
    if(ord===-1){const d=new Date(year,month+1,0);d.setDate(d.getDate()-((d.getDay()-weekday+7)%7));return d;}
    const first=new Date(year,month,1);const offset=(weekday-first.getDay()+7)%7;const d=new Date(year,month,1+offset+7*(Math.max(1,ord)-1));
    return d.getMonth()===month?d:null;
  }
  function monthlyCandidate(chore,year,month){
    if((chore.recurrenceType||'interval')==='monthly-day'){
      const requested=Math.min(31,Math.max(1,Number(chore.monthDay)||1));
      const last=new Date(year,month+1,0).getDate();
      return new Date(year,month,Math.min(requested,last));
    }
    return nthWeekdayOfMonth(year,month,Number(chore.monthWeekday)||0,chore.monthOrdinal||1);
  }
  function calendarAnchorOccurrence(chore){
    const type=chore.recurrenceType||'interval';const start=parseISO(chore.startDate||toISO(today()));
    if(type==='weekly')return addDays(start,((Number(chore.weekday)||0)-start.getDay()+7)%7);
    if(type==='monthly-day'||type==='monthly-weekday'){
      let cursor=new Date(start.getFullYear(),start.getMonth(),1);
      for(let guard=0;guard<36;guard++){
        const candidate=monthlyCandidate(chore,cursor.getFullYear(),cursor.getMonth());
        if(candidate&&candidate>=start)return candidate;
        cursor=new Date(cursor.getFullYear(),cursor.getMonth()+1,1);
      }
    }
    return start;
  }
  function firstCalendarOccurrenceOnOrAfter(chore,fromDate){
    const type=chore.recurrenceType||'interval';
    const anchor=calendarAnchorOccurrence(chore);
    let from=parseDateish(fromDate);if(from<anchor)from=new Date(anchor);
    const interval=Math.max(1,Number(chore.recurrenceValue)||1);
    if(type==='weekly'){
      let d=new Date(from);const target=Number(chore.weekday)||0;d=addDays(d,(target-d.getDay()+7)%7);
      const anchorWeek=startOfWeek(anchor);
      while(Math.max(0,Math.floor(daysBetween(anchorWeek,startOfWeek(d))/7))%interval!==0)d=addDays(d,7);
      return d;
    }
    if(type==='monthly-day'||type==='monthly-weekday'){
      const anchorMonth=new Date(anchor.getFullYear(),anchor.getMonth(),1);
      let cursor=new Date(from.getFullYear(),from.getMonth(),1);
      for(let guard=0;guard<2400;guard++){
        const mdiff=monthsBetweenAnchors(anchorMonth,cursor);
        if(mdiff>=0&&mdiff%interval===0){
          const candidate=monthlyCandidate(chore,cursor.getFullYear(),cursor.getMonth());
          if(candidate&&candidate>=anchor&&candidate>=from)return candidate;
        }
        cursor=new Date(cursor.getFullYear(),cursor.getMonth()+1,1);
      }
    }
    return from;
  }
  function naturalNextDue(chore){
    const type=chore.recurrenceType||'interval';
    const start=chore.startDate||chore.anchorDate||(chore.createdAt?chore.createdAt.slice(0,10):toISO(today()));
    const effectiveBehavior=chore.scheduleBehavior==='ask'?(chore.lastCompletionChoice||'completion'):chore.scheduleBehavior;
    if(type!=='interval'){
      const startDate=parseISO(start);
      if(!chore.lastCompleted&&!chore.lastDueSatisfied)return toISO(firstCalendarOccurrenceOnOrAfter(chore,startDate));
      // Start date is the first eligible occurrence / schedule anchor, not an
      // occurrence that has already been satisfied. Older completion history
      // must not cause the start occurrence itself to be skipped.
      const satisfied=maxISO(chore.lastDueSatisfied,chore.lastCompleted);
      let searchFrom=satisfied?addDays(parseISO(satisfied),1):startDate;
      if(searchFrom<startDate)searchFrom=startDate;
      return toISO(firstCalendarOccurrenceOnOrAfter(chore,searchFrom));
    }
    if(effectiveBehavior!=='fixed'){
      let due=chore.lastCompleted?toISO(addRecurrence(parseISO(chore.lastCompleted),chore)):start;
      // Skipping a completion-based cycle advances the expectation without
      // pretending the chore was actually done. A real completion clears this.
      const advancedThrough=maxISO(chore.lastSkippedDue,chore.lastRolledDue);
      if(advancedThrough && advancedThrough>=due) due=toISO(addRecurrence(parseISO(advancedThrough),chore));
      return due;
    }
    if(!chore.lastCompleted&&!chore.lastDueSatisfied)return start;
    const satisfied=maxISO(chore.lastDueSatisfied,chore.lastCompleted,start);
    let due=parseISO(start);
    while(due<=parseISO(satisfied))due=addRecurrence(due,chore);
    return toISO(due);
  }
  function nextDue(chore,ignoreOverride=false){
    if(!ignoreOverride&&chore.nextDueOverride)return chore.nextDueOverride;
    return naturalNextDue(chore);
  }
  function getGrace(chore) {
    return chore.graceOverride !== null && chore.graceOverride !== '' && chore.graceOverride !== undefined
      ? Number(chore.graceOverride) : Number(state.settings.grace[chore.importance] ?? 2);
  }
  function choreById(id) { return state.chores.find(c=>c.id===id); }
  function instanceById(id) { return state.instances.find(i=>i.id===id); }
  function effectiveEffortKey(choreOrItem){
    const score=effortScoreForChore(choreOrItem);
    return score<=1?'quick':score>=3?'bigger':'medium';
  }
  function effortClass(choreOrItem){ return `effort-${effectiveEffortKey(choreOrItem)}`; }

  function completionHistoryFor(choreId) { return state.history.filter(h=>h.choreId===choreId&&h.completedAt&&h.action!=='skipped').sort((a,b)=>b.completedAt.localeCompare(a.completedAt)); }
  function chooseAssignee() {
    // v2.4: chores belong to the household, not a specific person. Keep a
    // neutral legacy value so older backups/instances remain compatible.
    return 'either';
  }

  function getOpenRecurringInstance(choreId) {
    return state.instances.find(i=>i.choreId===choreId && !i.completed && !i.skipped && !i.cancelled);
  }

  function planDateOf(i){
    return i?.plannedDate||i?.scheduledDate||i?.originalDue||null;
  }

  function setPlanDate(i,date){
    if(!i)return;
    i.scheduledDate=date;
    i.plannedDate=date;
  }

  function calendarDateForInstance(i){
    if(i?.completed && (i.completedDate||i.completedAt)) return completionDateOf(i);
    return planDateOf(i);
  }

  function effectiveScheduleBehavior(chore){
    return chore?.scheduleBehavior==='ask'?(chore.lastCompletionChoice||'completion'):chore?.scheduleBehavior;
  }

  function isTerminalInstance(i){
    return Boolean(i?.completed||i?.skipped||i?.cancelled);
  }

  // Completion-based interval routines are flexible targets. Calendar/fixed
  // routines are true due dates. The distinction keeps structure without making
  // a missed Saturday feel like the whole routine failed.
  function routineDateWord(chore, lower=false){
    const hard=chore && (chore.dateMeaning==='fixed'||(!chore.dateMeaning&&effectiveScheduleBehavior(chore)==='fixed'));
    const word=hard?'Due':'Target';
    return lower?word.toLowerCase():word;
  }

  function instanceRoutineWord(i, lower=false){
    return routineDateWord(choreById(i?.choreId),lower);
  }

  function ensureDueForecastsPlanned() { /* Tracking is log-only. */ }
  function syncPlannerForToday() { /* Retired. */ }

  function statusForInstance(i) {
    const t=toISO(today());
    if(i.completed) return 'done';
    if(i.skipped) return 'skipped';
    if(!i.originalDue) return planDateOf(i)<t?'overdue':'planned';
    const chore=choreById(i.choreId);
    const grace=chore?getGrace(chore):2;
    const graceEnd=toISO(addDays(parseISO(i.originalDue),grace));
    if(t>graceEnd) return 'overdue';
    if(t>i.originalDue) return 'grace';
    return 'due';
  }

  // A completion-based routine treats the current planned date as the best
  // assumption for when the chore will happen. Reflow later plans sequentially
  // so each keeps its relative "do it X days early/late" preference. A pinned
  // occurrence keeps its exact calendar date and then becomes the assumption
  // that anchors the occurrences after it.
  function rebaseFuturePlansAfterAssumptionChange(chore,currentInstance,oldAssumedDate,newAssumedDate,reason='plan'){
    if(!chore||!currentInstance||!oldAssumedDate||!newAssumedDate)return;
    if((chore.recurrenceType||'interval')!=='interval')return;
    if(effectiveScheduleBehavior(chore)==='fixed'||oldAssumedDate===newAssumedDate)return;
    const currentDue=currentInstance.originalDue||oldAssumedDate;
    const future=state.instances
      .filter(i=>i.id!==currentInstance.id&&i.choreId===chore.id&&!i.completed&&!i.skipped&&!i.cancelled&&(i.originalDue||planDateOf(i))>currentDue)
      .sort((a,b)=>(a.originalDue||planDateOf(a)).localeCompare(b.originalDue||planDateOf(b)))
      .map(i=>({
        instance:i,
        oldDue:i.originalDue||planDateOf(i),
        oldPlan:planDateOf(i),
        offset:daysBetween(i.originalDue||planDateOf(i),planDateOf(i))
      }));
    let due=toISO(addRecurrence(parseISO(newAssumedDate),chore));
    future.forEach(({instance:i,oldPlan,offset})=>{
      i.originalDue=due;
      if(!i.pinned)setPlanDate(i,toISO(addDays(parseISO(due),offset)));
      else if(oldPlan)setPlanDate(i,oldPlan);
      i.rebasedFrom=reason;
      due=toISO(addRecurrence(parseISO(planDateOf(i)||due),chore));
    });
  }

  function reflowFuturePlansToFixedRhythm(chore,currentInstance,reason='fixed'){
    if(!chore||!currentInstance||(chore.recurrenceType||'interval')!=='interval')return;
    const currentDue=currentInstance.originalDue||planDateOf(currentInstance);
    if(!currentDue)return;
    const future=state.instances
      .filter(i=>i.id!==currentInstance.id&&i.choreId===chore.id&&!i.completed&&!i.skipped&&!i.cancelled&&(i.originalDue||planDateOf(i))>currentDue)
      .sort((a,b)=>(a.originalDue||planDateOf(a)).localeCompare(b.originalDue||planDateOf(b)))
      .map(i=>({instance:i,offset:daysBetween(i.originalDue||planDateOf(i),planDateOf(i)),oldPlan:planDateOf(i)}));
    let due=nextFixedIntervalAfter(chore,currentDue);
    future.forEach(({instance:i,offset,oldPlan})=>{
      i.originalDue=due;
      if(!i.pinned)setPlanDate(i,toISO(addDays(parseISO(due),offset)));
      else if(oldPlan)setPlanDate(i,oldPlan);
      i.rebasedFrom=reason;
      due=nextFixedIntervalAfter(chore,due);
    });
  }

  function completionTimestampForDate(dateIso){
    const t=toISO(today());
    if(!dateIso||dateIso===t)return new Date().toISOString();
    const d=parseISO(dateIso);d.setHours(12,0,0,0);return d.toISOString();
  }

  function completionDateOf(i){
    return i?.completedDate||(i?.completedAt?localDateFromTimestamp(i.completedAt):null);
  }

  function latestCompletedInstanceDate(choreId){
    const dates=state.instances.filter(i=>i.choreId===choreId&&i.completed&&!i.cancelled).map(completionDateOf).filter(Boolean);
    if(!dates.length)return null;dates.sort();return dates[dates.length-1];
  }

  function editCompletedInstance(id,completedDate){
    const i=instanceById(id);if(!i||!i.completed)return false;
    const actualDate=completedDate||completionDateOf(i)||toISO(today());
    if(actualDate>toISO(today())){toast('A completion date cannot be in the future');return false;}
    const oldDate=completionDateOf(i)||actualDate;
    const chore=choreById(i.choreId);
    const oldLatest=chore?latestCompletedInstanceDate(chore.id):null;
    const historyRow=state.history.find(h=>h.instanceId===i.id&&h.action!=='skipped');

    if(actualDate!==oldDate){
      i.completedDate=actualDate;
      i.completedAt=completionTimestampForDate(actualDate);
      i.completedTimeKnown=actualDate===toISO(today());
    }
    if(historyRow){
      historyRow.completedDate=actualDate;
      if(actualDate!==oldDate){
        historyRow.completedAt=i.completedAt;
        historyRow.completedTimeKnown=i.completedTimeKnown;
      }
    }

    if(chore){
      const newLatest=latestCompletedInstanceDate(chore.id);
      const behavior=effectiveScheduleBehavior(chore);
      if(oldLatest&&newLatest&&oldLatest!==newLatest&&(chore.recurrenceType||'interval')==='interval'&&behavior!=='fixed'){
        const delta=daysBetween(oldLatest,newLatest);
        state.instances.filter(x=>x.choreId===chore.id&&!isTerminalInstance(x)).forEach(x=>{
          if(x.originalDue)x.originalDue=toISO(addDays(parseISO(x.originalDue),delta));
          if(!x.pinned&&planDateOf(x))setPlanDate(x,toISO(addDays(parseISO(planDateOf(x)),delta)));
        });
        chore.anchorDate=newLatest;
        chore.nextDueOverride=null;
      }
      if(newLatest)chore.lastCompleted=newLatest;
    }
    saveState('Completion corrected');renderAll();return true;
  }

  function completeInstance(id, scheduleChoice=null, completedDate=null) {
    const i=instanceById(id); if(!i) return false;
    const actualDate=completedDate||toISO(today());
    if(actualDate>toISO(today())){toast('A completion date cannot be in the future');return false;}
    const completedAt=completionTimestampForDate(actualDate);
    const now=new Date();
    const intendedPlan=planDateOf(i)||actualDate;
    // Recurring housework is not cumulative debt. If several earlier cycles of
    // the same chore piled up, doing the chore once on the logged completion day
    // covers older missed cycles only through that day.
    const covered=i.choreId?state.instances.filter(x=>x.id!==i.id&&x.choreId===i.choreId&&!isTerminalInstance(x)&&x.originalDue&&x.originalDue<=actualDate):[];
    covered.forEach(x=>{x.skipped=true;x.skippedAt=now.toISOString();x.skipSource='covered-by-completion';x.pinned=false;});
    const satisfiedThrough=maxISO(i.originalDue,...covered.map(x=>x.originalDue));
    i.completed=true; i.completedAt=completedAt; i.completedDate=actualDate; i.completedTimeKnown=actualDate===toISO(today()); i.completedBy=null;
    state.history.push({ id:uid('hist'), instanceId:i.id, choreId:i.choreId||null, name:i.name, category:i.category, completedAt, completedDate:actualDate, completedTimeKnown:actualDate===toISO(today()), originallyDue:i.originalDue||intendedPlan, plannedFor:intendedPlan, coveredCycles:covered.length });
    if(i.choreId){
      const chore=choreById(i.choreId);
      if(chore){
        const behavior=scheduleChoice || chore.scheduleBehavior;
        if(chore.scheduleBehavior==='ask' && scheduleChoice) chore.lastCompletionChoice=scheduleChoice;
        const priorLastCompleted=chore.lastCompleted||null;
        const isNewestCompletion=!priorLastCompleted||actualDate>=priorLastCompleted;
        // A forgotten older completion belongs in history but must not rewind a
        // newer routine. Only the newest real completion is allowed to rebase it.
        if(isNewestCompletion){
          if(behavior==='fixed')reflowFuturePlansToFixedRhythm(chore,i,'fixed-completion');
          else {
            const priorAssumption=i.tentativeCatchup?(i.catchupOriginalDue||i.originalDue||intendedPlan):intendedPlan;
            rebaseFuturePlansAfterAssumptionChange(chore,i,priorAssumption,actualDate,'completion');
          }
          chore.lastSkippedDue=null;
          chore.lastRolledDue=null;
          chore.nextDueOverride=null;
          if((chore.recurrenceType||'interval')==='interval' && behavior!=='fixed') chore.anchorDate=actualDate;
          else chore.anchorDate=chore.startDate||chore.anchorDate||i.originalDue||actualDate;
        }
        chore.lastCompleted=maxISO(priorLastCompleted,actualDate);
        chore.lastDueSatisfied=maxISO(chore.lastDueSatisfied,satisfiedThrough||i.originalDue||intendedPlan||actualDate);
      }
    }
    if(i.tentativeCatchup){
      delete i.tentativeCatchup;delete i.catchupOriginalPlan;delete i.catchupOriginalSkippedAt;delete i.catchupOriginalDue;
      delete i.catchupOriginalSnoozed;delete i.catchupOriginalManualPlan;delete i.catchupOriginalPinned;
    }
    saveState(actualDate===toISO(today())?'Marked complete':'Backdated completion logged');
    renderAll();
    return true;
  }

  function skipInstance(id,source='manual',silent=false){
    const i=instanceById(id);if(!i||i.completed||i.skipped||i.cancelled)return;
    if(i.tentativeCatchup){returnTentativeCatchupToSkipped(id,silent);return;}
    const now=new Date();
    const plan=planDateOf(i)||i.originalDue||toISO(today());
    const cycleDue=i.originalDue||plan;
    const chore=choreById(i.choreId);
    rollOlderOpenCycles(i,'current-cycle-skipped');
    i.skipped=true;
    i.skippedAt=now.toISOString();
    i.skipSource=source;
    i.pinned=false;
    state.history.push({
      id:uid('hist'),action:'skipped',instanceId:i.id,choreId:i.choreId||null,name:i.name,category:i.category,
      skippedAt:now.toISOString(),originallyDue:cycleDue,plannedFor:plan
    });
    if(chore){
      const behavior=effectiveScheduleBehavior(chore);
      if((chore.recurrenceType||'interval')==='interval'&&behavior!=='fixed'){
        // A skipped completion-based cycle advances from the routine target,
        // not from the day we happened to acknowledge the skip.
        rebaseFuturePlansAfterAssumptionChange(chore,i,plan,cycleDue,'skip');
      }
      chore.lastSkippedDue=maxISO(chore.lastSkippedDue,cycleDue);
      chore.lastDueSatisfied=maxISO(chore.lastDueSatisfied,cycleDue);
      chore.nextDueOverride=null;
    }
    if(!silent){saveState('Skipped this cycle');renderAll();}
  }


  function restoreSkippedInstance(id,options={}){
    const i=instanceById(id);if(!i||!i.skipped||i.cancelled)return false;
    if(i.skipSource==='covered-by-completion'){
      toast('This older cycle was covered by a later completion, so there is nothing separate to restore.');
      return false;
    }
    const chore=choreById(i.choreId);
    // Capture the chore-level bookkeeping BEFORE clearing this skip. These
    // values used to be declared inside skipInstance(), which meant Undo skip
    // mutated the occurrence and then threw a ReferenceError before save/render.
    // The stale DOM therefore still looked skipped and remained non-draggable.
    const previousLastCompleted=chore?.lastCompleted||null;
    const previousLastDueSatisfied=chore?.lastDueSatisfied||null;
    const previousLastSkippedDue=chore?.lastSkippedDue||null;
    const previousLastRolledDue=chore?.lastRolledDue||null;
    const historyRow=state.history.find(h=>h.instanceId===i.id&&(h.action==='skipped'||(!h.completedAt&&h.skippedAt)));
    const plan=historyRow?.plannedFor||planDateOf(i)||i.originalDue||toISO(today());
    const cycleDue=historyRow?.originallyDue||i.originalDue||plan;
    if(options.preserveCadence){
      i.tentativeCatchup=true;
      i.catchupOriginalPlan=plan;
      i.catchupOriginalSkippedAt=historyRow?.skippedAt||i.skippedAt||null;
      i.catchupOriginalDue=cycleDue;
      i.catchupOriginalSnoozed=Boolean(i.snoozed);
      i.catchupOriginalManualPlan=Boolean(i.manualPlan);
      i.catchupOriginalPinned=Boolean(i.pinned);
    }
    const laterCompletion=i.choreId&&state.instances.some(x=>x.id!==i.id&&x.choreId===i.choreId&&x.completed&&!x.cancelled&&completionDateOf(x)&&completionDateOf(x)>cycleDue);
    if(laterCompletion&&!confirm(`A later completion of “${i.name}” already exists. Restoring this older skipped cycle may make it appear due again. Restore it anyway?`))return false;

    i.skipped=false;
    i.skippedAt=null;
    i.skipSource=null;
    i.cancelled=false;
    i.rolledForward=false;
    i.rolledAt=null;
    i.rollReason=null;
    state.history=state.history.filter(h=>!(h.instanceId===i.id&&(h.action==='skipped'||(!h.completedAt&&h.skippedAt))));

    if(chore){
      const behavior=effectiveScheduleBehavior(chore);
      if((chore.recurrenceType||'interval')==='interval'&&behavior!=='fixed'&&!options.preserveCadence){
        // A normal Undo skip restores the old planning assumption. Extra Energy
        // catch-up is different: it is only a tentative opportunity, so future
        // dates must stay exactly where the skipped cycle left them until the
        // chore is actually completed.
        rebaseFuturePlansAfterAssumptionChange(chore,i,cycleDue,plan,'restore-skip');
      }
      const same=state.instances.filter(x=>x.choreId===chore.id);
      const skippedDates=same.filter(x=>x.skipped).map(x=>x.originalDue||planDateOf(x));
      if(previousLastSkippedDue&&previousLastSkippedDue!==cycleDue)skippedDates.push(previousLastSkippedDue);
      chore.lastSkippedDue=maxISO(...skippedDates);
      const rolledDates=same.filter(x=>x.rolledForward).map(x=>x.originalDue||planDateOf(x));
      if(previousLastRolledDue)rolledDates.push(previousLastRolledDue);
      chore.lastRolledDue=maxISO(...rolledDates);
      const satisfied=[];
      if(previousLastDueSatisfied&&previousLastDueSatisfied!==cycleDue)satisfied.push(previousLastDueSatisfied);
      same.forEach(x=>{
        if(x.completed||x.skipped||x.rolledForward)satisfied.push(x.originalDue||planDateOf(x));
      });
      state.history.filter(h=>h.choreId===chore.id).forEach(h=>{
        if(h.completedAt||h.action==='skipped')satisfied.push(h.originallyDue||h.plannedFor);
      });
      chore.lastDueSatisfied=maxISO(...satisfied);
      const completedDates=[];
      if(previousLastCompleted)completedDates.push(previousLastCompleted);
      same.filter(x=>x.completed&&!x.cancelled).forEach(x=>completedDates.push(completionDateOf(x)));
      state.history.filter(h=>h.choreId===chore.id&&h.completedAt&&h.action!=='skipped').forEach(h=>completedDates.push(h.completedDate||(h.completedAt?localDateFromTimestamp(h.completedAt):null)));
      chore.lastCompleted=maxISO(...completedDates);
      chore.nextDueOverride=null;
    }
    if(!options.silent){saveState('Skip undone — cycle restored');renderAll();}
    return true;
  }

  function returnTentativeCatchupToSkipped(id,silent=false){
    const i=instanceById(id);if(!i||!i.tentativeCatchup||i.completed||i.cancelled)return false;
    const chore=choreById(i.choreId);
    const cycleDue=i.catchupOriginalDue||i.originalDue||planDateOf(i)||toISO(today());
    const originalPlan=i.catchupOriginalPlan||i.originalDue||cycleDue;
    const skippedAt=i.catchupOriginalSkippedAt||new Date().toISOString();
    i.skipped=true;i.skippedAt=skippedAt;i.skipSource='manual';
    i.pinned=Boolean(i.catchupOriginalPinned);i.snoozed=Boolean(i.catchupOriginalSnoozed);i.manualPlan=Boolean(i.catchupOriginalManualPlan);
    setPlanDate(i,originalPlan);
    delete i.tentativeCatchup;delete i.catchupOriginalPlan;delete i.catchupOriginalSkippedAt;delete i.catchupOriginalDue;
    delete i.catchupOriginalSnoozed;delete i.catchupOriginalManualPlan;delete i.catchupOriginalPinned;
    state.history=state.history.filter(h=>!(h.instanceId===i.id&&(h.action==='skipped'||(!h.completedAt&&h.skippedAt))));
    state.history.push({id:uid('hist'),action:'skipped',instanceId:i.id,choreId:i.choreId||null,name:i.name,category:i.category,skippedAt,originallyDue:cycleDue,plannedFor:originalPlan});
    if(chore){
      chore.lastSkippedDue=maxISO(chore.lastSkippedDue,cycleDue);
      chore.lastDueSatisfied=maxISO(chore.lastDueSatisfied,cycleDue);
      chore.nextDueOverride=null;
    }
    if(!silent){saveState('Catch-up put back in skipped');renderAll();}
    return true;
  }

  function canUnplanInstance(i){
    if(!i||!i.choreId||i.oneOff||i.completed||i.skipped||i.cancelled||i.historicalSeed)return false;
    const due=i.originalDue;
    if(!due)return false;
    // Only show this for a real planning decision. An occurrence that merely
    // became active because its target day arrived has nothing extra to remove.
    return Boolean(i.manualPlan||i.pinned||i.snoozed||planDateOf(i)!==due);
  }

  function unplanInstance(id){
    const i=instanceById(id);if(!canUnplanInstance(i))return;
    if(i.tentativeCatchup){returnTentativeCatchupToSkipped(id);return;}
    const chore=choreById(i.choreId);if(!chore)return;
    const due=i.originalDue;
    const oldPlan=planDateOf(i)||due;
    const t=toISO(today());
    const currentRoutineDue=nextDue(chore);
    // If the chore's schedule has changed since this stored occurrence was made,
    // the current routine wins. Removing the old plan should not pin the chore to
    // an obsolete originalDue date.
    if(currentRoutineDue&&currentRoutineDue!==due&&currentRoutineDue>t){
      state.instances=state.instances.filter(x=>x.id!==id);
      saveState(`Removed from plan — forecast restored for ${formatShort(currentRoutineDue)}`);
      renderAll();
      return;
    }
    // A completion-based forecast may have been using this planned date as its
    // temporary anchor. Removing the plan restores the routine target as the
    // assumption for later occurrences.
    rebaseFuturePlansAfterAssumptionChange(chore,i,oldPlan,due,'unplan');
    if(due>t){
      // Future target: there is no need for a stored occurrence anymore. Once
      // removed, the normal planner projection renders it as an outlined forecast.
      state.instances=state.instances.filter(x=>x.id!==id);
      saveState('Removed from plan — forecast restored');
    }else{
      // The target has already arrived, so it cannot honestly go back to being a
      // future forecast. Remove the planning choices but keep the due occurrence
      // active at its routine target so Today can still surface it.
      setPlanDate(i,due);
      i.manualPlan=false;i.pinned=false;i.snoozed=false;i.recoveryFocusDate=null;
      i.assignedTo=chooseAssignee(chore,startOfWeek(parseISO(due)));
      saveState('Plan removed — chore is still due');
    }
    renderAll();
  }

  function moveInstance(id,date,assignee,pinned=false,silent=false) {
    const i=instanceById(id); if(!i||i.skipped) return;
    const oldPlan=planDateOf(i)||date;
    const chore=choreById(i.choreId);
    rollOlderOpenCycles(i,'current-cycle-rescheduled');
    setPlanDate(i,date);
    i.assignedTo='either';
    i.snoozed=Boolean(i.originalDue&&date!==i.originalDue);
    i.manualPlan=true;
    i.pinned=Boolean(pinned);
    if(chore&&!i.tentativeCatchup)rebaseFuturePlansAfterAssumptionChange(chore,i,oldPlan,date,'plan');
    if(!silent){saveState(i.pinned?'Plan pinned':'Plan updated'); renderAll();}
  }

  function forecastMoveKey(choreId,dueDate){ return `forecast|${choreId}|${dueDate}`; }
  function parseForecastMoveKey(value=''){
    if(!String(value).startsWith('forecast|')) return null;
    const [,choreId,dueDate]=String(value).split('|');
    return choreId&&dueDate?{choreId,dueDate}:null;
  }
  function scheduleForecast(choreId,dueDate,date,assignee,pinned=false){
    const chore=choreById(choreId);if(!chore)return;
    let existing=state.instances.find(i=>i.choreId===choreId&&!i.completed&&!i.skipped&&!i.cancelled&&(i.originalDue||planDateOf(i))===dueDate);
    if(existing){
      const oldPlan=planDateOf(existing)||dueDate;
      setPlanDate(existing,date);existing.assignedTo='either';existing.snoozed=date!==dueDate;existing.manualPlan=true;existing.pinned=Boolean(pinned);
      rebaseFuturePlansAfterAssumptionChange(chore,existing,oldPlan,date,'plan');
    }else{
      existing={
        id:uid('inst'),choreId:chore.id,name:chore.name,category:chore.category,importance:chore.importance,
        originalDue:dueDate,scheduledDate:date,plannedDate:date,assignedTo:'either',
        completed:false,completedAt:null,oneOff:false,snoozed:date!==dueDate,plannedFromForecast:true,manualPlan:true,pinned:Boolean(pinned),createdAt:new Date().toISOString()
      };
      state.instances.push(existing);
      rebaseFuturePlansAfterAssumptionChange(chore,existing,dueDate,date,'plan');
    }
    saveState(existing.pinned?'Forecast pinned to plan':date===dueDate?'Forecast added to plan':'Forecast moved into plan');renderAll();
  }

  // v2.0 home upkeep: dates are derived from actual logs, not from planned
  // occurrences or skipped cycles. Old planner data stays untouched in backups.
  let inventoryMode='tracked',historyDays=7,cleanSession=null;
  const byId=id=>document.getElementById(id);
  function upkeepOptional(c){
    return c.upkeepTracking==='optional'||(c.upkeepTracking!=='tracked'&&(c.recurrenceType||'interval')==='interval'&&c.recurrenceUnit==='days'&&Number(c.recurrenceValue)===1);
  }
  function upkeepValidDate(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&toISO(parseISO(v))===v;}
  function upkeepHistoryDate(h){return h.completedDate||(h.completedAt?localDateFromTimestamp(h.completedAt):null);}
  function upkeepCompletionRows(){
    return state.history.filter(h=>h.action!=='skipped'&&h.completedAt&&upkeepValidDate(upkeepHistoryDate(h))).sort((a,b)=>upkeepHistoryDate(b).localeCompare(upkeepHistoryDate(a))||b.completedAt.localeCompare(a.completedAt));
  }
  function upkeepLatest(c){
    const dates=[c.lastCompleted,...state.instances.filter(i=>i.choreId===c.id&&i.completed&&!i.cancelled).map(completionDateOf),...state.history.filter(h=>h.choreId===c.id&&h.action!=='skipped'&&h.completedAt).map(upkeepHistoryDate)];
    return maxISO(...dates.filter(upkeepValidDate));
  }
  function upkeepAddInterval(iso,c){
    const d=parseISO(iso),n=Math.max(1,Number(c.recurrenceValue)||1);
    if(c.recurrenceUnit==='months'){
      const first=new Date(d.getFullYear(),d.getMonth()+n,1);
      return toISO(new Date(first.getFullYear(),first.getMonth(),Math.min(d.getDate(),new Date(first.getFullYear(),first.getMonth()+1,0).getDate())));
    }
    return toISO(addRecurrence(d,c));
  }
  function upkeepTarget(c,last=c.lastCompleted){
    const start=c.startDate||c.anchorDate||toISO(today()),type=c.recurrenceType||'interval';
    let target;
    if(type!=='interval'){
      const from=last?maxISO(start,toISO(addDays(parseISO(last),1))):start;
      target=toISO(firstCalendarOccurrenceOnOrAfter(c,parseISO(from)));
    }else if(effectiveScheduleBehavior(c)==='fixed'){
      target=start;
      for(let guard=0;last&&target<=last&&guard<40000;guard++)target=upkeepAddInterval(target,c);
    }else target=last?maxISO(start,upkeepAddInterval(last,c)):start;
    if(upkeepValidDate(c.nextDueOverride)&&(!last||c.nextDueOverride>last)&&c.nextDueOverride>=start)target=c.nextDueOverride;
    return target;
  }
  function upkeepDateLabel(iso){
    if(!upkeepValidDate(iso))return 'Not logged';
    const n=daysBetween(iso,toISO(today()));
    const year=parseISO(iso).getFullYear()===today().getFullYear()?{}:{year:'numeric'};
    const date=parseISO(iso).toLocaleDateString(undefined,{month:'short',day:'numeric',...year});
    return n===0?'Today':n===1?'Yesterday':n>1?date+' · '+n+' days ago':date;
  }
  function upkeepTargetLabel(iso){return parseISO(iso).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',...(parseISO(iso).getFullYear()!==today().getFullYear()?{year:'numeric'}:{})});}
  function upkeepInfo(c){
    const last=upkeepLatest(c)||null,t=toISO(today()),target=upkeepTarget(c,last),delta=daysBetween(t,target),grace=Math.max(0,getGrace(c)||0);
    const soon=Math.max(1,Math.min(5,Math.ceil(recurrenceDays(c)*0.2)));
    const optional=upkeepOptional(c);
    let status=delta>soon?'current':delta>0?'soon':delta>=-grace?'around':'ready';
    let label={current:'Within rhythm',soon:'Coming up',around:'Around now',ready:'Ready to consider'}[status];
    let displayTarget=target;
    // Keep true weekday routines on their actual weekday even if a past
    // occurrence was not logged; do not tell someone to do Sunday trash Monday.
    if(c.recurrenceType==='weekly'&&delta<0){
      displayTarget=toISO(firstCalendarOccurrenceOnOrAfter(c,today()));
      status=displayTarget===t?'around':'calendar';label=displayTarget===t?'Around now':'Next calendar day';
    }
    if(!last&&status==='current'){status='unknown';label='Not logged yet';}
    if(!last&&(status==='ready'||status==='around'))label='Check when convenient';
    if(optional){status='habit';label='Optional to log';}
    if(c.active===false){status='paused';label='Paused';}
    return {c,last,target:displayTarget,delta:daysBetween(t,displayTarget),status,label,optional};
  }
  function upkeepInfos(){return state.chores.map(upkeepInfo);}
  function upkeepConsider(x){return x.last!==toISO(today())&&['ready','around','soon'].includes(x.status)&&(x.c.recurrenceType!=='weekly'||x.delta===0);}
  function upkeepCompare(a,b){
    const ranks={ready:0,around:1,soon:2,calendar:3,current:4,unknown:5,habit:6,paused:7};
    const imp={essential:0,regular:1,low:2};
    return ranks[a.status]-ranks[b.status]||(imp[a.c.importance]??1)-(imp[b.c.importance]??1)||a.delta-b.delta||a.c.name.localeCompare(b.c.name);
  }
  function upkeepFreq(c){
    if((c.recurrenceType||'interval')==='interval'&&c.recurrenceUnit==='days'&&Number(c.recurrenceValue)===1)return 'Daily habit';
    return ((c.recurrenceType||'interval')==='interval'?'About every '+c.recurrenceValue+' '+(Number(c.recurrenceValue)===1?c.recurrenceUnit.replace(/s$/,''):c.recurrenceUnit):recurrenceText(c));
  }
  function upkeepMinutes(c){return {quick:5,medium:15,bigger:30}[effectiveEffortKey(c)]||15;}
  function upkeepCard(info,{compact=false,minutes=false,done=false,edit=false}={}){
    const {c,last,target,status,label}=info;
    const el=document.createElement('article');el.className='upkeep-row'+(compact?' upkeep-compact':'')+(done?' upkeep-done':'');
    const targetText=status==='habit'?'As part of everyday care':status==='paused'?'Paused until reactivated':(c.recurrenceType==='weekly'?'Calendar: ':'Around ')+upkeepTargetLabel(target);
    el.innerHTML=`<div class="upkeep-row-main"><div class="upkeep-name">${CATEGORY_EMOJI[c.category]||'•'} ${esc(c.name)}</div><div class="upkeep-row-meta">${esc(upkeepFreq(c))} · ${esc(c.category)} · ${esc(effortLabel(effortScoreForChore(c)))}${minutes?' · ~'+upkeepMinutes(c)+' min':''}</div>${!compact&&c.areas?`<div class="upkeep-row-notes">${esc(c.areas)}</div>`:''}</div><div class="upkeep-row-last"><span>Last logged</span><strong>${esc(upkeepDateLabel(last))}</strong></div><div class="upkeep-row-target"><span class="upkeep-status status-${status}">${esc(label)}</span><small>${esc(targetText)}</small></div><div class="upkeep-row-actions">${done?'<span class="upkeep-logged">✓ Logged</span>':c.active===false?'':'<button type="button" class="secondary-btn upkeep-log">✓ Log done</button>'}${edit?'<button type="button" class="text-btn upkeep-edit">Edit</button>':''}</div>`;
    el.querySelector('.upkeep-log')?.addEventListener('click',()=>openUpkeepLog(c.id));
    el.querySelector('.upkeep-edit')?.addEventListener('click',()=>openChore(c.id));
    return el;
  }
  function recentUpkeep(days=0){const t=toISO(today()),from=days?toISO(addDays(today(),1-days)):null;return upkeepCompletionRows().filter(h=>upkeepHistoryDate(h)<=t&&(!from||upkeepHistoryDate(h)>=from));}
  function renderUpkeepHome(){
    const recent=recentUpkeep(7),infos=upkeepInfos().filter(x=>x.c.active!==false&&!x.optional);
    byId('homeDate').textContent=formatLong(today()).toUpperCase();
    byId('homeDoneCount').textContent=recent.length;
    byId('homeCurrentCount').textContent=infos.filter(x=>x.last&&['current','soon','around'].includes(x.status)).length;
    byId('homeHeadline').textContent=recent.length?'Look at what you’ve already done.':'Your home is not a checklist.';
    byId('homeMessage').textContent=recent.length?'Every bit of upkeep counts. Choose something else only if you want to.':'No recent logs simply means there’s no recent record. You don’t need to catch up on the app.';
    const list=byId('homeRecent');list.innerHTML='';
    recent.slice(0,5).forEach(h=>{const row=document.createElement('div');row.className='upkeep-recent-row';row.innerHTML=`<span class="upkeep-checkmark">✓</span><strong>${esc(h.name)}</strong><span>${esc(upkeepDateLabel(upkeepHistoryDate(h)))}</span>`;list.append(row);});
    if(!recent.length)list.innerHTML='<p class="upkeep-empty">Nothing logged in the last 7 days. That’s okay.</p>';
    const ideas=byId('homeIdeas');ideas.innerHTML='';
    infos.filter(upkeepConsider).sort(upkeepCompare).slice(0,3).forEach(x=>ideas.append(upkeepCard(x,{compact:true})));
    if(!ideas.children.length)ideas.innerHTML='<p class="upkeep-empty">No routine suggestions right now. Enjoy your time, or browse the chore list if you want.</p>';
  }
  function renderUpkeepInventory(){
    const q=byId('upkeepSearch').value.trim().toLowerCase(),cat=byId('upkeepCategory').value,eff=byId('upkeepEffort').value,sort=byId('upkeepSort').value;
    let infos=upkeepInfos().filter(x=>{
      if(inventoryMode==='inactive'?x.c.active!==false:x.c.active===false)return false;
      if(inventoryMode==='habits'&&!x.optional)return false;
      if(['tracked','ready'].includes(inventoryMode)&&x.optional)return false;
      if(inventoryMode==='ready'&&!upkeepConsider(x))return false;
      return (cat==='all'||x.c.category===cat)&&(eff==='all'||effectiveEffortKey(x.c)===eff)&&(!q||[x.c.name,x.c.category,x.c.areas,...(x.c.tags||[])].join(' ').toLowerCase().includes(q));
    });
    if(sort==='name')infos.sort((a,b)=>a.c.name.localeCompare(b.c.name));
    else if(sort==='oldest'||sort==='newest')infos.sort((a,b)=>sort==='oldest'?(a.last||'').localeCompare(b.last||''):(b.last||'').localeCompare(a.last||''));
    else infos.sort(upkeepCompare);
    const note={tracked:'Suggested dates, not deadlines.',ready:'Things you might want to consider next — not a list you owe.',habits:'Continue everyday care as needed; logging it is optional.',inactive:'Paused routines stay here until you activate them.'}[inventoryMode];
    byId('inventoryNote').textContent=infos.length+' '+(infos.length===1?'chore':'chores')+' · '+note;
    const list=byId('inventoryList');list.innerHTML='';infos.forEach(x=>list.append(upkeepCard(x,{edit:true})));
    if(!infos.length)list.innerHTML='<p class="upkeep-empty">No matching chores.</p>';
    const oneoffs=state.instances.filter(i=>i.oneOff&&!isTerminalInstance(i));
    const pending=byId('pendingOneOffs');pending.classList.toggle('hidden',inventoryMode!=='tracked'||!oneoffs.length);pending.innerHTML='';
    if(inventoryMode==='tracked'&&oneoffs.length){const h=document.createElement('h3');h.textContent='One-time items kept from your previous planner';pending.append(h);oneoffs.forEach(i=>{const row=document.createElement('div');row.className='upkeep-recent-row';row.innerHTML=`<strong>${esc(i.name)}</strong><button type="button" class="secondary-btn">✓ Log done</button>`;row.querySelector('button').onclick=()=>openUpkeepLog(null,i.id);pending.append(row);});}
  }
  function chooseUpkeepIdeas(energy,time,includeHabits=false){
    let remaining=time;const result=[];
    const pool=upkeepInfos().filter(x=>x.c.active!==false&&(upkeepConsider(x)||(includeHabits&&x.optional&&x.last!==toISO(today())))&&effortScoreForChore(x.c)<=energy).sort(upkeepCompare);
    for(const x of pool){const mins=upkeepMinutes(x.c);if(mins<=remaining){result.push(x.c.id);remaining-=mins;}}
    return result;
  }
  function startUpkeepSession(){
    const ids=chooseUpkeepIdeas(Number(byId('cleanEnergy').value),Number(byId('cleanTime').value),byId('cleanHabits').checked);
    cleanSession={ids,knownHistoryIds:new Set(state.history.map(h=>h.id))};renderUpkeepClean();
  }
  function renderUpkeepClean(){
    const list=byId('cleanIdeas');list.innerHTML='';
    if(!cleanSession){list.innerHTML='<p class="upkeep-empty">Choose your energy and time to see a few ideas.</p>';return;}
    const newlyLogged=new Set(upkeepCompletionRows().filter(h=>!cleanSession.knownHistoryIds.has(h.id)).map(h=>h.choreId));
    const infos=cleanSession.ids.map(id=>choreById(id)).filter(c=>c&&c.active!==false).map(upkeepInfo);
    infos.forEach(x=>list.append(upkeepCard(x,{compact:true,minutes:true,done:newlyLogged.has(x.c.id)})));
    if(!infos.length)list.innerHTML='<p class="upkeep-empty">Nothing suitable in this window. No need to invent more work.</p>';
  }
  function openUpkeepLog(choreId,oneOffId=null){
    const c=choreById(choreId),i=instanceById(oneOffId);
    if(!c&&!i)return;
    const f=byId('completeForm');f.dataset.mode='upkeep';f.dataset.choreId=choreId||'';f.dataset.oneOffId=oneOffId||'';
    byId('completeInstanceId').value='';byId('completeKicker').textContent='LOG ACCOMPLISHMENT';byId('completeTaskName').textContent=c?.name||i.name;
    byId('completeEditHelp').classList.add('hidden');byId('toggleCompletionDateBtn').classList.remove('hidden');byId('completionScheduleChoice').classList.add('hidden');
    byId('completedDate').max=toISO(today());setCompletionDatePickerVisible(false);byId('completeDialog').showModal();
  }
  function logUpkeep({choreId=null,oneOffId=null,name='',category='',date=toISO(today())}){
    const c=choreById(choreId),existing=instanceById(oneOffId);
    if(!upkeepValidDate(date)||date>toISO(today())){toast('Choose today or an earlier valid date');return false;}
    if(choreId&&(!c||c.active===false))return false;
    if(oneOffId&&(!existing||isTerminalInstance(existing)))return false;
    name=(c?.name||existing?.name||name).trim();category=c?.category||existing?.category||category;
    if(!name)return false;
    if(c&&upkeepCompletionRows().some(h=>h.choreId===c.id&&upkeepHistoryDate(h)===date)&&!confirm('This chore already has a log for this date. Log it again?'))return false;
    const stamp=completionTimestampForDate(date),previous=c?upkeepLatest(c)||null:null;
    const i=existing||{id:uid('inst'),choreId:c?.id||null,name,category,oneOff:!c,assignedTo:'either',createdAt:new Date().toISOString(),originalDue:date,scheduledDate:date,plannedDate:date};
    Object.assign(i,{completed:true,completedAt:stamp,completedDate:date,completedTimeKnown:date===toISO(today()),completedBy:null,upkeepLog:true,upkeepPreviousLast:previous});
    if(existing)i.upkeepWasOneOff=true;else state.instances.push(i);
    state.history.push({id:uid('hist'),instanceId:i.id,choreId:c?.id||null,name,category,completedAt:stamp,completedDate:date,completedTimeKnown:i.completedTimeKnown,upkeepLog:true,originallyDue:i.originalDue||date,plannedFor:date});
    if(c&&(!previous||date>=previous)){
      i.upkeepBeforeTiming={startDate:c.startDate,nextDueOverride:c.nextDueOverride,lastSkippedDue:c.lastSkippedDue,lastRolledDue:c.lastRolledDue,lastDueSatisfied:c.lastDueSatisfied};
      c.lastCompleted=date;c.lastSkippedDue=null;c.lastRolledDue=null;c.lastDueSatisfied=date;c.nextDueOverride=null;
      if((c.recurrenceType||'interval')==='interval'&&effectiveScheduleBehavior(c)!=='fixed'&&c.startDate>date)c.startDate=date;
      i.upkeepAfterTiming={startDate:c.startDate,nextDueOverride:c.nextDueOverride,lastSkippedDue:c.lastSkippedDue,lastRolledDue:c.lastRolledDue,lastDueSatisfied:c.lastDueSatisfied};
    }
    saveState('Logged — that counts!');renderAll();return true;
  }
  function editUpkeepHistory(historyId,date){
    const h=state.history.find(x=>x.id===historyId&&x.completedAt&&x.action!=='skipped');
    if(!h||!upkeepValidDate(date)||date>toISO(today())){toast('Choose today or an earlier valid date');return false;}
    const c=choreById(h.choreId),i=instanceById(h.instanceId),old=upkeepHistoryDate(h),prior=c?upkeepLatest(c):null;
    if(old!==date){
      const stamp=completionTimestampForDate(date);Object.assign(h,{completedAt:stamp,completedDate:date,completedTimeKnown:date===toISO(today())});
      if(i)Object.assign(i,{completedAt:stamp,completedDate:date,completedTimeKnown:h.completedTimeKnown});
      if(c){if(c.lastCompleted===old&&prior===old)c.lastCompleted=i?.upkeepPreviousLast&&i.upkeepPreviousLast!==old?i.upkeepPreviousLast:null;c.lastCompleted=upkeepLatest(c)||null;if(prior!==c.lastCompleted)c.nextDueOverride=null;}
    }
    saveState('Completion corrected');renderAll();return true;
  }
  function openUpkeepHistoryEdit(h){
    const f=byId('completeForm');f.dataset.mode='upkeep-edit';f.dataset.historyId=h.id;
    byId('completeKicker').textContent='EDIT COMPLETION';byId('completeTaskName').textContent=h.name;byId('completeEditHelp').classList.remove('hidden');
    byId('toggleCompletionDateBtn').classList.add('hidden');byId('completedDateLabel').classList.remove('hidden');byId('completionScheduleChoice').classList.add('hidden');
    byId('completedDate').max=toISO(today());byId('completedDate').value=upkeepHistoryDate(h);byId('confirmCompleteBtn').textContent='Save correction';byId('completeDialog').showModal();
  }
  function undoUpkeepLog(h){
    const i=instanceById(h.instanceId),c=choreById(h.choreId);if(!h.upkeepLog||!i?.upkeepLog||!confirm('Remove this accidental completion log?'))return;
    const old=upkeepHistoryDate(h);
    state.history=state.history.filter(x=>x.id!==h.id);
    // Existing one-off plans are restored, not lost.
    if(i.oneOff&&i.upkeepWasOneOff){i.completed=false;i.completedAt=null;i.completedDate=null;delete i.upkeepLog;}
    else state.instances=state.instances.filter(x=>x.id!==i.id);
    if(c&&c.lastCompleted===old){c.lastCompleted=i.upkeepPreviousLast&&i.upkeepPreviousLast!==old?i.upkeepPreviousLast:null;c.lastCompleted=upkeepLatest(c)||null;if(i.upkeepBeforeTiming&&i.upkeepAfterTiming){for(const k of Object.keys(i.upkeepBeforeTiming)){if(c[k]===i.upkeepAfterTiming[k])c[k]=i.upkeepBeforeTiming[k];}}else c.lastDueSatisfied=c.lastCompleted;}
    saveState('Log removed');renderAll();
  }
  function renderUpkeepHistory(){
    const rows=recentUpkeep(historyDays),list=byId('historyList');list.innerHTML='';byId('historyCount').textContent=rows.length+' logged';
    if(!rows.length)list.innerHTML='<p class="upkeep-empty">No completions recorded in this time range.</p>';
    rows.forEach(h=>{
      const row=document.createElement('div');row.className='upkeep-history-row';
      row.innerHTML=`<span class="upkeep-checkmark">✓</span><div><strong>${esc(h.name)}</strong><small>${esc(upkeepDateLabel(upkeepHistoryDate(h)))} · ${esc(h.category||'Household')}</small></div><div class="upkeep-history-actions"><button class="text-btn upkeep-history-edit" type="button">Edit date</button>${h.upkeepLog?'<button class="text-btn upkeep-history-undo" type="button">Undo</button>':''}</div>`;
      row.querySelector('.upkeep-history-edit').onclick=()=>openUpkeepHistoryEdit(h);row.querySelector('.upkeep-history-undo')?.addEventListener('click',()=>undoUpkeepLog(h));list.append(row);
    });
    const skipped=state.history.filter(h=>h.action==='skipped'||(!h.completedAt&&h.skippedAt));byId('legacySkipDetails').classList.toggle('hidden',!skipped.length);
    const archive=byId('legacySkipList');archive.innerHTML='';skipped.slice().sort((a,b)=>(b.skippedAt||'').localeCompare(a.skippedAt||'')).forEach(h=>{const row=document.createElement('div');row.className='upkeep-archive-row';row.textContent=h.name+' · '+(h.originallyDue||h.plannedFor||'Earlier cycle');archive.append(row);});
  }

  function renderAll() {
    renderPeopleSelects(); renderUpkeepHome(); renderUpkeepInventory(); renderUpkeepHistory(); renderUpkeepClean(); renderSettings();
  }

  function todayOpenInstances(){
    const t=toISO(today());
    const raw=state.instances.filter(i=>!i.completed&&!i.skipped&&!i.cancelled&&planDateOf(i)&&planDateOf(i)<=t);
    const recurring=new Map(),oneOff=[];
    raw.forEach(i=>{
      if(!i.choreId){oneOff.push(i);return;}
      const current=recurring.get(i.choreId);
      const key=i.originalDue||planDateOf(i);
      const currentKey=current?(current.originalDue||planDateOf(current)):null;
      if(!current||key>currentKey)recurring.set(i.choreId,i);
    });
    return [...recurring.values(),...oneOff];
  }

  function rollOlderOpenCycles(current,reason='rolled-forward'){
    if(!current?.choreId||!current.originalDue)return;
    const t=toISO(today());
    if(current.originalDue>t)return;
    const rolled=state.instances.filter(x=>x.id!==current.id&&x.choreId===current.choreId&&!isTerminalInstance(x)&&x.originalDue&&x.originalDue<current.originalDue&&x.originalDue<=t);
    rolled.forEach(x=>{x.cancelled=true;x.rolledForward=true;x.rolledAt=new Date().toISOString();x.rollReason=reason;});
    if(rolled.length){
      const chore=choreById(current.choreId);const through=maxISO(...rolled.map(x=>x.originalDue));
      if(chore){chore.lastRolledDue=maxISO(chore.lastRolledDue,through);chore.lastDueSatisfied=maxISO(chore.lastDueSatisfied,through);if(chore.nextDueOverride&&chore.nextDueOverride<=through)chore.nextDueOverride=null;}
    }
  }

  function renderToday() {
    const t=toISO(today());
    document.getElementById('todayDate').textContent=formatLong(t).toUpperCase();
    // An unfinished plan stays attached to the day Mak intended to do it, but
    // Today keeps surfacing it until it is completed or deliberately moved.
    const open=todayOpenInstances();
    const completed=state.instances.filter(i=>i.completed&&!i.cancelled&&completionDateOf(i)===t);
    const missed=open.filter(i=>planDateOf(i)<t);
    const extraOpen=open.filter(i=>!isDailyPlannerItem(i));
    const nudge=document.getElementById('recoveryNudge');
    if(nudge){
      nudge.classList.toggle('hidden',open.length===0);
      const title=nudge.querySelector('strong');
      const text=nudge.querySelector('span');
      const piled=missed.length>=2||extraOpen.length>=5;
      if(title)title.textContent=piled?'Plans piled up?':'Need a lighter day?';
      if(text){text.classList.toggle('hidden',!piled);text.textContent=piled
        ?`${missed.length?`${missed.length} earlier plan${missed.length===1?' is':'s are'} still hanging around. `:''}Keep what matters, move the rest, or intentionally let a cycle go.`
        :'Reset Today can help you keep today realistic before the list starts feeling heavy.';}
    }
    const heading=document.getElementById('todayPlanHeading');if(heading)heading.textContent=missed.length?'What still needs attention':'Household chores';
    const list=document.getElementById('todayTaskList'); list.innerHTML='';
    const sorted=open.slice().sort((a,b)=>priorityScore(a)-priorityScore(b));
    const daily=sorted.filter(isDailyPlannerItem);
    const dailyDone=completed.filter(isDailyPlannerItem);
    if(daily.length||dailyDone.length){
      list.appendChild(todayChecklistGroup('daily','☀ Daily Essentials',daily,dailyDone.length,t));
    }
    const extras=sorted.filter(i=>!isDailyPlannerItem(i));
    if(extras.length){
      const label=document.createElement('h3');label.className='today-checklist-label';label.textContent=daily.length||dailyDone.length?'Other chores':'Chores to do';list.appendChild(label);
      // Keep individual one-off and less frequent tasks visible, but put multiple
      // laundry loads in one expandable checklist, as in the week planner.
      const laundry=extras.filter(isLaundryPlannerItem);
      const laundryDone=completed.filter(x=>!isDailyPlannerItem(x)&&isLaundryPlannerItem(x)).length;
      let laundryShown=false;
      extras.forEach(i=>{
        if(laundry.length+laundryDone>=2&&isLaundryPlannerItem(i)){
          if(!laundryShown){list.appendChild(todayChecklistGroup('laundry','🧺 Laundry',laundry,laundryDone,t));laundryShown=true;}
        }else list.appendChild(todayTaskCard(i));
      });
    }
    document.getElementById('todayCount').textContent=daily.length?`${daily.length} daily · ${extras.length} other`:`${open.length} left`;
    document.getElementById('todayEmpty').classList.toggle('hidden',open.length!==0);
    const banner=document.getElementById('doneBanner'); banner.classList.toggle('hidden',open.length!==0);
    if(open.length===0){
      document.getElementById('doneBannerText').textContent=completed.length?`You handled ${completed.length} household chore${completed.length===1?'':'s'} today. Everything else can wait.`:'Nothing is asking for your attention today.';
    }
    document.getElementById('completedTodayCount').textContent=completed.length;
    const mini=document.getElementById('completedTodayList'); mini.innerHTML='';
    completed.slice().sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||'')).slice(0,5).forEach(i=>{
      const div=document.createElement('div');div.className='mini-item'; div.innerHTML=`<strong>${esc(i.name)}</strong><span>Completed</span>`;mini.appendChild(div);
    });
    if(!completed.length) mini.innerHTML='<div class="tiny-text">Nothing marked off yet — that’s okay.</div>';
  }

  function priorityScore(i){ const s=statusForInstance(i); return ({overdue:0,grace:1,due:2,planned:3}[s]??4)+(i.importance==='essential'?-0.2:i.importance==='low'?0.2:0); }


  function estimatedCycleStart(chore, dueIso) {
    if (chore.lastCompleted) return chore.lastCompleted;
    const due=parseISO(dueIso);
    const n=Math.max(1,Number(chore.recurrenceValue)||1);
    const type=chore.recurrenceType||'interval';
    let start=new Date(due);
    if(type==='weekly') start=addDays(start,-7*n);
    else if(type==='monthly-day'||type==='monthly-weekday') start.setMonth(start.getMonth()-n);
    else if(chore.recurrenceUnit==='weeks') start=addDays(start,-7*n);
    else if(chore.recurrenceUnit==='months') start.setMonth(start.getMonth()-n);
    else start=addDays(start,-n);
    return toISO(start);
  }

  function maintenanceState(chore) {
    const dueIso=nextDue(chore);
    const due=parseISO(dueIso);
    const now=today();
    const grace=Math.max(0,getGrace(chore));
    const graceEnd=addDays(due,grace);
    const startIso=estimatedCycleStart(chore,dueIso);
    let start=parseISO(startIso);
    if(start>=graceEnd) start=addDays(due,-Math.max(1,Math.round(recurrenceDays(chore))||1));
    const total=Math.max(1,daysBetween(start,graceEnd));
    const remaining=Math.max(0,Math.min(total,daysBetween(now,graceEnd)));
    let freshness=Math.max(0,Math.min(100,Math.round((remaining/total)*100)));
    let key,label;
    const skippedCycle=Boolean(chore.lastSkippedDue&&(!chore.lastCompleted||chore.lastSkippedDue>chore.lastCompleted)&&now<due);
    if(skippedCycle){key='skipped';label='Skipped this cycle';freshness=Math.min(freshness,35);}
    else if(now>graceEnd){key='overdue';label='Needs attention';}
    else if(now>due){key='grace';label='Grace window';}
    else if(sameDate(now,due)){key='due';label=routineDateWord(chore);}
    else if(freshness>=75){key='fresh';label='Fresh';}
    else if(freshness>=40){key='on-track';label='On track';}
    else {key='getting-close';label='Getting close';}
    return {key,label,freshness,due:dueIso,graceEnd:toISO(graceEnd),cycleStart:toISO(start),skippedCycle};
  }

  function overviewSeverity(key){return ({fresh:0,'on-track':1,skipped:1.5,'getting-close':2,due:3,grace:4,overdue:5}[key]??0);}

  function overviewSummaryFor(chores){
    const essential=chores.filter(c=>c.importance==='essential');
    if(!essential.length) return {tone:'good',title:'Household is in good shape',text:'No chores are currently marked Essential. Regular maintenance can stay on its normal schedule.'};
    const states=essential.map(c=>maintenanceState(c));
    const overdue=states.filter(s=>s.key==='overdue').length;
    const needsNow=states.filter(s=>s.key==='due'||s.key==='grace').length;
    const skipped=states.filter(s=>s.key==='skipped').length;
    const close=states.filter(s=>s.key==='getting-close').length;
    if(overdue) return {tone:'attention',title:'Some maintenance is behind',text:`${overdue} important chore${overdue===1?' is':'s are'} past the grace window. Focus on that before worrying about anything upcoming.`};
    if(needsNow) return {tone:'watch',title:needsNow===1?'One thing needs attention':'A couple things need attention',text:`${needsNow} important chore${needsNow===1?' has':'s have'} reached its current maintenance window. The rest can wait.`};
    if(skipped) return {tone:'good',title:'Household is okay',text:`${skipped} important chore cycle${skipped===1?' was':'s were'} intentionally skipped. It is not pretending to be done — it will simply return at the next ${skipped===1?'target':'target'}.`};
    if(close) return {tone:'good',title:'Household is in good shape',text:`Important chores are still on track. ${close} ${close===1?'is':'are'} getting closer to the normal maintenance window, but nothing needs doing early.`};
    return {tone:'good',title:'Household is in good shape',text:'All important chores are comfortably within their normal maintenance windows.'};
  }

  function overviewMetaLine(chore,stateInfo){
    const last=chore.lastCompleted?`Done ${relativeDate(chore.lastCompleted).toLowerCase()}`:'No completion logged yet';
    const word=routineDateWord(chore);
    if(stateInfo.key==='skipped')return `Skipped ${formatShort(chore.lastSkippedDue)} • next ${word.toLowerCase()} ${formatShort(stateInfo.due)}`;
    const due=stateInfo.key==='overdue'?`${word} ${formatShort(stateInfo.due)}`:stateInfo.key==='grace'?`${word} ${formatShort(stateInfo.due)} • grace through ${formatShort(stateInfo.graceEnd)}`:`${word} ${relativeDate(stateInfo.due).toLowerCase()}`;
    return `${last} • ${due}`;
  }

  function openOverviewComplete(chore){
    let inst=getOpenRecurringInstance(chore.id);
    if(!inst){
      inst={id:uid('inst'),choreId:chore.id,name:chore.name,category:chore.category,importance:chore.importance,originalDue:nextDue(chore),scheduledDate:toISO(today()),plannedDate:toISO(today()),assignedTo:chooseAssignee(chore,startOfWeek(today())),completed:false,oneOff:false,overviewCompletion:true,manualPlan:true,pinned:false,createdAt:new Date().toISOString()};
      state.instances.push(inst);saveState('');
    }
    openComplete(inst.id);
  }

  function renderOverview(){
    const active=state.chores.filter(c=>c.active!==false);
    const summary=overviewSummaryFor(active);
    const summaryEl=document.getElementById('overviewSummary');
    if(!summaryEl)return;
    summaryEl.classList.remove('tone-good','tone-watch','tone-attention');summaryEl.classList.add(`tone-${summary.tone}`);
    document.getElementById('overviewSummaryTitle').textContent=summary.title;
    document.getElementById('overviewSummaryText').textContent=summary.text;
    const toggle=document.getElementById('overviewToggleBtn');
    toggle.textContent=overviewShowAll?'Show important only':'Show all chores';
    document.getElementById('overviewListKicker').textContent=overviewShowAll?'ALL ACTIVE CHORES':'IMPORTANT CHORES';
    document.getElementById('overviewListTitle').textContent=overviewShowAll?'Whole-house maintenance':'Household essentials';
    document.getElementById('overviewListHelp').textContent=overviewShowAll?'The overview is informational — chores that are not due yet still belong to a future day.':'Bars drain as chores age. Grace days still count as an acceptable maintenance window.';

    const chores=(overviewShowAll?active:active.filter(c=>c.importance==='essential')).slice().sort((a,b)=>{
      const sa=maintenanceState(a),sb=maintenanceState(b);
      return overviewSeverity(sb.key)-overviewSeverity(sa.key)||sa.due.localeCompare(sb.due)||a.name.localeCompare(b.name);
    });
    const list=document.getElementById('overviewChoreList');list.innerHTML='';
    if(!chores.length){list.innerHTML='<div class="empty-state compact-empty"><h3>No important chores yet</h3><p>Mark a chore Essential if you want it represented in the default household overview.</p></div>';}
    chores.forEach(chore=>{
      const info=maintenanceState(chore);
      const card=document.createElement('article');card.className=`overview-chore-card status-${info.key}`;
      const openInst=getOpenRecurringInstance(chore.id);
      card.innerHTML=`
        <button class="overview-card-main" type="button" aria-expanded="false">
          <div class="overview-card-top"><div><div class="overview-chore-name">${CATEGORY_EMOJI[chore.category]||'•'} ${esc(chore.name)}</div><div class="overview-chore-meta">${esc(overviewMetaLine(chore,info))}</div></div><span class="overview-status status-${info.key}">${esc(info.label)}</span></div>
          <div class="freshness-track" aria-label="${esc(chore.name)} maintenance status: ${esc(info.label)}"><span class="freshness-fill status-${info.key}" style="width:${info.freshness}%"></span></div>
        </button>
        <div class="overview-details hidden">
          <div class="overview-detail-grid">
            <div><span>Last done</span><strong>${chore.lastCompleted?formatShort(chore.lastCompleted):'Not logged'}</strong></div>
            <div><span>Rhythm</span><strong>${esc(recurrenceText(chore))}</strong></div>
            <div><span>${routineDateWord(chore)}</span><strong>${formatShort(info.due)}</strong></div>
            <div><span>Grace through</span><strong>${formatShort(info.graceEnd)}</strong></div>
            ${openInst?`<div><span>Planned</span><strong>${formatShort(planDateOf(openInst))}${openInst.pinned?' • 📌':''}</strong></div>`:''}
          </div>
          <div class="overview-detail-actions"><button type="button" class="primary-btn overview-done">✓ Mark done</button>${openInst?'<button type="button" class="secondary-btn overview-snooze">Move / re-plan</button>':''}<button type="button" class="text-btn overview-edit">Edit chore</button></div>
        </div>`;
      const main=card.querySelector('.overview-card-main'),details=card.querySelector('.overview-details');
      main.addEventListener('click',()=>{const opening=details.classList.contains('hidden');details.classList.toggle('hidden',!opening);main.setAttribute('aria-expanded',String(opening));});
      card.querySelector('.overview-done').addEventListener('click',()=>openOverviewComplete(chore));
      card.querySelector('.overview-edit').addEventListener('click',()=>openChore(chore.id));
      card.querySelector('.overview-snooze')?.addEventListener('click',()=>openMove(openInst.id));
      list.appendChild(card);
    });

    const catList=document.getElementById('overviewCategoryList');catList.innerHTML='';
    CATEGORIES.forEach(category=>{
      const group=active.filter(c=>c.category===category);if(!group.length)return;
      const worst=group.map(c=>maintenanceState(c)).sort((a,b)=>overviewSeverity(b.key)-overviewSeverity(a.key))[0];
      const row=document.createElement('div');row.className='overview-category-row';row.innerHTML=`<span class="overview-category-name">${CATEGORY_EMOJI[category]||'•'} ${esc(category)}</span><span class="overview-category-state status-${worst.key}">${esc(worst.label)}</span>`;catList.appendChild(row);
    });
  }

  function todayChecklistGroup(key,title,items,done,dateIso){
    const group=document.createElement('section');group.className='today-checklist-group'+(key==='daily'?' today-daily-group':'');
    const toggle=document.createElement('button');toggle.type='button';toggle.className='today-checklist-toggle';
    const groupKey=`${dateIso}:${key}`;
    const expanded=items.length>0&&!todayCollapsedGroups.has(groupKey);
    const body=document.createElement('div');body.className='today-checklist-body';body.id=`today-group-${key}`;body.hidden=!expanded;
    const total=items.length+done;
    toggle.innerHTML=`<span class="today-checklist-title"><strong>${esc(title)}</strong><small>${done}/${total} done</small></span><span class="today-checklist-indicator">${items.length?`<span>${items.length} left</span><span class="today-checklist-chevron" aria-hidden="true">⌄</span>`:'<span class="today-checklist-finished">✓ All done</span>'}</span>`;
    toggle.setAttribute('aria-expanded',String(expanded));toggle.setAttribute('aria-controls',body.id);
    if(!items.length){toggle.disabled=true;group.classList.add('all-done');}
    items.forEach(i=>body.appendChild(todayTaskCard(i,true)));
    toggle.addEventListener('click',()=>{
      body.hidden=!body.hidden;toggle.setAttribute('aria-expanded',String(!body.hidden));
      if(body.hidden)todayCollapsedGroups.add(groupKey);else todayCollapsedGroups.delete(groupKey);
    });
    group.append(toggle,body);return group;
  }

  function todayTaskCard(i,grouped=false) {
    const el=document.createElement('div'); el.className='task-card';
    const status=statusForInstance(i);
    const flexible=instanceRoutineWord(i,true)==='target';
    const statusBadge=status==='overdue'?`<span class="badge overdue">${flexible?'Past target':'Needs attention'}</span>`:status==='grace'?'<span class="badge grace">Grace window</span>':'';
    const dueNote=instanceTimingNote(i);
    const timingIsRoutine=planDateOf(i)===toISO(today())&&i.originalDue===toISO(today())&&!statusBadge;
    el.innerHTML=`
      <button class="done-check" aria-label="Mark ${esc(i.name)} complete">✓</button>
      <div><div class="task-name">${CATEGORY_EMOJI[i.category]||'•'} ${esc(i.name)}</div><div class="task-meta"><span>${esc(effortLabel(effortScoreForChore(choreById(i.choreId)||i)))} effort</span>${timingIsRoutine?'':`<span>•</span><span>${esc(dueNote)}</span>`}${statusBadge}</div></div>
      <div class="task-actions"><span class="badge ${i.importance||'regular'}">${i.oneOff?'One-off':importanceLabel[i.importance]||'Regular'}</span><button class="more-btn" aria-label="Move or re-plan ${esc(i.name)}">•••</button></div>`;
    if(grouped&&isDailyPlannerItem(i))el.classList.add('today-daily-item');
    el.querySelector('.done-check').addEventListener('click',()=>openComplete(i.id));
    el.querySelector('.more-btn').addEventListener('click',()=>openMove(i.id));
    return el;
  }
  function instanceTimingNote(i){
    const planned=planDateOf(i);
    const due=i.originalDue;
    if(!due)return i.oneOff?(planned?`Planned ${relativeDate(planned).toLowerCase()}`:'One-off'):recurrenceNote(i);
    const word=instanceRoutineWord(i);
    if(i.recoveryFocusDate===toISO(today())&&planned&&planned<toISO(today()))return `Chosen for today • ${word.toLowerCase()} ${relativeDate(due).toLowerCase()}`;
    if(!planned||planned===due)return `${word} ${relativeDate(due).toLowerCase()}`;
    const plannedText=relativeDate(planned).toLowerCase();
    const dueText=relativeDate(due).toLowerCase();
    return planned<due?`Planned ${plannedText} • ${word.toLowerCase()} ${dueText}`:`${word} ${dueText} • planned ${plannedText}`;
  }
  function recurrenceNote(i){ const c=choreById(i.choreId); return c?recurrenceText(c):'One-off'; }

  function plannerPeriod(){
    const anchor=parseDateish(plannerWeekStart);
    if(plannerViewMode==='month'){
      const monthStart=new Date(anchor.getFullYear(),anchor.getMonth(),1);
      const monthEnd=new Date(anchor.getFullYear(),anchor.getMonth()+1,0);
      return {start:monthStart,end:monthEnd,gridStart:startOfWeek(monthStart),gridEnd:endOfWeek(monthEnd)};
    }
    const start=startOfWeek(anchor);
    return {start,end:addDays(start,plannerViewMode==='fortnight'?13:6),gridStart:start,gridEnd:addDays(start,plannerViewMode==='fortnight'?13:6)};
  }

  function nextFixedIntervalAfter(chore,satisfiedIso){
    // Fixed interval routines stay anchored to Start date even if the current
    // occurrence has a one-cycle Next due override.
    let due=parseISO(chore.startDate||chore.anchorDate||satisfiedIso);
    const satisfied=parseISO(satisfiedIso);
    let guard=0;
    while(due<=satisfied && guard++<4000) due=addRecurrence(due,chore);
    return toISO(due);
  }

  function openPlannedOccurrences(choreId){
    const byDue=new Map();
    state.instances
      .filter(i=>i.choreId===choreId&&!i.completed&&!i.skipped&&!i.cancelled)
      .sort((a,b)=>(a.originalDue||planDateOf(a)).localeCompare(b.originalDue||planDateOf(b))||planDateOf(a).localeCompare(planDateOf(b)))
      .forEach(i=>{
        const key=i.originalDue||planDateOf(i);
        if(!byDue.has(key)) byDue.set(key,i);
      });
    return byDue;
  }

  function advanceProjectedDue(chore,dueIso,plannedDateIso=null){
    const type=chore.recurrenceType||'interval';
    if(type!=='interval') return toISO(firstCalendarOccurrenceOnOrAfter(chore,addDays(parseISO(dueIso),1)));
    const effectiveBehavior=chore.scheduleBehavior==='ask'?(chore.lastCompletionChoice||'completion'):chore.scheduleBehavior;
    if(effectiveBehavior==='fixed') return nextFixedIntervalAfter(chore,dueIso);
    // For completion-based chores, an explicit plan is the best current
    // assumption for when this occurrence will be completed. That planned date
    // becomes the temporary anchor for the rest of the forecast. The real
    // completion date replaces it later if the chore is done early or late.
    const assumedCompletion=plannedDateIso||dueIso;
    return toISO(addRecurrence(parseISO(assumedCompletion),chore));
  }

  function projectedDueDates(chore,startIso,endIso){
    if(chore.active===false) return [];
    let due=nextDue(chore);
    if(!due) return [];
    const out=[];
    const plannedByDue=openPlannedOccurrences(chore.id);
    let guard=0;
    // Every occurrence is projected. If an occurrence has already been moved
    // onto the planner, it is not rendered as a duplicate forecast; instead its
    // scheduled date becomes the assumption that anchors later completion-based
    // occurrences.
    while(due<startIso && guard++<4000){
      const planned=plannedByDue.get(due);
      const next=advanceProjectedDue(chore,due,planned?(planned.tentativeCatchup?due:planDateOf(planned)):null);
      if(!next||next<=due) return out;
      due=next;
    }
    while(due<=endIso && guard++<4000){
      const planned=plannedByDue.get(due);
      if(!planned) out.push(due);
      const next=advanceProjectedDue(chore,due,planned?(planned.tentativeCatchup?due:planDateOf(planned)):null);
      if(!next||next<=due) break;
      due=next;
    }
    return out;
  }

  function plannerForecastMap(startIso,endIso){
    const map=new Map();
    const represented=new Set(state.instances.filter(i=>!i.cancelled&&i.choreId).map(i=>`${i.choreId}|${i.originalDue||planDateOf(i)}`));
    state.chores.filter(c=>c.active!==false).forEach(chore=>{
      projectedDueDates(chore,startIso,endIso).forEach(due=>{
        if(represented.has(`${chore.id}|${due}`)) return;
        if(!map.has(due)) map.set(due,[]);
        map.get(due).push({preview:true,choreId:chore.id,name:chore.name,category:chore.category,importance:chore.importance,effort:chore.effort||'auto',dueDate:due});
      });
    });
    return map;
  }

  function manualHistoryItemsForDate(iso){
    return state.chores.filter(c=>c.active!==false&&c.lastCompleted===iso).filter(c=>{
      return !state.instances.some(i=>i.choreId===c.id&&i.completed&&completionDateOf(i)===iso);
    }).map(c=>({
      id:`history-seed|${c.id}|${iso}`,historicalSeed:true,choreId:c.id,name:c.name,category:c.category,importance:c.importance,
      scheduledDate:iso,plannedDate:iso,completed:true,completedAt:`${iso}T12:00:00`,completedBy:null,assignedTo:'either',effort:c.effort||'auto',oneOff:false
    }));
  }

  function plannerItemsForDate(iso){
    const actual=state.instances.filter(i=>!i.cancelled&&calendarDateForInstance(i)===iso);
    return [...actual,...manualHistoryItemsForDate(iso)].sort((a,b)=>Number(a.completed)-Number(b.completed)||priorityScore(a)-priorityScore(b)||a.name.localeCompare(b.name));
  }

  function openPlannerWeekForDate(date){
    plannerWeekStart=startOfWeek(date);
    plannerViewMode='week';
    renderPlanner();
  }

  function addPlannerLongPress(el,handler){
    let timer=null,startX=0,startY=0,longPressed=false;
    const clear=()=>{if(timer){clearTimeout(timer);timer=null;}};
    el.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse')return;
      clear();longPressed=false;startX=e.clientX;startY=e.clientY;
      timer=setTimeout(()=>{
        timer=null;longPressed=true;
        el.dataset.longPressed='1';
        try{navigator.vibrate?.(12);}catch(_e){}
        handler({x:e.clientX,y:e.clientY});
      },550);
    });
    el.addEventListener('pointermove',e=>{
      if(!timer)return;
      if(Math.abs(e.clientX-startX)>10||Math.abs(e.clientY-startY)>10)clear();
    });
    el.addEventListener('pointerup',clear);
    el.addEventListener('pointercancel',clear);
    el.addEventListener('click',e=>{
      if(longPressed||el.dataset.longPressed==='1'){
        e.preventDefault();e.stopPropagation();
        longPressed=false;delete el.dataset.longPressed;
      }
    },true);
  }

  function isLaundryPlannerItem(item){
    return item?.category==='Laundry';
  }

  function isDailyPlannerItem(item){
    const chore=item?.choreId?choreById(item.choreId):null;
    return Boolean(chore&&!item.oneOff&&(chore.recurrenceType||'interval')==='interval'&&chore.recurrenceUnit==='days'&&Number(chore.recurrenceValue)===1);
  }

  function plannerDisplayItems(actual,previews){
    const combined=[...(actual||[]),...(previews||[])];
    const daily=combined.filter(isDailyPlannerItem);
    const others=combined.filter(item=>!isDailyPlannerItem(item));
    const laundry=others.filter(isLaundryPlannerItem);
    if(laundry.length>=2){
      const firstLaundryIndex=others.findIndex(isLaundryPlannerItem);
      const display=others.filter(item=>!isLaundryPlannerItem(item));
      display.splice(Math.min(firstLaundryIndex,display.length),0,{laundryGroup:true,items:laundry});
      return daily.length?[{dailyGroup:true,items:daily},...display]:display;
    }
    return daily.length?[{dailyGroup:true,items:daily},...others]:others;
  }

  function plannerLoadInfo(actual,previews){
    const openActual=(actual||[]).filter(i=>!i.completed&&!i.skipped&&!i.cancelled&&!i.historicalSeed);
    const open=[...openActual,...(previews||[])];
    // A daily routine is baseline upkeep, not extra work. Extra copies of the
    // same routine on one date still count toward the additional workload.
    const seenDaily=new Set();let dailyCount=0;
    const extras=open.filter(item=>{
      if(!isDailyPlannerItem(item)||seenDaily.has(item.choreId))return true;
      seenDaily.add(item.choreId);dailyCount++;return false;
    });
    const laundry=extras.filter(isLaundryPlannerItem);
    const nonLaundry=extras.filter(item=>!isLaundryPlannerItem(item));
    const nonLaundryEffort=nonLaundry.reduce((sum,item)=>sum+effortScoreForChore(choreById(item.choreId)||item),0);
    const laundryEffort=laundry.length>=2?1:laundry.reduce((sum,item)=>sum+effortScoreForChore(choreById(item.choreId)||item),0);
    return {effort:nonLaundryEffort+laundryEffort,nonLaundryEffort,nonLaundryCount:nonLaundry.length,laundryCount:laundry.length,dailyCount};
  }

  function dailyGroupSummary(items){
    const done=items.filter(i=>!i.preview&&(i.completed||i.historicalSeed)).length;
    const skipped=items.filter(i=>!i.preview&&i.skipped).length;
    if(items.every(i=>i.preview))return `${items.length} routines · forecast`;
    return `${done}/${items.length} done${skipped?` · ${skipped} skipped`:''}`;
  }

  function weekDailyGroup(items,dateIso){
    const group=document.createElement('section');
    group.className='planner-laundry-group planner-daily-group';
    const expanded=expandedDailyDates.has(dateIso);
    const toggle=document.createElement('button');
    toggle.type='button';toggle.className='planner-laundry-toggle';
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.setAttribute('aria-controls',`daily-items-${dateIso}`);
    toggle.innerHTML=`<span><strong>☀ Daily Essentials</strong><small>${esc(dailyGroupSummary(items))}</small></span><span class="planner-laundry-chevron" aria-hidden="true">⌄</span>`;
    const body=document.createElement('div');body.className='planner-laundry-items';body.id=`daily-items-${dateIso}`;body.hidden=!expanded;
    items.forEach(item=>{
      const card=item.preview?plannerForecastCard(item):plannerCard(item);
      // Keep the original card (including drag and history actions) and add
      // explicit tap/keyboard controls so mobile users need not long-press.
      if(!item.historicalSeed){
        const actions=document.createElement('div');actions.className='daily-card-actions';
        if(!item.preview&&!item.completed&&!item.skipped){
          const done=document.createElement('button');done.type='button';done.textContent='✓';
          done.setAttribute('aria-label',`Mark ${item.name} done`);done.addEventListener('click',e=>{e.stopPropagation();openComplete(item.id);});actions.appendChild(done);
        }
        const more=document.createElement('button');more.type='button';more.textContent='⋯';
        more.setAttribute('aria-label',`${item.name} actions`);
        more.addEventListener('click',e=>{e.stopPropagation();if(item.preview)openForecastMove(item.choreId,item.dueDate);else openPlannerQuickMenu(item.id,more);});
        actions.appendChild(more);card.appendChild(actions);
        actions.addEventListener('pointerdown',e=>e.stopPropagation());
        actions.addEventListener('dblclick',e=>e.stopPropagation());
      }
      body.appendChild(card);
    });
    group.classList.toggle('expanded',expanded);
    toggle.addEventListener('click',()=>{
      const nowExpanded=body.hidden;body.hidden=!nowExpanded;
      toggle.setAttribute('aria-expanded',String(nowExpanded));
      group.classList.toggle('expanded',nowExpanded);
      if(nowExpanded)expandedDailyDates.add(dateIso);else expandedDailyDates.delete(dateIso);
    });
    group.append(toggle,body);return group;
  }

  function compactDailyGroup(items,cellDate){
    const btn=document.createElement('button');btn.type='button';btn.className='calendar-task daily-group-compact';
    const done=items.filter(i=>!i.preview&&(i.completed||i.historicalSeed)).length;
    btn.innerHTML=`<span class="calendar-task-name">☀ Daily ${items.every(i=>i.preview)?items.length:`${done}/${items.length}`}</span>`;
    btn.title=`Daily Essentials • ${dailyGroupSummary(items)} • open week to view individually`;
    btn.setAttribute('aria-label',btn.title);
    btn.addEventListener('click',e=>{e.stopPropagation();expandedDailyDates.add(toISO(cellDate));openPlannerWeekForDate(cellDate);});
    return btn;
  }

  function laundryGroupSummary(items){
    const planned=items.filter(i=>!i.preview&&!i.completed&&!i.skipped&&!i.cancelled&&!i.historicalSeed).length;
    const forecast=items.filter(i=>i.preview).length;
    const done=items.filter(i=>!i.preview&&(i.completed||i.historicalSeed)).length;
    const skipped=items.filter(i=>!i.preview&&i.skipped).length;
    const parts=[];
    if(planned)parts.push(`${planned} planned`);
    if(forecast)parts.push(`${forecast} forecast`);
    if(done)parts.push(`${done} done`);
    if(skipped)parts.push(`${skipped} skipped`);
    return parts.join(' • ')||`${items.length} items`;
  }

  function weekLaundryGroup(items,dateIso){
    const group=document.createElement('section');
    group.className='planner-laundry-group';
    const expanded=expandedLaundryDates.has(dateIso);
    const toggle=document.createElement('button');
    toggle.type='button';toggle.className='planner-laundry-toggle';toggle.setAttribute('aria-expanded',String(expanded));
    toggle.innerHTML=`<span><strong>🧺 Laundry</strong><small>${items.length} item${items.length===1?'':'s'} • ${esc(laundryGroupSummary(items))}</small></span><span class="planner-laundry-chevron" aria-hidden="true">⌄</span>`;
    const body=document.createElement('div');body.className='planner-laundry-items';body.hidden=!expanded;
    items.forEach(item=>body.appendChild(item.preview?plannerForecastCard(item):plannerCard(item)));
    toggle.addEventListener('click',()=>{
      const nowExpanded=body.hidden;
      body.hidden=!nowExpanded;
      toggle.setAttribute('aria-expanded',String(nowExpanded));
      group.classList.toggle('expanded',nowExpanded);
      if(nowExpanded)expandedLaundryDates.add(dateIso);else expandedLaundryDates.delete(dateIso);
    });
    group.classList.toggle('expanded',expanded);
    group.append(toggle,body);
    return group;
  }

  function compactLaundryGroup(items,cellDate){
    const btn=document.createElement('button');btn.type='button';btn.className='calendar-task laundry-group-compact';
    btn.innerHTML=`<span class="calendar-task-name">🧺 Laundry ×${items.length}</span><span class="calendar-task-meta">${esc(laundryGroupSummary(items))}</span>`;
    btn.title=`Laundry • ${items.length} items • ${laundryGroupSummary(items)} • open week to view individually`;
    btn.addEventListener('click',e=>{e.stopPropagation();openPlannerWeekForDate(cellDate);});
    return btn;
  }

  function compactPlannerItem(item){
    const btn=document.createElement('button');
    btn.type='button';
    const chore=choreById(item.choreId)||item;
    const effortText=effortLabel(effortScoreForChore(chore));
    if(item.preview){
      btn.className=`calendar-task forecast ${effortClass(chore)}`;
      btn.innerHTML=`<span class="calendar-task-name">${CATEGORY_EMOJI[item.category]||'•'} ${esc(item.name)}</span><span class="calendar-task-meta">${esc(effortText)}</span>`;
      btn.title=`${item.name} • ${effortText} effort • ${routineDateWord(choreById(item.choreId),true)} ${formatShort(item.dueDate)} • ${recurrenceText(choreById(item.choreId))}`;
      btn.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();openForecastMove(item.choreId,item.dueDate);});
      addPlannerLongPress(btn,()=>openForecastMove(item.choreId,item.dueDate));
    } else {
      btn.className=`calendar-task planned ${effortClass(chore)}${item.completed?' done':''}${item.skipped?' skipped':''}${item.pinned?' pinned':''}`;
      const meta=item.historicalSeed?'done':item.skipped?(item.skipSource==='covered-by-completion'?'rolled forward':'skipped'):item.completed?'done':effortText;
      btn.innerHTML=`<span class="calendar-task-name">${item.pinned?'📌 ':''}${CATEGORY_EMOJI[item.category]||'•'} ${esc(item.name)}</span><span class="calendar-task-meta">${esc(meta)}</span>`;
      btn.title=item.historicalSeed?`${item.name} • last completed ${formatShort(item.scheduledDate)}`:item.skipped?`${item.name} • ${item.skipSource==='covered-by-completion'?'covered by a later completion':'skipped this cycle'}`:item.completed?`${item.name} • completed`:`${item.name} • ${effortText} effort • planned for ${formatShort(planDateOf(item))}${item.pinned?' • pinned':''}`;
      if(item.historicalSeed||item.skipped||item.completed){
        btn.addEventListener('click',e=>{e.stopPropagation();if(item.historicalSeed)openChore(item.choreId);else if(item.skipped)toast(item.skipSource==='covered-by-completion'?'Covered by a later completion — no duplicate catch-up needed':'Skipped this cycle — the next occurrence remains on the schedule');else toast('Completed');});
      }
      btn.addEventListener('contextmenu',e=>{if(item.historicalSeed)return;e.preventDefault();e.stopPropagation();openPlannerQuickMenu(item.id,null,{x:e.clientX,y:e.clientY});});
      if(!item.historicalSeed)addPlannerLongPress(btn,()=>openPlannerQuickMenu(item.id));
    }
    return btn;
  }

  function renderCalendarPlanner(period){
    const board=document.getElementById('weekBoard');
    board.className=`calendar-board ${plannerViewMode==='month'?'month-board':'fortnight-board'}`;
    board.innerHTML='';
    const gridStart=period.gridStart,gridEnd=period.gridEnd;
    const forecast=plannerForecastMap(toISO(gridStart),toISO(gridEnd));
    const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    weekdays.forEach(day=>{const h=document.createElement('div');h.className='calendar-weekday';h.textContent=day;board.appendChild(h);});
    let date=new Date(gridStart);
    while(date<=gridEnd){
      const cellDate=new Date(date);
      const iso=toISO(cellDate);
      const actual=plannerItemsForDate(iso);
      const previews=(forecast.get(iso)||[]).sort((a,b)=>(a.importance==='essential'?0:a.importance==='regular'?1:2)-(b.importance==='essential'?0:b.importance==='regular'?1:2)||a.name.localeCompare(b.name));
      const items=plannerDisplayItems(actual,previews);
      const outside=plannerViewMode==='month'&&cellDate.getMonth()!==period.start.getMonth();
      const cell=document.createElement('section');
      cell.className='calendar-day'+(sameDate(cellDate,today())?' today':'')+(outside?' outside-month':'');
      cell.dataset.date=iso;
      cell.innerHTML=`<button type="button" class="calendar-date-btn" aria-label="Open week of ${formatLong(iso)}"><span>${cellDate.getDate()}</span>${plannerViewMode==='fortnight'?`<small>${cellDate.toLocaleDateString(undefined,{month:'short'})}</small>`:''}</button><div class="calendar-items"></div>`;
      const wrap=cell.querySelector('.calendar-items');
      const limit=plannerViewMode==='month'?4:6;
      items.slice(0,limit).forEach(item=>wrap.appendChild(item.dailyGroup?compactDailyGroup(item.items,cellDate):item.laundryGroup?compactLaundryGroup(item.items,cellDate):compactPlannerItem(item)));
      if(items.length>limit){
        const more=document.createElement('button');more.type='button';more.className='calendar-more';more.textContent=`+${items.length-limit} more`;more.addEventListener('click',e=>{e.stopPropagation();openPlannerWeekForDate(cellDate);});wrap.appendChild(more);
      }
      cell.querySelector('.calendar-date-btn').addEventListener('click',e=>{e.stopPropagation();openPlannerWeekForDate(cellDate);});
      cell.addEventListener('click',()=>openPlannerWeekForDate(cellDate));
      board.appendChild(cell);
      date=addDays(date,1);
    }
  }

  function renderPlanner() {
    const period=plannerPeriod();
    const ws=startOfWeek(period.start);
    const label=document.getElementById('weekLabelBtn');
    const title=document.getElementById('plannerTitle');
    const eyebrow=document.getElementById('plannerEyebrow');
    const subtitle=document.getElementById('plannerSubtitle');
    const note=document.getElementById('plannerNote');
    const legend=document.getElementById('plannerLegend');
    document.querySelectorAll('[data-planner-view]').forEach(b=>b.classList.toggle('active',b.dataset.plannerView===plannerViewMode));
    legend.classList.remove('hidden');
    legend.innerHTML=`<span><i class="legend-solid"></i> Planned</span><span><i class="legend-outline"></i> Forecast</span><span><i class="legend-quick"></i> Quick</span><span><i class="legend-medium"></i> Medium</span><span><i class="legend-bigger"></i> Bigger</span><span>📌 Pinned</span>`;
    if(plannerViewMode==='week'){
      title.textContent='Weekly Planner';eyebrow.textContent='WEEKLY PLAN';subtitle.textContent='Routine dates are targets unless they are truly fixed. Planned is your intention; completed is what actually happened.';
      label.textContent=`${formatShort(ws)} – ${formatShort(endOfWeek(ws))}`;
      note.innerHTML='<strong>Monday–Sunday week:</strong> Saturday and Sunday stay side by side for easy weekend replanning. Daily Essentials are grouped and day workload labels reflect extra chores, not the daily baseline. Outlined chores are forecasts; solid chores are your current plan. Right-click a card on desktop, or press and hold on mobile, for its actions. 📌 pinned dates stay put.';
      const board=document.getElementById('weekBoard'); board.className='week-board';board.innerHTML='';
      const forecast=plannerForecastMap(toISO(ws),toISO(endOfWeek(ws)));
      for(let d=0;d<7;d++){
        const date=addDays(ws,d), iso=toISO(date);
        const actual=plannerItemsForDate(iso);
        const previews=(forecast.get(iso)||[]).sort((a,b)=>(a.importance==='essential'?0:a.importance==='regular'?1:2)-(b.importance==='essential'?0:b.importance==='regular'?1:2)||a.name.localeCompare(b.name));
        const col=document.createElement('section'); col.className='day-column'+(sameDate(date,today())?' today':''); col.dataset.date=iso;
        const loadInfo=plannerLoadInfo(actual,previews);
        const load=loadInfo.effort;
        const loadText=loadInfo.laundryCount>=2&&loadInfo.nonLaundryEffort<=2?'Laundry day':!load?(loadInfo.dailyCount?'Daily only':'Clear'):load<=2?'Light':load<=5?'Normal':'Busy';
        col.innerHTML=`<div class="day-head"><div><div class="day-name">${date.toLocaleDateString(undefined,{weekday:'short'})}</div><div class="day-date">${date.getDate()}</div></div><div class="load-label">${loadText}</div></div><div class="day-tasks"></div>`;
        const wrap=col.querySelector('.day-tasks');
        plannerDisplayItems(actual,previews).forEach(item=>wrap.appendChild(item.dailyGroup?weekDailyGroup(item.items,iso):item.laundryGroup?weekLaundryGroup(item.items,iso):(item.preview?plannerForecastCard(item):plannerCard(item))));
        col.addEventListener('dragover',e=>{e.preventDefault();col.classList.add('drag-over');});
        col.addEventListener('dragleave',()=>col.classList.remove('drag-over'));
        col.addEventListener('drop',e=>{
          e.preventDefault();col.classList.remove('drag-over');
          const payload=e.dataTransfer.getData('text/plain');if(!payload)return;
          const forecastTarget=parseForecastMoveKey(payload);
          if(forecastTarget){
            const chore=choreById(forecastTarget.choreId);
            scheduleForecast(forecastTarget.choreId,forecastTarget.dueDate,iso,'either');
          }else{
            const existing=instanceById(payload);
            moveInstance(payload,iso,'either',Boolean(existing?.pinned));
          }
        });
        board.appendChild(col);
      }
      return;
    }
    note.innerHTML='<strong>Continuous schedule:</strong> forecasts show the expected rhythm; plans show your current intention. Flexible targets reflow from real completion dates; fixed routines and 📌 pinned plans keep their exact calendar rhythm.';
    if(plannerViewMode==='fortnight'){
      title.textContent='2-Week Planner';eyebrow.textContent='LOOK AHEAD';subtitle.textContent='See the same continuous schedule across two weeks without turning future chores into today’s obligations.';
      label.textContent=`${formatShort(period.start)} – ${formatShort(period.end)}`;
    } else {
      title.textContent='Month Planner';eyebrow.textContent='MONTHLY VIEW';subtitle.textContent='Zoom out to see your expected maintenance rhythm and how occasional chores line up.';
      label.textContent=period.start.toLocaleDateString(undefined,{month:'long',year:'numeric'});
    }
    renderCalendarPlanner(period);
  }

  let plannerQuickMenuEl=null;
  function closePlannerQuickMenu(){
    if(plannerQuickMenuEl){plannerQuickMenuEl.remove();plannerQuickMenuEl=null;}
  }

  function positionPlannerQuickMenu(menu,anchor=null,point=null){
    const mobile=window.matchMedia('(max-width: 640px)').matches;
    if(mobile){
      menu.classList.add('mobile-sheet');
      return;
    }
    const rect=anchor?.getBoundingClientRect();
    let x=point?.x ?? (rect?rect.right:16);
    let y=point?.y ?? (rect?rect.bottom:16);
    const pad=10;
    const width=Math.min(240,window.innerWidth-pad*2);
    menu.style.width=`${width}px`;
    menu.style.left=`${Math.max(pad,Math.min(x,window.innerWidth-width-pad))}px`;
    const height=menu.offsetHeight||280;
    menu.style.top=`${Math.max(pad,Math.min(y,window.innerHeight-height-pad))}px`;
  }

  function openPlannerQuickMenu(id,anchor=null,point=null){
    const i=instanceById(id);if(!i)return;
    closePlannerQuickMenu();
    const menu=document.createElement('div');plannerQuickMenuEl=menu;
    menu.className='planner-quick-menu';menu.setAttribute('role','menu');
    const active=!i.completed&&!i.skipped&&!i.cancelled&&!i.historicalSeed;
    const actions=[];
    if(active){
      actions.push(['done','✓ Done today']);
      actions.push(['done-date','📅 Mark done on…']);
      actions.push(['move','↪ Move / re-plan']);
      if(canUnplanInstance(i))actions.push(['unplan',i.tentativeCatchup?'↩ Return to skipped':'↩ Remove from plan']);
      actions.push(['skip','⏭ Skip this cycle']);
    }else if(i.completed&&!i.historicalSeed){
      actions.push(['edit-completion','✎ Edit completion']);
    }else if(i.skipped&&!i.historicalSeed&&i.skipSource!=='covered-by-completion'){
      actions.push(['restore-skip','↩ Undo skip / restore cycle']);
    }
    if(i.choreId)actions.push(['edit','⚙ Edit chore setup']);
    menu.innerHTML=`<div class="planner-quick-title">${CATEGORY_EMOJI[i.category]||'•'} ${esc(i.name)}</div>${actions.map(([key,label])=>`<button type="button" data-action="${key}" role="menuitem">${label}</button>`).join('')}<button type="button" class="planner-quick-cancel" data-action="close">Cancel</button>`;
    document.body.appendChild(menu);positionPlannerQuickMenu(menu,anchor,point);
    menu.addEventListener('click',e=>{
      const btn=e.target.closest('button[data-action]');if(!btn)return;
      const action=btn.dataset.action;closePlannerQuickMenu();
      if(action==='done')openComplete(id,false);
      else if(action==='done-date')openComplete(id,true);
      else if(action==='move')openMove(id);
      else if(action==='edit-completion')openEditCompletion(id);
      else if(action==='restore-skip'){
        if(confirm(`Restore “${i.name}” to the active schedule? This removes the skipped History entry.`))restoreSkippedInstance(id);
      }
      else if(action==='unplan')unplanInstance(id);
      else if(action==='skip'){
        const chore=choreById(i.choreId);const word=chore?routineDateWord(chore,true):'planned';
        if(confirm(`Skip “${i.name}” for this ${word} cycle? This occurrence will be retired, but the next recurrence will still appear.`))skipInstance(id,'manual');
      }else if(action==='edit'&&i.choreId)openChore(i.choreId);
    });
    requestAnimationFrame(()=>document.addEventListener('pointerdown',plannerQuickOutside,{once:true}));
  }

  function plannerQuickOutside(e){
    if(plannerQuickMenuEl&&!plannerQuickMenuEl.contains(e.target))closePlannerQuickMenu();
  }

  function plannerCard(i){
    const chore=choreById(i.choreId)||i;
    const effortText=effortLabel(effortScoreForChore(chore));
    const el=document.createElement('article'); el.className=`planner-card ${effortClass(chore)}${i.completed?' done':''}${i.skipped?' skipped':''}${i.pinned?' pinned':''}${i.historicalSeed?' historical-seed':''}`; el.draggable=!i.completed&&!i.skipped&&!i.historicalSeed; el.dataset.id=i.id;
    const overdue=statusForInstance(i)==='overdue';
    const plan=planDateOf(i);
    const completedDate=completionDateOf(i);
    const timing=(!i.completed&&i.originalDue&&i.originalDue!==plan)
      ?`<div class="original-due">${overdue?'Past target • ':''}${routineDateWord(choreById(i.choreId),true)} ${formatShort(i.originalDue)}</div>`
      :(i.completed&&!i.historicalSeed&&completedDate&&plan&&completedDate!==plan?`<div class="plan-history-note">planned ${formatShort(plan)}</div>`:'');
    const meta=i.historicalSeed?'Previously done':i.skipped?(i.skipSource==='covered-by-completion'?'Covered by later completion':'Skipped this cycle'):i.completed?'Completed':`${effortText} effort`;
    el.innerHTML=`<div class="planner-card-title">${i.pinned?'📌 ':''}${CATEGORY_EMOJI[i.category]||'•'} ${esc(i.name)}</div><div class="planner-card-meta"><span class="effort-dot">${esc(meta)}</span></div>${timing}`;
    el.addEventListener('dragstart',e=>{if(!i.historicalSeed&&!i.skipped)e.dataTransfer.setData('text/plain',i.id);});
    el.addEventListener('contextmenu',e=>{if(i.historicalSeed)return;e.preventDefault();openPlannerQuickMenu(i.id,null,{x:e.clientX,y:e.clientY});});
    if(!i.historicalSeed)addPlannerLongPress(el,()=>openPlannerQuickMenu(i.id));
    el.addEventListener('dblclick',()=>{if(!i.completed&&!i.skipped)openComplete(i.id);});
    return el;
  }

  function plannerForecastCard(item){
    const chore=choreById(item.choreId);
    const effortText=effortLabel(effortScoreForChore(chore||item));
    const el=document.createElement('article');
    el.className=`planner-card forecast-card ${effortClass(chore||item)}`;
    el.draggable=true;
    el.dataset.choreId=item.choreId;
    el.dataset.dueDate=item.dueDate;
    el.innerHTML=`<div class="planner-card-title">${CATEGORY_EMOJI[item.category]||'•'} ${esc(item.name)}</div><div class="planner-card-meta"><span class="forecast-label">${esc(effortText)} effort</span></div>`;
    el.title=chore?`${item.name} • ${effortText} effort • ${recurrenceText(chore)} • right-click or hold to plan`:`${item.name} • forecast • right-click or hold to plan`;
    el.addEventListener('dragstart',e=>e.dataTransfer.setData('text/plain',forecastMoveKey(item.choreId,item.dueDate)));
    el.addEventListener('contextmenu',e=>{e.preventDefault();openForecastMove(item.choreId,item.dueDate);});
    addPlannerLongPress(el,()=>openForecastMove(item.choreId,item.dueDate));
    return el;
  }

  function recurrenceDays(c){
    const n=Number(c.recurrenceValue)||1;
    if(c.recurrenceUnit==='weeks') return n*7;
    if(c.recurrenceUnit==='months') return n*30.4375;
    return n;
  }

  function choreDueStatus(c){
    const due=parseISO(nextDue(c));
    const now=today();
    const overdueAfter=addDays(due,getGrace(c));
    if(now>overdueAfter) return 'overdue';
    if(now>=due) return 'due';
    return 'upcoming';
  }

  function allChoreTags(){
    const map=new Map();
    state.chores.filter(c=>c.active!==false).forEach(c=>normalizeTags(c.tags).forEach(t=>{const k=tagKey(t);if(!map.has(k))map.set(k,t);}));
    return [...map.values()].sort((a,b)=>a.localeCompare(b));
  }

  function filteredSortedChores(){
    const q=(document.getElementById('choreSearch')?.value||'').trim().toLowerCase();
    const importance=choreFilters.importance;
    const effort=choreFilters.effort;
    const tag=choreFilters.tag;
    const status=choreFilters.status;
    const importanceRank={essential:0,regular:1,low:2};
    const effortRank={auto:0,quick:1,medium:2,bigger:3};
    const dir=choreSort.dir==='desc'?-1:1;
    const chores=state.chores.filter(c=>{
      if(c.active===false) return false;
      if(activeCategory!=='All'&&c.category!==activeCategory) return false;
      if(importance!=='all'&&c.importance!==importance) return false;
      if(effort!=='all'&&(c.effort||'auto')!==effort) return false;
      if(tag!=='all'&&!normalizeTags(c.tags).some(t=>tagKey(t)===tagKey(tag))) return false;
      if(status!=='all'){
        const s=choreDueStatus(c);
        if(status==='due'&&!(s==='due'||s==='overdue')) return false;
        if(status==='overdue'&&s!=='overdue') return false;
        if(status==='upcoming'&&s!=='upcoming') return false;
        if(status==='never'&&!!c.lastCompleted) return false;
      }
      if(q){
        const hay=`${c.name} ${c.category} ${c.areas||''} ${normalizeTags(c.tags).join(' ')}`.toLowerCase();
        if(!hay.includes(q)) return false;
      }
      return true;
    });
    const value=(c,key)=>{
      if(key==='name') return c.name.toLowerCase();
      if(key==='category') return c.category.toLowerCase();
      if(key==='recurrence') return recurrenceDays(c);
      if(key==='importance') return importanceRank[c.importance]??1;
      if(key==='effort') return effortRank[c.effort||'auto']??0;
      if(key==='lastCompleted') return c.lastCompleted?parseISO(c.lastCompleted).getTime():0;
      if(key==='nextDue') return parseISO(nextDue(c)).getTime();
      return c.name.toLowerCase();
    };
    chores.sort((a,b)=>{
      const av=value(a,choreSort.key), bv=value(b,choreSort.key);
      const cmp=typeof av==='string'?av.localeCompare(bv):av-bv;
      return (cmp||a.name.localeCompare(b.name))*dir;
    });
    return chores;
  }

  function setChoreSort(key, dir=null){
    if(dir){ choreSort={key,dir}; }
    else if(choreSort.key===key){ choreSort.dir=choreSort.dir==='asc'?'desc':'asc'; }
    else { choreSort={key,dir:(key==='lastCompleted'?'desc':'asc')}; }
    const sortSelect=document.getElementById('choreSortSelect');
    if(sortSelect){
      const value=`${choreSort.key}:${choreSort.dir}`;
      if([...sortSelect.options].some(o=>o.value===value)) sortSelect.value=value;
    }
    renderChores();
  }

  function toggleChoreSelection(id, checked){
    if(checked) selectedChoreIds.add(id); else selectedChoreIds.delete(id);
    renderChores();
  }

  function updateSelectionUI(visible){
    const existing=new Set(state.chores.map(c=>c.id));
    selectedChoreIds=new Set([...selectedChoreIds].filter(id=>existing.has(id)));
    const selectedCount=selectedChoreIds.size;
    const selectedVisible=visible.filter(c=>selectedChoreIds.has(c.id)).length;
    const allVisible=visible.length>0&&selectedVisible===visible.length;
    const selectBox=document.getElementById('selectVisibleCheckbox');
    if(selectBox){selectBox.checked=allVisible;selectBox.indeterminate=selectedVisible>0&&!allVisible;}
    document.getElementById('batchBar')?.classList.toggle('hidden',selectedCount===0);
    const selectedLabel=document.getElementById('selectedChoreCount');if(selectedLabel)selectedLabel.textContent=selectedCount;
    const results=document.getElementById('choreResultsCount');if(results)results.textContent=`${visible.length} chore${visible.length===1?'':'s'} shown`;
    const allBtn=document.getElementById('selectAllFilteredBtn');
    if(allBtn){allBtn.disabled=!visible.length;allBtn.textContent=allVisible?'Deselect all shown':`Select all shown${visible.length?` (${visible.length})`:''}`;}
  }

  function nextOpenPlanForChore(chore){
    const due=nextDue(chore);
    const open=state.instances.filter(i=>i.choreId===chore.id&&!i.completed&&!i.skipped&&!i.cancelled);
    return open.find(i=>(i.originalDue||planDateOf(i))===due) || null;
  }

  function choreNextMarkup(chore){
    const due=nextDue(chore);
    const plan=nextOpenPlanForChore(chore);
    const word=routineDateWord(chore);
    if(!plan)return `<span>${esc(word)} ${esc(relativeDate(due).toLowerCase())}</span>`;
    const planned=planDateOf(plan);
    const planText=relativeDate(planned);
    const dueText=relativeDate(plan.originalDue||due);
    return `<div class="chore-next-stack"><strong>${plan.pinned?'📌 ':''}Planned ${esc(planText.toLowerCase())}</strong><span>${planned===(plan.originalDue||due)?`${word} same day`:`${word} ${esc(dueText.toLowerCase())}`}</span></div>`;
  }

  function effortSettingMarkup(chore){
    const setting=chore?.effort||'auto';
    if(setting==='auto'){
      const effective=effortLabel(effortScoreForChore(chore));
      return `<span class="effort-badge auto">Auto <small>→ ${esc(effective)}</small></span>`;
    }
    const label={quick:'Quick',medium:'Medium',bigger:'Bigger'}[setting]||'Auto';
    return `<span class="effort-badge ${esc(setting)}">${esc(label)}</span>`;
  }

  function renderChores(){
    const filters=document.getElementById('categoryFilters'); filters.innerHTML='';
    ['All',...CATEGORIES].forEach(cat=>{const b=document.createElement('button');b.className='chip'+(activeCategory===cat?' active':'');b.textContent=cat;b.addEventListener('click',()=>{activeCategory=cat;renderChores();});filters.appendChild(b);});

    const tagFilter=document.getElementById('tagFilter');
    if(tagFilter){
      const tags=allChoreTags();
      tagFilter.innerHTML='<option value="all">All tags</option>'+tags.map(t=>`<option value="${esc(tagKey(t))}">${esc(t)}</option>`).join('');
      if(tags.some(t=>tagKey(t)===tagKey(choreFilters.tag))) tagFilter.value=tagKey(choreFilters.tag); else {choreFilters.tag='all';tagFilter.value='all';}
    }
    const imp=document.getElementById('importanceFilter');if(imp)imp.value=choreFilters.importance;
    const effortFilter=document.getElementById('effortFilter');if(effortFilter)effortFilter.value=choreFilters.effort;
    const status=document.getElementById('dueStatusFilter');if(status)status.value=choreFilters.status;
    const sortSelect=document.getElementById('choreSortSelect');
    if(sortSelect){const v=`${choreSort.key}:${choreSort.dir}`;if([...sortSelect.options].some(o=>o.value===v))sortSelect.value=v;}

    document.querySelectorAll('.sort-head').forEach(btn=>{
      const active=btn.dataset.sort===choreSort.key;
      btn.classList.toggle('active',active);
      const ind=btn.querySelector('.sort-indicator');if(ind)ind.textContent=active?(choreSort.dir==='asc'?'↑':'↓'):'';
    });

    const chores=filteredSortedChores();
    const body=document.getElementById('choreTableBody');body.innerHTML='';
    const mobile=document.getElementById('choreCardsMobile');mobile.innerHTML='';
    if(!chores.length){
      body.innerHTML='<tr><td colspan="9"><div class="table-empty">No chores match these filters.</div></td></tr>';
      mobile.innerHTML='<div class="empty-state compact-empty"><h3>No matching chores</h3><p>Try clearing a filter or search.</p></div>';
    }
    chores.forEach(c=>{
      const checked=selectedChoreIds.has(c.id);
      const tags=tagMarkup(c.tags);
      const tr=document.createElement('tr');tr.classList.toggle('selected-row',checked);
      tr.innerHTML=`<td class="select-col"><input class="chore-select" type="checkbox" ${checked?'checked':''} aria-label="Select ${esc(c.name)}" /></td><td class="chore-title-cell"><strong>${esc(c.name)}</strong><span>${esc(c.areas||'')}</span>${tags?`<div class="tag-row">${tags}</div>`:''}</td><td>${esc(c.category)}</td><td>${esc(recurrenceText(c))}</td><td><span class="badge ${c.importance}">${importanceLabel[c.importance]}</span></td><td>${effortSettingMarkup(c)}</td><td>${relativeDate(c.lastCompleted)}</td><td>${choreNextMarkup(c)}</td><td class="table-actions"><button class="text-btn edit-chore">Edit</button><button class="text-btn danger delete-chore">Delete</button></td>`;
      tr.querySelector('.chore-select').addEventListener('change',e=>toggleChoreSelection(c.id,e.target.checked));
      tr.querySelector('.edit-chore').addEventListener('click',()=>openChore(c.id));
      tr.querySelector('.delete-chore').addEventListener('click',()=>deleteChore(c.id)); body.appendChild(tr);

      const card=document.createElement('div'); card.className='chore-mobile-card'+(checked?' selected-row':'');
      card.innerHTML=`<div class="chore-mobile-top"><div class="mobile-select-title"><input class="chore-select" type="checkbox" ${checked?'checked':''} aria-label="Select ${esc(c.name)}" /><div><div class="chore-mobile-title">${CATEGORY_EMOJI[c.category]} ${esc(c.name)}</div><div class="chore-mobile-meta"><span class="badge">${esc(c.category)}</span><span class="badge ${c.importance}">${importanceLabel[c.importance]}</span>${effortSettingMarkup(c)}</div>${tags?`<div class="tag-row">${tags}</div>`:''}</div></div><button class="text-btn edit-chore">Edit</button></div><div class="chore-mobile-dates"><div>Last: ${relativeDate(c.lastCompleted)}</div><div>${choreNextMarkup(c)}</div></div>`;
      card.querySelector('.chore-select').addEventListener('change',e=>toggleChoreSelection(c.id,e.target.checked));
      card.querySelector('.edit-chore').addEventListener('click',()=>openChore(c.id)); mobile.appendChild(card);
    });
    updateSelectionUI(chores);
  }

  function openBatchEdit(){
    if(!selectedChoreIds.size) return;
    const category=document.getElementById('batchCategory');
    category.innerHTML='<option value="">No change</option>'+CATEGORIES.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    category.value='';document.getElementById('batchImportance').value='';document.getElementById('batchEffort').value='';document.getElementById('batchTagMode').value='none';document.getElementById('batchTags').value='';
    document.getElementById('batchTagsLabel').classList.add('hidden');
    document.getElementById('batchEditSummary').textContent=`Editing ${selectedChoreIds.size} selected chore${selectedChoreIds.size===1?'':'s'}. Only chosen fields will change.`;
    document.getElementById('batchEditDialog').showModal();
  }

  function applyBatchEdit(){
    const ids=new Set(selectedChoreIds);if(!ids.size)return;
    const category=document.getElementById('batchCategory').value;
    const importance=document.getElementById('batchImportance').value;
    const effort=document.getElementById('batchEffort').value;
    const tagMode=document.getElementById('batchTagMode').value;
    const tags=normalizeTags(document.getElementById('batchTags').value);
    if(!category&&!importance&&!effort&&tagMode==='none'){toast('Choose something to change');return;}
    state.chores.forEach(c=>{
      if(!ids.has(c.id))return;
      if(category)c.category=category;
      if(importance)c.importance=importance;
      if(effort)c.effort=effort;
      const current=normalizeTags(c.tags);
      if(tagMode==='replace')c.tags=tags;
      if(tagMode==='clear')c.tags=[];
      if(tagMode==='add')c.tags=normalizeTags([...current,...tags]);
      if(tagMode==='remove'){const remove=new Set(tags.map(tagKey));c.tags=current.filter(t=>!remove.has(tagKey(t)));}
      state.instances.filter(i=>i.choreId===c.id&&!i.completed).forEach(i=>{
        i.category=c.category;i.importance=c.importance;
      });
    });
    const count=ids.size;selectedChoreIds.clear();
    saveState(`${count} chore${count===1?'':'s'} updated`);document.getElementById('batchEditDialog').close();renderAll();
  }

  function batchDeleteSelected(){
    const ids=new Set(selectedChoreIds);const count=ids.size;if(!count)return;
    if(!confirm(`Delete ${count} selected chore${count===1?'':'s'}? Their completion history will stay in History.`))return;
    state.chores=state.chores.filter(c=>!ids.has(c.id));
    state.instances=state.instances.filter(i=>!ids.has(i.choreId)||i.completed);
    selectedChoreIds.clear();saveState(`${count} chore${count===1?'':'s'} deleted`);renderAll();
  }

  function openHistoryActions(historyId,anchor=null,point=null){
    const h=state.history.find(x=>x.id===historyId);if(!h)return;
    const i=h.instanceId?instanceById(h.instanceId):null;
    if(i){openPlannerQuickMenu(i.id,anchor,point);return;}
    const chore=h.choreId?choreById(h.choreId):null;
    if(chore){openChore(chore.id);return;}
    toast('This history record belongs to a chore that no longer exists.');
  }

  function renderHistory(){
    const list=document.getElementById('historyList');list.innerHTML='';
    const stamp=h=>h.completedAt||h.skippedAt||'';
    const rows=state.history.slice().sort((a,b)=>stamp(b).localeCompare(stamp(a)));
    if(!rows.length){list.innerHTML='<div class="empty-state"><div class="empty-illustration">✓</div><h3>No history yet</h3><p>Completed and intentionally skipped chore cycles will show up here.</p></div>';return;}
    rows.forEach(h=>{
      const skipped=h.action==='skipped'||(!h.completedAt&&h.skippedAt);
      const d=new Date(stamp(h));
      const timeLine=!skipped&&h.completedTimeKnown===false?'':`<br>${d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}`;
      const row=document.createElement('div');row.className='history-row';row.dataset.historyId=h.id;
      const canEdit=Boolean((h.instanceId&&instanceById(h.instanceId))||(h.choreId&&choreById(h.choreId)));
      row.innerHTML=`<div class="history-date">${d.toLocaleDateString(undefined,{month:'short',day:'numeric'})}${timeLine}</div><div class="history-name">${CATEGORY_EMOJI[h.category]||'✓'} ${esc(h.name)}${skipped?' <span class="badge skipped">Skipped cycle</span>':''}${!skipped&&h.completedTimeKnown===false?' <span class="badge">Logged later</span>':''}</div><div class="history-actions"><span class="history-status">${skipped?'Intentional':'Completed'}</span>${canEdit?'<button type="button" class="history-edit-btn">Edit</button>':''}</div>`;
      const edit=row.querySelector('.history-edit-btn');
      if(edit)edit.addEventListener('click',e=>{e.stopPropagation();openHistoryActions(h.id,edit);});
      if(canEdit){
        row.addEventListener('contextmenu',e=>{e.preventDefault();openHistoryActions(h.id,null,{x:e.clientX,y:e.clientY});});
        addPlannerLongPress(row,()=>openHistoryActions(h.id,row));
      }
      list.appendChild(row);
    });
  }

  function renderSettings(){
    document.getElementById('graceEssential').value=state.settings.grace.essential;document.getElementById('graceRegular').value=state.settings.grace.regular;document.getElementById('graceLow').value=state.settings.grace.low;
    document.getElementById('supabaseUrl').value=state.settings.supabaseUrl||'';document.getElementById('supabaseKey').value=state.settings.supabaseKey||'';document.getElementById('syncId').value=state.settings.syncId||'mak-household';
    const deviceName=document.getElementById('deviceName');if(deviceName)deviceName.value=loadDeviceMeta().name;
    const autoSync=document.getElementById('autoSyncEnabled');if(autoSync)autoSync.checked=state.settings.autoSync!==false;
    document.getElementById('syncDot').classList.toggle('connected',!!(state.settings.supabaseUrl&&state.settings.supabaseKey));
    const cloudStatus=document.getElementById('cloudSyncStatus');if(cloudStatus)cloudStatus.textContent=cloudStatusText;
    refreshSyncIndicators();
    const defaultStatus=document.getElementById('customDefaultStatus');
    if(defaultStatus){
      if(state.customDefault?.savedAt){const d=new Date(state.customDefault.savedAt);defaultStatus.textContent=`Custom default saved ${d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})} • ${state.customDefault.chores.length} chores`;}
      else defaultStatus.textContent='Using the built-in chore list as the reset default.';
    }
  }

  function renderPeopleSelects(){
    // v2.4 keeps this initializer name for compatibility, but the app no longer
    // assigns chores to people. Only static category choices need populating.
    const catOpts=CATEGORIES.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    ['choreCategory','oneOffCategory'].forEach(id=>{const el=document.getElementById(id);if(el&&!el.options.length)el.innerHTML=catOpts;});
  }

  function setRecurrenceFields(type){
    const chosen=type||document.getElementById('recurrenceType').value||'interval';
    ['intervalRecurrenceFields','weeklyRecurrenceFields','monthlyDayRecurrenceFields','monthlyWeekdayRecurrenceFields'].forEach(id=>document.getElementById(id)?.classList.add('hidden'));
    const map={interval:'intervalRecurrenceFields',weekly:'weeklyRecurrenceFields','monthly-day':'monthlyDayRecurrenceFields','monthly-weekday':'monthlyWeekdayRecurrenceFields'};
    document.getElementById(map[chosen])?.classList.remove('hidden');
    const behavior=document.getElementById('scheduleBehavior');
    if(behavior){
      if(chosen!=='interval'){if(!behavior.disabled)behavior.dataset.intervalValue=behavior.value||'completion';behavior.value='fixed';behavior.disabled=true;}
      else {behavior.disabled=false;behavior.value=behavior.dataset.intervalValue||behavior.value||'completion';}
    }
    const behaviorField=document.getElementById('scheduleBehaviorField');
    if(behaviorField)behaviorField.classList.toggle('hidden',chosen!=='interval');
    const help=document.getElementById('scheduleBehaviorHelp');
    if(help)help.textContent='Choose whether the interval restarts when you complete it.';
    updateBehaviorSummary();
  }

  function updateBehaviorSummary(){
    const summary=document.getElementById('behaviorSummary');if(!summary)return;
    const grace=document.getElementById('choreGrace')?.value;
    const meaning=document.getElementById('choreDateMeaning')?.value||'target';
    const type=document.getElementById('recurrenceType')?.value||'interval';
    const behavior=document.getElementById('scheduleBehavior')?.value||'completion';
    const parts=[grace!==''?`${grace}d grace`:'Default grace',meaning==='fixed'?'Fixed date':'Flexible target'];
    if(type==='interval'&&behavior!=='completion')parts.push(behavior==='fixed'?'Original rhythm':'Ask after completion');
    summary.textContent=parts.join(' · ');
  }

  function openChore(id=null){
    const d=document.getElementById('choreDialog'), c=id?choreById(id):null;
    document.getElementById('choreModalKicker').textContent=c?'EDIT ROUTINE':'NEW ROUTINE';document.getElementById('choreModalTitle').textContent=c?'Edit chore':'Add chore';
    byId('upkeepTracking').value=c?.upkeepTracking||'auto';byId('upkeepActive').checked=c?.active!==false;document.getElementById('choreId').value=c?.id||'';document.getElementById('choreName').value=c?.name||'';document.getElementById('choreCategory').value=c?.category||'Cleaning';
    const type=c?.recurrenceType||'interval';document.getElementById('recurrenceType').value=type;
    document.getElementById('recurrenceValue').value=c?.recurrenceValue||7;document.getElementById('recurrenceUnit').value=c?.recurrenceUnit||'days';
    document.getElementById('weeklyInterval').value=type==='weekly'?(c?.recurrenceValue||1):1;document.getElementById('weeklyDay').value=String(c?.weekday??0);
    document.getElementById('monthlyDayInterval').value=type==='monthly-day'?(c?.recurrenceValue||1):1;document.getElementById('monthDay').value=c?.monthDay||1;
    document.getElementById('monthlyWeekdayInterval').value=type==='monthly-weekday'?(c?.recurrenceValue||1):1;document.getElementById('monthOrdinal').value=String(c?.monthOrdinal??'1');document.getElementById('monthWeekday').value=String(c?.monthWeekday??0);
    document.getElementById('choreImportance').value=c?.importance||'regular';document.getElementById('choreEffort').value=c?.effort||'auto';document.getElementById('choreGrace').value=c?.graceOverride??'';const behavior=document.getElementById('scheduleBehavior');behavior.value=type==='interval'?(c?effectiveScheduleBehavior(c):'completion'):'fixed';behavior.dataset.intervalValue=type==='interval'?(c?effectiveScheduleBehavior(c):'completion'):'completion';document.getElementById('choreDateMeaning').value=c?.dateMeaning||(((type==='interval')&&(c?.scheduleBehavior==='fixed'))?'fixed':'target');document.getElementById('lastCompleted').value=c?upkeepLatest(c)||'':'';document.getElementById('lastCompleted').max=toISO(today());
    const startDate=c?.startDate||toISO(today());document.getElementById('startDate').value=startDate;
    const nextInput=document.getElementById('nextDueDate');const shownNext=c?upkeepTarget(c,upkeepLatest(c)):startDate;nextInput.value=shownNext;nextInput.dataset.natural=c?upkeepTarget({...c,nextDueOverride:null},upkeepLatest(c)):startDate;nextInput.dataset.hadOverride=c?.nextDueOverride?'1':'0';nextInput.dataset.userEdited='0';
    document.getElementById('choreTags').value=normalizeTags(c?.tags).join(', ');document.getElementById('choreAreas').value=c?.areas||'';
    document.getElementById('behaviorDetails').open=false;
    document.getElementById('advancedScheduleDetails').open=false;
    document.querySelector('.optional-details')?.removeAttribute('open');
    byId('deleteUpkeepChore').classList.toggle('hidden',!c);setRecurrenceFields(type);updateBehaviorSummary();d.showModal();
  }

  function recurrenceDataFromForm(){
    const type=document.getElementById('recurrenceType').value;
    if(type==='weekly')return {recurrenceType:type,recurrenceValue:Math.max(1,Number(document.getElementById('weeklyInterval').value)||1),recurrenceUnit:'weeks',weekday:Number(document.getElementById('weeklyDay').value)};
    if(type==='monthly-day')return {recurrenceType:type,recurrenceValue:Math.max(1,Number(document.getElementById('monthlyDayInterval').value)||1),recurrenceUnit:'months',monthDay:Math.min(31,Math.max(1,Number(document.getElementById('monthDay').value)||1))};
    if(type==='monthly-weekday')return {recurrenceType:type,recurrenceValue:Math.max(1,Number(document.getElementById('monthlyWeekdayInterval').value)||1),recurrenceUnit:'months',monthOrdinal:document.getElementById('monthOrdinal').value,monthWeekday:Number(document.getElementById('monthWeekday').value)};
    return {recurrenceType:'interval',recurrenceValue:Math.max(1,Number(document.getElementById('recurrenceValue').value)||1),recurrenceUnit:document.getElementById('recurrenceUnit').value};
  }

  function recurrenceDraftFromForm(existing=null){
    return {...(existing||{}),...recurrenceDataFromForm(),startDate:document.getElementById('startDate').value||toISO(today()),lastCompleted:document.getElementById('lastCompleted').value||null,nextDueOverride:null,scheduleBehavior:document.getElementById('recurrenceType').value==='interval'?document.getElementById('scheduleBehavior').value:'fixed'};
  }
  function refreshNextDuePreview(force=false){
    const input=document.getElementById('nextDueDate');if(!input)return;
    if(!force&&(input.dataset.userEdited==='1'||input.dataset.hadOverride==='1'))return;
    const id=document.getElementById('choreId').value;const existing=id?choreById(id):null;
    input.value=upkeepTarget(recurrenceDraftFromForm(existing));
  }
  function handleScheduleBasisChange(){
    const input=document.getElementById('nextDueDate');
    // Preserve a Next due date only when the user explicitly edits that field in
    // this session. An older override should not survive a changed recurrence,
    // Start date, completion seed, or behavior and silently override the new plan.
    if(input&&input.dataset.userEdited!=='1'){
      input.dataset.hadOverride='0';
      refreshNextDuePreview(true);
    }
    updateBehaviorSummary();
  }

  function scheduleSignature(c){
    return JSON.stringify({recurrenceType:c.recurrenceType||'interval',recurrenceValue:Number(c.recurrenceValue)||1,recurrenceUnit:c.recurrenceUnit,weekday:c.weekday,monthDay:c.monthDay,monthOrdinal:String(c.monthOrdinal??''),monthWeekday:c.monthWeekday,startDate:c.startDate,nextDueOverride:c.nextDueOverride,scheduleBehavior:c.scheduleBehavior,lastCompleted:c.lastCompleted});
  }

  function saveChoreFromForm(){
    const id=document.getElementById('choreId').value;
    const existing=id?choreById(id):null;
    const recurrence=recurrenceDataFromForm();
    const startDate=document.getElementById('startDate').value||toISO(today());
    const requestedNext=document.getElementById('nextDueDate').value||startDate;
    const beforeSignature=existing?scheduleSignature(existing):null;
    const submittedLastCompleted=document.getElementById('lastCompleted').value||null;
    const submittedLastDueSatisfied=submittedLastCompleted===(existing?.lastCompleted||null)?(existing?.lastDueSatisfied||null):submittedLastCompleted;
    const data={
      id:id||uid('chore'),name:document.getElementById('choreName').value.trim(),category:document.getElementById('choreCategory').value,
      assignee:'either',...recurrence,
      importance:document.getElementById('choreImportance').value,effort:document.getElementById('choreEffort').value||'auto',graceOverride:document.getElementById('choreGrace').value===''?null:Number(document.getElementById('choreGrace').value),scheduleBehavior:recurrence.recurrenceType==='interval'?document.getElementById('scheduleBehavior').value:'fixed',dateMeaning:document.getElementById('choreDateMeaning').value||'target',
      lastCompleted:submittedLastCompleted,lastDueSatisfied:submittedLastDueSatisfied,tags:normalizeTags(document.getElementById('choreTags').value),areas:document.getElementById('choreAreas').value.trim(),active:byId('upkeepActive').checked,upkeepTracking:byId('upkeepTracking').value,
      startDate,nextDueOverride:null,anchorDate:startDate,createdAt:existing?.createdAt||new Date().toISOString()
    };
    if(!data.name)return;
    // Work out the natural date using the edited recurrence. If the entered Next due differs, store a one-cycle override.
    const natural=upkeepTarget(data);const nextInput=document.getElementById('nextDueDate');
    const keepOrCreateOverride=nextInput.dataset.userEdited==='1'||nextInput.dataset.hadOverride==='1';
    data.nextDueOverride=keepOrCreateOverride&&requestedNext&&requestedNext!==natural?requestedNext:null;
    if(existing)Object.assign(existing,data);else state.chores.push(data);
    const target=existing||data;
    const scheduleChanged=!existing||beforeSignature!==scheduleSignature(target);
    saveState(existing?'Chore updated':'Chore added');
    document.getElementById('choreDialog').close();renderAll();
  }

  function deleteChore(id){
    const c=choreById(id); if(!c) return;
    if(!confirm(`Delete “${c.name}”? Its completion history will stay in History.`)) return;
    state.chores=state.chores.filter(x=>x.id!==id);state.instances=state.instances.filter(i=>i.choreId!==id||i.completed);selectedChoreIds.delete(id);
    saveState('Chore deleted');renderAll();
  }

  function setCompletionDatePickerVisible(show){
    const label=document.getElementById('completedDateLabel');
    const input=document.getElementById('completedDate');
    const toggle=document.getElementById('toggleCompletionDateBtn');
    const confirm=document.getElementById('confirmCompleteBtn');
    label.classList.toggle('hidden',!show);
    if(!show)input.value=toISO(today());
    toggle.textContent=show?'Use today instead':'Choose a different date';
    confirm.textContent=show?'Mark done ✓':'Done today ✓';
  }

  function openComplete(id,chooseDate=false){
    const i=instanceById(id);if(!i)return;
    const form=document.getElementById('completeForm');form.dataset.mode='complete';
    document.getElementById('completeKicker').textContent='MARK COMPLETE';
    document.getElementById('completeEditHelp').classList.add('hidden');
    document.getElementById('toggleCompletionDateBtn').classList.remove('hidden');
    document.getElementById('completeInstanceId').value=id;document.getElementById('completeTaskName').textContent=i.name;
    const completedDate=document.getElementById('completedDate');
    const planned=planDateOf(i);
    const suggested=chooseDate&&planned&&planned<=toISO(today())?planned:toISO(today());
    completedDate.value=suggested;completedDate.max=toISO(today());
    setCompletionDatePickerVisible(Boolean(chooseDate));
    if(chooseDate)completedDate.value=suggested;
    const chore=choreById(i.choreId);document.getElementById('completionScheduleChoice').classList.toggle('hidden',!chore||chore.scheduleBehavior!=='ask');
    document.getElementById('completeDialog').showModal();
  }

  function openEditCompletion(id){
    const i=instanceById(id);if(!i||!i.completed)return;
    const form=document.getElementById('completeForm');form.dataset.mode='edit';
    document.getElementById('completeKicker').textContent='EDIT COMPLETION';
    document.getElementById('completeEditHelp').classList.remove('hidden');
    document.getElementById('toggleCompletionDateBtn').classList.add('hidden');
    document.getElementById('completeInstanceId').value=id;document.getElementById('completeTaskName').textContent=i.name;
    const completedDate=document.getElementById('completedDate');completedDate.value=completionDateOf(i)||toISO(today());completedDate.max=toISO(today());
    document.getElementById('completedDateLabel').classList.remove('hidden');
    document.getElementById('completionScheduleChoice').classList.add('hidden');
    document.getElementById('confirmCompleteBtn').textContent='Save correction';
    document.getElementById('completeDialog').showModal();
  }

  function openMove(id){
    const i=instanceById(id); if(!i)return;
    const chore=choreById(i.choreId);
    document.getElementById('moveInstanceId').value=id;
    document.getElementById('moveTaskName').textContent=i.name;
    document.getElementById('moveDueHint').textContent=i.originalDue?`Routine ${routineDateWord(chore,true)}: ${formatLong(i.originalDue)}`:'One-off chore';
    document.getElementById('moveDate').value=planDateOf(i);
    document.getElementById('pinPlanDate').checked=Boolean(i.pinned);
    const skipBtn=document.getElementById('skipOccurrenceBtn');skipBtn.classList.remove('hidden');
    document.getElementById('moveSkipHelp').classList.remove('hidden');
    document.getElementById('moveDialog').showModal();
  }

  function openForecastMove(choreId,dueDate){
    const chore=choreById(choreId);if(!chore)return;
    document.getElementById('moveInstanceId').value=forecastMoveKey(choreId,dueDate);
    document.getElementById('moveTaskName').textContent=chore.name;
    document.getElementById('moveDueHint').textContent=`Routine ${routineDateWord(chore,true)}: ${formatLong(dueDate)}`;
    document.getElementById('moveDate').value=dueDate;
    document.getElementById('pinPlanDate').checked=false;
    document.getElementById('skipOccurrenceBtn').classList.add('hidden');
    document.getElementById('moveSkipHelp').classList.add('hidden');
    document.getElementById('moveDialog').showModal();
  }

  function addOneOff(){
    const name=document.getElementById('oneOffName').value.trim();if(!name)return;
    const date=document.getElementById('oneOffDate').value;
    state.instances.push({id:uid('inst'),choreId:null,name,category:document.getElementById('oneOffCategory').value,importance:'regular',effort:document.getElementById('oneOffEffort').value||'medium',originalDue:date,scheduledDate:date,plannedDate:date,assignedTo:'either',completed:false,oneOff:true,manualPlan:true,pinned:false,createdAt:new Date().toISOString()});
    saveState('One-off chore added');document.getElementById('oneOffDialog').close();document.getElementById('oneOffForm').reset();renderAll();
  }

  function effortScoreForChore(chore){
    if(!chore)return 2;
    if(chore.effort==='quick')return 1;
    if(chore.effort==='medium')return 2;
    if(chore.effort==='bigger')return 3;
    const tags=normalizeTags(chore.tags).map(tagKey);
    const name=String(chore.name||'').toLowerCase();
    if(tags.some(t=>['quick','easy','small win','small-win','5 min','5-minute'].includes(t)))return 1;
    if(/water bottle|empty trash|trashes|kitty litter|litter|wipe surface|dust/.test(name))return 1;
    if(chore.category==='Deep Clean'||/bedding|curtain|under the bed|kennel|closet|pc|windows|mini fridge/.test(name))return 3;
    if(/kitchen|vacuum|laundry|water bowl/.test(name))return 2;
    return 2;
  }

  function effortLabel(score){return score<=1?'Quick':score>=3?'Bigger':'Medium';}
  function isSmallWinChore(chore){return effortScoreForChore(chore)===1;}

  function capacityPriority(i,mode){
    const chore=choreById(i.choreId)||i;
    const status=statusForInstance(i);
    const age=Math.max(0,daysBetween(planDateOf(i)||i.originalDue||toISO(today()),toISO(today())));
    let score=i.importance==='essential'?100:i.importance==='regular'?55:20;
    if(status==='overdue')score+=28;else if(status==='grace')score+=16;
    score+=Math.min(24,age*4);
    if(i.pinned)score+=18;
    if(isSmallWinChore(chore))score+=mode==='bare'?32:mode==='light'?18:8;
    return score;
  }

  function suggestedRecoveryDate(i,provisionalLoads={}){
    const start=toISO(today());
    const chore=choreById(i.choreId);
    const existingLoads={};
    state.instances.filter(x=>!isTerminalInstance(x)&&x.id!==i.id&&planDateOf(x)>start).forEach(x=>{
      const d=planDateOf(x);existingLoads[d]=(existingLoads[d]||0)+1;
    });
    const graceEnd=i.originalDue&&chore?toISO(addDays(parseISO(i.originalDue),getGrace(chore))):null;
    let best=null,bestPenalty=Infinity;
    for(let offset=1;offset<=7;offset++){
      const date=toISO(addDays(today(),offset));
      const load=(existingLoads[date]||0)+(provisionalLoads[date]||0);
      let penalty=load*12+offset;
      if(graceEnd&&date<=graceEnd)penalty-=5;
      if(chore&&routineDateWord(chore,true)==='due'&&i.originalDue&&date>i.originalDue)penalty+=2;
      if(penalty<bestPenalty){bestPenalty=penalty;best=date;}
    }
    provisionalLoads[best]=(provisionalLoads[best]||0)+1;
    return best;
  }

  function buildCapacityDraft(mode=capacityMode){
    const t=toISO(today());
    const open=todayOpenInstances();
    const draft=open.map(i=>({instance:i,action:null,date:null,smallWin:false,reason:''}));
    const candidates=draft.sort((a,b)=>capacityPriority(b.instance,mode)-capacityPriority(a.instance,mode));

    const maxTasks=mode==='bare'?2:mode==='light'?4:5;
    const maxEffort=mode==='bare'?3:mode==='light'?6:9;
    let usedTasks=0,usedEffort=0;
    const kept=[];
    candidates.forEach(x=>{
      const effort=effortScoreForChore(choreById(x.instance.choreId));
      const canKeep=usedTasks<maxTasks && (usedEffort+effort<=maxEffort || (x.instance.importance==='essential'&&usedTasks===0));
      if(canKeep){x.action='keep';kept.push(x);usedTasks++;usedEffort+=effort;}
    });

    // On a low-capacity day, deliberately preserve at least one genuinely small
    // win when possible. It can be the only thing that makes starting feel doable.
    if(mode!=='catchup'&&!kept.some(x=>isSmallWinChore(choreById(x.instance.choreId)))){
      const quick=candidates.find(x=>x.action!=='keep'&&isSmallWinChore(choreById(x.instance.choreId)));
      if(quick){
        const replace=kept.slice().reverse().find(x=>x.instance.importance!=='essential'&&!x.instance.pinned);
        if(replace){replace.action=null;kept.splice(kept.indexOf(replace),1);}
        if(kept.length<maxTasks){quick.action='keep';kept.push(quick);}
      }
    }
    const small=kept.slice().sort((a,b)=>effortScoreForChore(choreById(a.instance.choreId))-effortScoreForChore(choreById(b.instance.choreId)))[0];
    if(small&&isSmallWinChore(choreById(small.instance.choreId))){small.smallWin=true;small.reason='Small win — intentionally chosen because starting small still counts.';}

    const provisionalLoads={};
    candidates.filter(x=>!x.action).forEach(x=>{
      const i=x.instance,chore=choreById(i.choreId);
      if(i.pinned){x.action='keep';x.reason='Pinned plan — kept unless you choose otherwise.';return;}
      if(i.importance==='essential'){
        x.action='move';x.reason='Essential chores are moved, never auto-skipped.';
      }else if(mode==='bare'){
        const shortCycle=chore&&recurrenceDays(chore)<=10;
        if(i.importance==='low'||(i.importance==='regular'&&shortCycle)){x.action='skip';x.reason='Suggested skip — this cycle can go without pretending it was completed.';}
        else {x.action='move';x.reason='Moved to protect today’s limited capacity.';}
      }else if(mode==='light'){
        if(i.importance==='low'&&planDateOf(i)<t){x.action='skip';x.reason='Low-stakes missed cycle — safe candidate to let go.';}
        else {x.action='move';x.reason='Spread out so today stays light.';}
      }else{
        x.action='move';x.reason='Catch-up mode keeps the chore but redistributes it.';
      }
      if(x.action==='move')x.date=suggestedRecoveryDate(i,provisionalLoads);
    });
    kept.forEach(x=>{if(!x.reason)x.reason='Kept as one of today’s most useful household tasks.';});
    return draft;
  }

  function updateCapacitySummary(){
    const el=document.getElementById('capacityPlanSummary');if(!el)return;
    const counts={keep:0,move:0,skip:0};capacityDraft.forEach(x=>counts[x.action]=(counts[x.action]||0)+1);
    const small=capacityDraft.find(x=>x.smallWin&&x.action==='keep');
    el.innerHTML=`<strong>${counts.keep} in today’s plan</strong> • ${counts.move} move • ${counts.skip} skip this cycle${small?`<br>✨ Small win: <strong>${esc(small.instance.name)}</strong>`:''}`;
  }

  function renderCapacityPlan(){
    capacityDraft=buildCapacityDraft(capacityMode);
    const actionOrder={keep:0,move:1,skip:2};
    capacityDraft.sort((a,b)=>(actionOrder[a.action]??9)-(actionOrder[b.action]??9)||Number(b.smallWin)-Number(a.smallWin)||capacityPriority(b.instance,capacityMode)-capacityPriority(a.instance,capacityMode));
    const wrap=document.getElementById('capacityPlanList');wrap.innerHTML='';
    if(!capacityDraft.length){
      wrap.innerHTML='<div class="empty-state compact-empty"><h3>Nothing needs rescuing.</h3><p>There is no backlog asking for a recovery plan today.</p></div>';
      document.getElementById('applyCapacityPlanBtn').disabled=true;updateCapacitySummary();return;
    }
    document.getElementById('applyCapacityPlanBtn').disabled=false;
    let lastSuggestedAction=null;
    capacityDraft.forEach(item=>{
      if(item.action!==lastSuggestedAction){
        lastSuggestedAction=item.action;
        const group=document.createElement('div');group.className='capacity-group-label';group.textContent=item.action==='keep'?'KEEP TODAY':item.action==='move'?'MOVE':'SKIP THIS CYCLE';wrap.appendChild(group);
      }
      const i=item.instance,chore=choreById(i.choreId)||i,effort=effortScoreForChore(chore);
      const row=document.createElement('div');row.className=`capacity-row${item.smallWin?' small-win':''}`;row.dataset.instanceId=i.id;
      const word=instanceRoutineWord(i);
      const timing=i.originalDue?`${word} ${formatShort(i.originalDue)}`:`Planned ${formatShort(planDateOf(i))}`;
      row.innerHTML=`<div class="capacity-row-main"><div class="capacity-row-name">${CATEGORY_EMOJI[i.category]||'•'} ${esc(i.name)}</div><div class="capacity-row-meta">${esc(effortLabel(effort))} effort • ${esc(timing)}${item.smallWin?' • <span class="small-win-label">✨ small win</span>':''}<br>${esc(item.reason)}</div></div><div class="capacity-row-controls"><select aria-label="Recovery action for ${esc(i.name)}"><option value="keep">Keep today</option><option value="move">Move</option><option value="skip">Skip this cycle</option></select><input type="date" aria-label="New date for ${esc(i.name)}" /></div>`;
      const select=row.querySelector('select'),date=row.querySelector('input');select.value=item.action;date.value=item.date||toISO(addDays(today(),1));date.classList.toggle('hidden-date',item.action!=='move');
      select.addEventListener('change',()=>{item.action=select.value;if(item.action==='move'&&!item.date)item.date=date.value||toISO(addDays(today(),1));date.classList.toggle('hidden-date',item.action!=='move');updateCapacitySummary();});
      date.addEventListener('change',()=>{item.date=date.value;});
      wrap.appendChild(row);
    });
    updateCapacitySummary();
  }

  function openCapacityMode(){
    capacityMode='bare';
    document.querySelectorAll('[data-capacity]').forEach(b=>b.classList.toggle('active',b.dataset.capacity===capacityMode));
    renderCapacityPlan();
    document.getElementById('capacityDialog').showModal();
  }

  function applyCapacityPlan(){
    const t=toISO(today());
    // Skips first so a deliberately released cycle cannot be dragged forward by
    // a later move in the same recovery plan.
    capacityDraft.filter(x=>x.action==='skip').sort((a,b)=>(a.instance.originalDue||planDateOf(a.instance)).localeCompare(b.instance.originalDue||planDateOf(b.instance))).forEach(x=>skipInstance(x.instance.id,'capacity',true));
    capacityDraft.filter(x=>x.action==='move').sort((a,b)=>(a.instance.originalDue||planDateOf(a.instance)).localeCompare(b.instance.originalDue||planDateOf(b.instance))).forEach(x=>{
      const date=x.date&&x.date>t?x.date:toISO(addDays(today(),1));
      moveInstance(x.instance.id,date,'either',Boolean(x.instance.pinned),true);
      x.instance.recoveryMoved=true;
    });
    capacityDraft.filter(x=>x.action==='keep').forEach(x=>{
      if(planDateOf(x.instance)!==t)moveInstance(x.instance.id,t,'either',Boolean(x.instance.pinned),true);
      x.instance.recoveryFocusDate=t;
    });
    saveState('Today reset to your capacity');
    document.getElementById('capacityDialog').close();
    renderAll();
    toast('Recovery plan applied — today is allowed to be lighter');
  }

  function unresolvedSkippedEnergyCandidates(){
    const byChore=new Map();
    const completionDateFromHistory=h=>h.completedDate||(h.completedAt?localDateFromTimestamp(h.completedAt):null);
    state.instances
      .filter(i=>i.choreId&&i.skipped&&!i.cancelled&&i.skipSource!=='covered-by-completion')
      .sort((a,b)=>(b.originalDue||planDateOf(b)||'').localeCompare(a.originalDue||planDateOf(a)||''))
      .forEach(i=>{
        const chore=choreById(i.choreId);if(!chore||chore.active===false||byChore.has(chore.id))return;
        const skippedDue=i.originalDue||planDateOf(i);if(!skippedDue)return;
        // A later real completion means the missed cycle is already functionally
        // behind us. This is what keeps yesterday's litter from becoming a
        // nonsensical second litter suggestion after today's litter was done.
        const laterCompletion=(chore.lastCompleted&&chore.lastCompleted>skippedDue)||
          state.instances.some(x=>x.id!==i.id&&x.choreId===chore.id&&x.completed&&!x.cancelled&&completionDateOf(x)>skippedDue)||
          state.history.some(h=>h.choreId===chore.id&&h.action!=='skipped'&&h.completedAt&&completionDateFromHistory(h)>skippedDue);
        if(laterCompletion)return;
        // Likewise, if a newer occurrence is already explicitly active/planned,
        // doing that occurrence is the useful action; don't resurrect the older
        // skipped copy as extra work.
        const laterOpen=state.instances.some(x=>x.id!==i.id&&x.choreId===chore.id&&!x.completed&&!x.skipped&&!x.cancelled&&(x.originalDue||planDateOf(x))>skippedDue);
        if(laterOpen)return;
        byChore.set(chore.id,{kind:'skipped',chore,instance:i,date:skippedDue,due:skippedDue,ageDays:Math.max(0,daysBetween(skippedDue,toISO(today())))});
      });
    return [...byChore.values()];
  }

  function energyCandidates(){
    const t=toISO(today());
    const horizon=toISO(addDays(today(),30));
    const candidates=[];

    state.instances
      .filter(i=>!isTerminalInstance(i)&&i.choreId&&planDateOf(i)>t&&planDateOf(i)<=horizon)
      .forEach(i=>{
        const chore=choreById(i.choreId);if(!chore)return;
        candidates.push({kind:'planned',chore,instance:i,date:planDateOf(i),due:i.originalDue||planDateOf(i)});
      });

    const forecasts=plannerForecastMap(toISO(addDays(today(),1)),horizon);
    forecasts.forEach(items=>items.forEach(item=>{
      const chore=choreById(item.choreId);if(!chore)return;
      candidates.push({kind:'forecast',chore,date:item.dueDate,due:item.dueDate});
    }));

    // One upcoming opportunity per routine.
    const nextByChore=new Map();
    candidates.sort((a,b)=>a.date.localeCompare(b.date)).forEach(x=>{
      if(!nextByChore.has(x.chore.id))nextByChore.set(x.chore.id,x);
    });

    // A still-unresolved skipped cycle is more useful than doing that same
    // routine early. Replace its future suggestion with the catch-up option.
    const skipped=unresolvedSkippedEnergyCandidates();
    const skippedIds=new Set(skipped.map(x=>x.chore.id));
    const future=[...nextByChore.values()].filter(x=>!skippedIds.has(x.chore.id)).map(x=>({...x,days:daysBetween(t,x.date)}));
    return [...skipped,...future];
  }

  function energyBestNextSort(a,b){
    if((a.kind==='skipped')!==(b.kind==='skipped'))return a.kind==='skipped'?-1:1;
    if(a.kind==='skipped'&&b.kind==='skipped')return a.date.localeCompare(b.date)||effortScoreForChore(a.chore)-effortScoreForChore(b.chore);
    return a.date.localeCompare(b.date);
  }

  function renderEnergySuggestions(){
    const wrap=document.getElementById('energySuggestions');wrap.innerHTML='';
    const t=toISO(today());
    let pool=energyCandidates();
    if(energyMode==='catchup') pool=pool.filter(x=>x.kind==='skipped').sort(energyBestNextSort);
    else if(energyMode==='deep') pool=pool.filter(x=>x.chore.category==='Deep Clean').sort(energyBestNextSort);
    else if(energyMode==='quick') pool=pool.filter(x=>isSmallWinChore(x.chore)).sort(energyBestNextSort);
    else if(energyMode==='future') pool=pool.filter(x=>x.kind!=='skipped').sort((a,b)=>{
      const ai=a.chore.importance==='essential'?0:a.chore.importance==='regular'?1:2;
      const bi=b.chore.importance==='essential'?0:b.chore.importance==='regular'?1:2;
      return ai-bi||a.date.localeCompare(b.date);
    });
    else pool=pool.sort(energyBestNextSort);

    pool.slice(0,3).forEach(x=>{
      const card=document.createElement('div');card.className='task-card';
      const catchup=x.kind==='skipped';
      const source=catchup?`Skipped ${relativeDate(x.date).toLowerCase()} • useful catch-up`:x.kind==='planned'?`Planned ${relativeDate(x.date).toLowerCase()}`:`Forecast ${relativeDate(x.date).toLowerCase()}`;
      card.innerHTML=`<div><div class="task-name">${CATEGORY_EMOJI[x.chore.category]} ${esc(x.chore.name)}</div><div class="task-meta"><span>${esc(source)}</span><span>•</span><span>${effortLabel(effortScoreForChore(x.chore))} effort</span><span>•</span><span>${importanceLabel[x.chore.importance]}</span></div></div><button class="secondary-btn">${catchup?'Bring back today':'Move to today'}</button>`;
      card.querySelector('button').addEventListener('click',()=>{
        if(catchup&&x.instance){
          if(!restoreSkippedInstance(x.instance.id,{silent:true,preserveCadence:true}))return;
          moveInstance(x.instance.id,t,'either',false);
        }else if(x.kind==='planned'&&x.instance){
          moveInstance(x.instance.id,t,'either',Boolean(x.instance.pinned));
        }else{
          scheduleForecast(x.chore.id,x.due,t,'either',false);
        }
        document.getElementById('energyDialog').close();
        toast(catchup?'Catch-up added for today — future dates stay put until you complete it':'Moved into today — still optional');
      });
      wrap.appendChild(card);
    });
    if(!wrap.children.length) wrap.innerHTML=energyMode==='catchup'?'<div class="empty-state"><h3>No useful skipped chores to catch up.</h3><p>Older skips that were followed by a later completion or newer active cycle stay out of the way.</p></div>':'<div class="empty-state"><h3>Nothing useful to pull forward.</h3><p>That is a perfectly good reason to stop.</p></div>';
  }

  function maxISO(...xs){return xs.filter(Boolean).sort().slice(-1)[0];}
  function minISO(...xs){return xs.filter(Boolean).sort()[0];}

  function saveSettings(options={}){
    state.settings.grace={essential:Number(document.getElementById('graceEssential').value)||0,regular:Number(document.getElementById('graceRegular').value)||0,low:Number(document.getElementById('graceLow').value)||0};
    state.settings.supabaseUrl=document.getElementById('supabaseUrl').value.trim();state.settings.supabaseKey=document.getElementById('supabaseKey').value.trim();state.settings.syncId=document.getElementById('syncId').value.trim()||'mak-household';
    const deviceName=document.getElementById('deviceName');if(deviceName)saveDeviceName(deviceName.value);
    const autoSync=document.getElementById('autoSyncEnabled');state.settings.autoSync=autoSync?autoSync.checked:true;
    saveState(options.silent?'':'Settings saved',{skipCloud:Boolean(options.skipCloud)});renderAll();
    if(!options.skipInit)initializeAutoSync(true);
  }

  function getCloudConfig(){
    const supabaseUrl=(state.settings.supabaseUrl||'').trim().replace(/\/$/,'');
    const supabaseKey=(state.settings.supabaseKey||'').trim();
    const syncId=(state.settings.syncId||'mak-household').trim();
    if(!supabaseUrl||!supabaseKey){toast('Add your Supabase URL and key first');return null;}
    return {supabaseUrl,supabaseKey,syncId};
  }

  async function cloudFetch(path, options={}){
    const cfg=getCloudConfig();if(!cfg)return null;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch(`${cfg.supabaseUrl}${path}`,{
        ...options,
        signal:controller.signal,
        headers:{
          apikey:cfg.supabaseKey,
          Accept:'application/json',
          ...(options.headers||{})
        }
      });
      let body=null;
      const text=await response.text();
      if(text){try{body=JSON.parse(text);}catch{body=text;}}
      if(!response.ok){
        const message=body?.message||body?.error_description||body?.hint||body?.details||`HTTP ${response.status}`;
        throw new Error(message);
      }
      return {body,cfg};
    }catch(error){
      const message=error?.name==='AbortError'?'Request timed out':(error?.message||'Network request failed');
      throw new Error(message);
    }finally{clearTimeout(timeout);}
  }

  async function fetchCloudRow(options={}){
    const cfg=getCloudConfig();if(!cfg)return null;
    const encoded=encodeURIComponent(cfg.syncId);
    const result=await cloudFetch(`/rest/v1/household_state?id=eq.${encoded}&select=state,updated_at&limit=1`,options);
    const row=Array.isArray(result?.body)?result.body[0]:result?.body;
    return {row,cfg};
  }

  function syncMetaForRow(row,cfg,hash){
    const info=cloudRevisionInfo(row?.state);
    return writeSyncMeta({
      lastSyncedHash:hash,
      lastCloudUpdatedAt:row?.updated_at||new Date().toISOString(),
      lastSyncedAt:new Date().toISOString(),
      lastSeenRevision:info.revision,
      lastWriterId:info.writerId,
      lastWriterName:info.writerName,
      syncId:cfg.syncId
    });
  }

  function applyCloudState(row,cfg,message='Cloud changes loaded'){
    if(!row?.state)return false;
    const creds={supabaseUrl:cfg.supabaseUrl,supabaseKey:cfg.supabaseKey,syncId:cfg.syncId};
    state=normalizeState(cloudUserState(row.state));Object.assign(state.settings,creds);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(state));
    const fp=stateFingerprint(state);
    syncMetaForRow(row,cfg,fp);
    clearCloudRetry();
    cloudSyncReady=state.settings.autoSync!==false;
    setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');
    updateSidebarSavedStatus(true);
    renderAll();
    if(message)toast(message);
    return true;
  }

  function syncRaceError(message='Cloud changed before this device could save'){
    const error=new Error(message);error.code='SYNC_RACE';return error;
  }

  async function writeCloudState(options={}){
    const cfg=getCloudConfig();if(!cfg)return null;
    const userPayload=cloudPayloadFor(state);
    const payloadHash=simpleHash(stableStringify(userPayload));
    const device=loadDeviceMeta();
    const expectedRow=options.expectedRow||null;
    const previous=cloudRevisionInfo(expectedRow?.state);
    const nextRevision=previous.revision+1;
    const updatedAt=new Date().toISOString();
    const payload={...userPayload,__sync:{revision:nextRevision,writerId:device.id,writerName:device.name,writtenAt:updatedAt}};
    let result;

    if(options.force){
      result=await cloudFetch('/rest/v1/household_state?on_conflict=id&select=id,updated_at,state',{
        method:'POST',
        keepalive:Boolean(options.keepalive),
        headers:{'Content-Type':'application/json','Prefer':'resolution=merge-duplicates,return=representation'},
        body:JSON.stringify({id:cfg.syncId,state:payload,updated_at:updatedAt})
      });
    }else if(expectedRow?.updated_at){
      const id=encodeURIComponent(cfg.syncId);
      const seenAt=encodeURIComponent(expectedRow.updated_at);
      result=await cloudFetch(`/rest/v1/household_state?id=eq.${id}&updated_at=eq.${seenAt}&select=id,updated_at,state`,{
        method:'PATCH',
        keepalive:Boolean(options.keepalive),
        headers:{'Content-Type':'application/json','Prefer':'return=representation'},
        body:JSON.stringify({state:payload,updated_at:updatedAt})
      });
      const rows=Array.isArray(result?.body)?result.body:(result?.body?[result.body]:[]);
      if(!rows.length)throw syncRaceError();
    }else{
      try{
        result=await cloudFetch('/rest/v1/household_state?select=id,updated_at,state',{
          method:'POST',
          keepalive:Boolean(options.keepalive),
          headers:{'Content-Type':'application/json','Prefer':'return=representation'},
          body:JSON.stringify({id:cfg.syncId,state:payload,updated_at:updatedAt})
        });
      }catch(error){
        if(/duplicate|unique|409/i.test(error?.message||''))throw syncRaceError();
        throw error;
      }
    }

    const row=Array.isArray(result?.body)?result.body[0]:result?.body;
    if(!row?.id)throw new Error(`Cloud backup could not be verified for “${cfg.syncId}”`);
    syncMetaForRow(row,cfg,payloadHash);
    cloudSyncReady=state.settings.autoSync!==false;
    clearCloudRetry();
    if(stateFingerprint(state)!==payloadHash){
      setCloudStatus('Newer local changes queued…','syncing');
      updateSidebarSavedStatus(false);
    }else{
      setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');
      updateSidebarSavedStatus(true);
    }
    return row;
  }

  async function pushCloud(){
    saveSettings({skipCloud:true,skipInit:true,silent:true});
    if(!getCloudConfig())return;
    cloudSyncBusy=true;clearTimeout(autoCloudTimer);setCloudStatus('Saving to cloud…','syncing');
    try{
      const {row}=await fetchCloudRow();
      await writeCloudState({expectedRow:row||null,force:true});
      toast('Cloud backup saved');
    }
    catch(error){console.error(error);setCloudStatus(`Cloud save failed • ${error.message}`,'error');toast(`Cloud backup failed: ${error.message}`);}
    finally{cloudSyncBusy=false;cloudSyncInitDone=true;schedulePendingCloudSave();}
  }

  async function pullCloud(){
    saveSettings({skipCloud:true,skipInit:true,silent:true});
    const cfg=getCloudConfig();if(!cfg)return;
    cloudSyncBusy=true;clearTimeout(autoCloudTimer);setCloudStatus('Loading cloud data…','syncing');
    try{
      const {row}=await fetchCloudRow();
      if(!row?.state){setCloudStatus('No cloud backup found','error');toast(`No cloud backup found for “${cfg.syncId}”`);return;}
      applyCloudState(row,cfg,'Cloud backup restored');
    }catch(error){console.error(error);setCloudStatus(`Cloud restore failed • ${error.message}`,'error');toast(`Cloud restore failed: ${error.message}`);}
    finally{cloudSyncBusy=false;cloudSyncInitDone=true;schedulePendingCloudSave();}
  }

  async function autoPushCloud(options={}){
    clearTimeout(autoCloudTimer);autoCloudTimer=null;
    if(state.settings.autoSync===false||!hasCloudConfig()||!cloudSyncReady)return;
    if(cloudSyncBusy){setCloudStatus('Changes queued — finishing current sync first…','syncing');return;}
    if(!hasPendingLocalChanges())return;
    cloudSyncBusy=true;setCloudStatus('Saving to cloud…','syncing');
    let race=false;
    try{
      const meta=loadSyncMeta();
      const device=loadDeviceMeta();
      const {row,cfg}=await fetchCloudRow({keepalive:Boolean(options.keepalive)});
      const localHash=stateFingerprint(state);
      if(!row?.state){await writeCloudState({expectedRow:null,keepalive:Boolean(options.keepalive)});return;}

      const cloudState=normalizeState(cloudUserState(row.state));
      const cloudHash=stateFingerprint(cloudState);
      const info=cloudRevisionInfo(row.state);

      if(cloudHash===localHash){
        syncMetaForRow(row,cfg,localHash);
        clearCloudRetry();cloudSyncReady=true;
        setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');
        updateSidebarSavedStatus(true);
        return;
      }

      if(!meta.lastSyncedHash||meta.syncId!==cfg.syncId){
        cloudSyncReady=false;
        setCloudStatus('One-time choice needed — local and cloud differ. Use Push or Pull below.','conflict');
        toast('Cloud sync needs one Push or Pull in Settings');
        return;
      }

      const localChanged=localHash!==meta.lastSyncedHash;
      const cloudChanged=cloudHash!==meta.lastSyncedHash;
      const sameWriter=Boolean(info.writerId&&info.writerId===device.id);

      if(!localChanged&&cloudChanged){applyCloudState(row,cfg,'');return;}
      if(localChanged&&!cloudChanged){await writeCloudState({expectedRow:row,keepalive:Boolean(options.keepalive)});return;}
      if(localChanged&&cloudChanged&&sameWriter){
        // This device successfully wrote an earlier snapshot, then changed again
        // before its response finished. The cloud revision proves it is our own
        // prior write, so a conditional follow-up save is safe.
        await writeCloudState({expectedRow:row,keepalive:Boolean(options.keepalive)});return;
      }
      if(localChanged&&cloudChanged){
        cloudSyncReady=false;
        setCloudStatus(`Sync paused — ${info.writerName||'another device'} changed the cloud while this device also changed locally.`,'conflict');
        toast('Sync needs attention — both copies changed');
        return;
      }

      syncMetaForRow(row,cfg,cloudHash);
      cloudSyncReady=true;clearCloudRetry();
      setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');updateSidebarSavedStatus(true);
    }catch(error){
      console.error(error);
      if(error?.code==='SYNC_RACE'){
        race=true;cloudSyncReady=true;
        setCloudStatus('Cloud changed while saving — checking the newer revision…','syncing');
      }else{
        setCloudStatus(`Auto-save failed • ${error.message}`,'error');
        scheduleCloudRetry();
      }
    }
    finally{
      cloudSyncBusy=false;
      if(race)setTimeout(()=>reconcileCloud(),120);
      else schedulePendingCloudSave();
    }
  }

  async function reconcileCloud(){
    if(cloudSyncBusy||state.settings.autoSync===false||!hasCloudConfig())return;
    cloudSyncBusy=true;setCloudStatus('Checking cloud…','syncing');
    let race=false;
    try{
      const {row,cfg}=await fetchCloudRow();
      if(!row?.state){await writeCloudState({expectedRow:null});return;}
      const meta=loadSyncMeta();
      const device=loadDeviceMeta();
      const localHash=stateFingerprint(state);
      const cloudNormalized=normalizeState(cloudUserState(row.state));
      const cloudHash=stateFingerprint(cloudNormalized);
      const info=cloudRevisionInfo(row.state);

      if(localHash===cloudHash){
        syncMetaForRow(row,cfg,localHash);
        cloudSyncReady=true;clearCloudRetry();
        setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');updateSidebarSavedStatus(true);
        return;
      }

      if(!meta.lastSyncedHash||meta.syncId!==cfg.syncId){
        cloudSyncReady=false;
        setCloudStatus('One-time choice needed — local and cloud differ. Use Push or Pull below.','conflict');
        return;
      }

      const localChanged=localHash!==meta.lastSyncedHash;
      const cloudChanged=cloudHash!==meta.lastSyncedHash;
      const sameWriter=Boolean(info.writerId&&info.writerId===device.id);

      if(!localChanged&&cloudChanged){applyCloudState(row,cfg,'');return;}
      if(localChanged&&!cloudChanged){cloudSyncReady=true;await writeCloudState({expectedRow:row});return;}
      if(localChanged&&cloudChanged&&sameWriter){cloudSyncReady=true;await writeCloudState({expectedRow:row});return;}
      if(localChanged&&cloudChanged){
        cloudSyncReady=false;
        setCloudStatus(`Sync paused — ${info.writerName||'another device'} and this device both changed independently. Choose Push or Pull once.`,'conflict');
        return;
      }

      cloudSyncReady=true;
      syncMetaForRow(row,cfg,cloudHash);
      setCloudStatus(`Synced • ${formatSyncClock(new Date())}`,'connected');updateSidebarSavedStatus(true);
    }catch(error){
      console.error(error);
      if(error?.code==='SYNC_RACE'){
        race=true;cloudSyncReady=true;setCloudStatus('A newer cloud revision arrived — checking again…','syncing');
      }else{
        setCloudStatus(`Cloud check failed • ${error.message}`,'error');scheduleCloudRetry();
      }
    }
    finally{
      cloudSyncBusy=false;cloudSyncInitDone=true;
      if(race)setTimeout(()=>reconcileCloud(),120);
      else schedulePendingCloudSave();
    }
  }

  function startCloudPolling(){
    clearInterval(cloudPollTimer);
    cloudPollTimer=setInterval(()=>{
      if(document.visibilityState!=='visible'||cloudSyncBusy||autoCloudTimer||state.settings.autoSync===false||!hasCloudConfig())return;
      reconcileCloud();
    },12000);
  }

  function flushPendingCloudOnHide(){
    if(state.settings.autoSync===false||!hasCloudConfig()||!cloudSyncReady||cloudSyncBusy||!hasPendingLocalChanges())return;
    const meta=loadSyncMeta();
    const cfg=getCloudConfig();
    if(!cfg||!meta.lastCloudUpdatedAt||meta.syncId!==cfg.syncId)return;
    const userPayload=cloudPayloadFor(state);
    const payloadHash=simpleHash(stableStringify(userPayload));
    const device=loadDeviceMeta();
    const revision=(Number(meta.lastSeenRevision)||0)+1;
    const updatedAt=new Date().toISOString();
    const payload={...userPayload,__sync:{revision,writerId:device.id,writerName:device.name,writtenAt:updatedAt}};
    const id=encodeURIComponent(cfg.syncId);
    const seenAt=encodeURIComponent(meta.lastCloudUpdatedAt);
    void cloudFetch(`/rest/v1/household_state?id=eq.${id}&updated_at=eq.${seenAt}&select=id,updated_at,state`,{
      method:'PATCH',
      keepalive:true,
      headers:{'Content-Type':'application/json','Prefer':'return=representation'},
      body:JSON.stringify({state:payload,updated_at:updatedAt})
    }).then(result=>{
      const row=Array.isArray(result?.body)?result.body[0]:result?.body;
      if(!row?.id)return;
      syncMetaForRow(row,cfg,payloadHash);
    }).catch(()=>{});
  }

  async function initializeAutoSync(force=false){
    if(cloudSyncBusy)return;
    if(state.settings.autoSync===false){cloudSyncReady=false;setCloudStatus('Automatic sync is off');return;}
    if(!hasCloudConfig()){cloudSyncReady=false;setCloudStatus('Add Supabase settings to enable automatic sync');return;}
    if(cloudSyncInitDone&&!force)return;
    await reconcileCloud();
  }

  function defaultSnapshotFromCurrent(){
    const chores=JSON.parse(JSON.stringify(state.chores)).map(c=>{
      const currentNext=upkeepTarget(c,upkeepLatest(c));
      const copy=normalizeChore(c);
      // Completion records are live history, not part of a reset template. Preserve the date currently shown as Next due.
      copy.lastCompleted=null;copy.lastDueSatisfied=null;copy.lastSkippedDue=null;copy.lastRolledDue=null;copy.lastCompletionChoice=null;copy.nextDueOverride=currentNext;
      return copy;
    });
    return {savedAt:new Date().toISOString(),chores};
  }
  function setCurrentAsDefault(){
    if(!confirm(`Use the current ${state.chores.length} chore${state.chores.length===1?'':'s'} as your reset default? Names, categories, recurrence rules, start/next dates, importance, tags and notes will be saved. Completion history will not.`))return;
    state.customDefault=defaultSnapshotFromCurrent();
    saveState('Current chore setup is now your default');renderSettings();
  }
  function resetToDefaults(){
    const hasCustom=!!state.customDefault?.chores?.length;
    const label=hasCustom?'your saved custom default':'the built-in chore list';
    if(!confirm(`Reset chores and erase completion history to ${label}? Your app and cloud settings will be kept.`))return;
    const keptSettings=JSON.parse(JSON.stringify(state.settings||{}));
    const keptDefault=state.customDefault?JSON.parse(JSON.stringify(state.customDefault)):null;
    const fresh=starter();
    if(hasCustom)fresh.chores=keptDefault.chores.map(c=>normalizeChore(JSON.parse(JSON.stringify(c))));
    fresh.settings={...fresh.settings,...keptSettings,grace:{...fresh.settings.grace,...(keptSettings.grace||{})}};
    fresh.customDefault=keptDefault;
    state=fresh;selectedChoreIds.clear();saveState(hasCustom?'Saved default restored':'Built-in defaults restored');renderAll();
  }

  function exportData(){
    const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`household-backup-${toISO(today())}.json`;a.click();URL.revokeObjectURL(url);toast('Backup exported');
  }
  async function importData(file){
    try{const obj=JSON.parse(await file.text());state=normalizeState(obj);saveState('Backup imported');renderAll();}catch(e){toast('That backup could not be read');}
  }

  function toast(msg){const el=document.getElementById('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2400);}
  function esc(v=''){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}

  function switchView(name){
    document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${name}`));
    document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
    document.getElementById('mobileMoreBtn')?.classList.toggle('active',name==='history'||name==='settings');
    if(name==='planner'&&plannerViewMode!=='month') plannerWeekStart=startOfWeek(plannerWeekStart);
    window.scrollTo({top:0,behavior:'smooth'});renderAll();
  }

  function bind(){
    document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
    document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.go)));
    byId('mobileSyncButton').addEventListener('click',()=>switchView('settings'));
    byId('upkeepCategory').innerHTML='<option value="all">All categories</option>'+CATEGORIES.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    byId('otherLogCategory').innerHTML=CATEGORIES.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    byId('addChoreBtn').onclick=()=>openChore();
    byId('deleteUpkeepChore').onclick=()=>{const id=byId('choreId').value;if(id){deleteChore(id);if(!choreById(id))byId('choreDialog').close();}};
    byId('upkeepSearch').oninput=renderUpkeepInventory;
    ['upkeepCategory','upkeepEffort','upkeepSort'].forEach(id=>byId(id).onchange=renderUpkeepInventory);
    document.querySelectorAll('[data-inventory]').forEach(b=>b.onclick=()=>{inventoryMode=b.dataset.inventory;document.querySelectorAll('[data-inventory]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});renderUpkeepInventory();});
    document.querySelectorAll('[data-history-days]').forEach(b=>b.onclick=()=>{historyDays=Number(b.dataset.historyDays);document.querySelectorAll('[data-history-days]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});renderUpkeepHistory();});
    byId('suggestCleanBtn').onclick=startUpkeepSession;
    byId('logOtherBtn').onclick=()=>{byId('otherLogName').value='';byId('otherLogDate').max=toISO(today());byId('otherLogDate').value=toISO(today());byId('otherLogDialog').showModal();};
    byId('closeOtherLog').onclick=()=>byId('otherLogDialog').close();
    byId('saveOtherLog').onclick=e=>{e.preventDefault();if(byId('otherLogForm').reportValidity()&&logUpkeep({name:byId('otherLogName').value,category:byId('otherLogCategory').value,date:byId('otherLogDate').value}))byId('otherLogDialog').close();};
    byId('saveChoreBtn').onclick=e=>{e.preventDefault();const fields={interval:['recurrenceValue'],weekly:['weeklyInterval'],'monthly-day':['monthlyDayInterval','monthDay'],'monthly-weekday':['monthlyWeekdayInterval']}[byId('recurrenceType').value]||[];if(['choreName','startDate','lastCompleted','nextDueDate','choreGrace',...fields].some(id=>!byId(id).reportValidity()))return;saveChoreFromForm();};
    byId('confirmCompleteBtn').onclick=e=>{
      e.preventDefault();const f=byId('completeForm'),date=byId('completedDate').value;
      if(f.dataset.mode==='upkeep-edit'?editUpkeepHistory(f.dataset.historyId,date):logUpkeep({choreId:f.dataset.choreId||null,oneOffId:f.dataset.oneOffId||null,date}))byId('completeDialog').close();
    };
    document.getElementById('recurrenceType').addEventListener('change',e=>{setRecurrenceFields(e.target.value);handleScheduleBasisChange();});
    ['recurrenceValue','recurrenceUnit','weeklyInterval','weeklyDay','monthlyDayInterval','monthDay','monthlyWeekdayInterval','monthOrdinal','monthWeekday','startDate','lastCompleted','scheduleBehavior'].forEach(id=>document.getElementById(id)?.addEventListener('change',handleScheduleBasisChange));
    ['choreGrace','choreDateMeaning'].forEach(id=>document.getElementById(id)?.addEventListener('change',updateBehaviorSummary));
    document.getElementById('nextDueDate').addEventListener('input',e=>{e.target.dataset.userEdited='1';});
    document.getElementById('clearNextDueBtn').addEventListener('click',()=>{const input=document.getElementById('nextDueDate');input.dataset.hadOverride='0';input.dataset.userEdited='0';refreshNextDuePreview(true);toast('Next date reset to schedule');});
    document.getElementById('toggleCompletionDateBtn').addEventListener('click',()=>{const label=document.getElementById('completedDateLabel');setCompletionDatePickerVisible(label.classList.contains('hidden'));});
    document.getElementById('saveSettingsBtn').addEventListener('click',saveSettings);document.getElementById('pushCloudBtn').addEventListener('click',pushCloud);document.getElementById('pullCloudBtn').addEventListener('click',pullCloud);
    document.getElementById('exportBtn').addEventListener('click',exportData);document.getElementById('importInput').addEventListener('change',e=>{if(e.target.files?.[0])importData(e.target.files[0]);e.target.value='';});
    document.getElementById('setDefaultBtn').addEventListener('click',setCurrentAsDefault);
    document.getElementById('resetDemoBtn').addEventListener('click',resetToDefaults);
  }

  bind(); renderAll();
  initializeAutoSync();
  startCloudPolling();
  window.addEventListener('online',()=>{clearCloudRetry();initializeAutoSync(true);schedulePendingCloudSave(0);});
  window.addEventListener('focus',()=>{if(document.visibilityState==='visible')reconcileCloud();});
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'){
      reconcileCloud();
      schedulePendingCloudSave(0);
    }else{
      clearTimeout(autoCloudTimer);autoCloudTimer=null;
      flushPendingCloudOnHide();
    }
  });
  window.addEventListener('pagehide',flushPendingCloudOnHide);
  if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(()=>{}));
})();
