'use client';
import {WhatsappLevelsFeed} from '@/components/chat/WhatsappLevelsFeed';
import { ChatMessageViewport } from '@/components/chat/ChatMessageViewport';
import { ChatMessageFooter } from '@/components/chat/ChatMessageFooter';
import { useChatWindowLayout } from '@/lib/useChatWindowLayout';
import { openChatWorkspace } from '@/lib/chatWindows';
import { AnnouncementMessage } from '@/components/chat/AnnouncementMessage';

import {useChatGridDrag} from '@/components/chat/useChatGridDrag';
import {moveChatToSlot} from '@/lib/chatGridPlacement';
import { selectChatMessageText } from '@/lib/chatTextSelection';

// Full-screen Chat page — lives on monitor 2+ for dispatch.
// Monitor Profiles: each monitor gets a saved config with locked driver positions.
// Opened via window.open('/chat?profile=north-crew') from Dashboard.

import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { hasCapability } from '@/lib/auth';
import { getFirestoreDb } from '@/lib/firebase';
import {Priority} from '@/components/DispatchPriority';
import { watchStaffChat, watchStaffChatCompany, staffChatCall, sendStaffChat, chatIntentId } from '@/lib/staffChatClient';
import {
  type ChatThread,
  type ChatMessage,
  type ThreadType,
  userParticipantId,
  isThreadUnread,
  chatAudienceLabel,
  matchesChatFilter,
  threadTypeIcon,
  formatChatTime,
} from '@/components/chat/ChatTypes';

// --- Types ---

type FilterKey = 'all' | 'archived' | 'dispatch_team' | 'private_driver' | ThreadType;

interface SlotAssignment {
  driverHash?: string;
  driverName?: string;
  threadId?: string;   // for group chats — slot holds a specific thread
  threadTitle?: string;
}

interface MonitorProfile {
  id: string;
  name: string;
  companyId: string;
  gridLayout: string; // "3x2"
  threadType?: FilterKey; // 'direct' | 'shift' | 'well' | 'project' | 'service_group' | 'all'
  slots: (SlotAssignment | null)[]; // positional
  createdBy: string;
}

// --- Constants ---

const FILTERS: { label: string; value: FilterKey }[] = [
  { label: 'All', value: 'all' },
  { label: 'Announcements', value: 'announcements' },
  { label: 'WhatsApp Levels', value: 'whatsapp_levels' },
  { label: 'Dispatch', value: 'dispatch_team' },
  { label: 'Private', value: 'private_driver' },
  { label: 'Shifts', value: 'shift' },
  { label: 'Wells', value: 'well' },
  { label: 'Projects', value: 'project' },
  { label: 'Crew', value: 'service_group' },
  { label: 'Direct', value: 'direct' },
  { label: 'Archived', value: 'archived' },
];

const GRID_LAYOUTS = [
  { label: '1x1', cols: 1, rows: 1 },
  { label: '2x1', cols: 2, rows: 1 },
  { label: '3x1', cols: 3, rows: 1 },
  { label: '2x2', cols: 2, rows: 2 },
  { label: '3x2', cols: 3, rows: 2 },
  { label: '4x2', cols: 4, rows: 2 },
  { label: '3x3', cols: 3, rows: 3 },
  { label: '4x3', cols: 4, rows: 3 },
  { label: '5x3', cols: 5, rows: 3 },
  { label: '6x3', cols: 6, rows: 3 },
];

// --- Thread normalizer ---------------------------------------------------
// Every read from chat_threads goes through this so downstream code can
// assume: participants is an array, participantNames is an object, lastRead
// is an object, title is a non-empty string. Any malformed doc gets replaced
// with safe defaults rather than poisoning render. Unknown fields on the
// original doc (broadcast, projectId, wellName, etc.) pass through via spread.
function normalizeThread(raw: any, id: string): ChatThread {
  const safe: any = {
    ...raw,
    id,
    type: raw?.type || 'direct',
    title: typeof raw?.title === 'string' && raw.title ? raw.title : 'Untitled',
    subtitle: typeof raw?.subtitle === 'string' ? raw.subtitle : '',
    participants: Array.isArray(raw?.participants) ? raw.participants : [],
    participantNames:
      raw?.participantNames && typeof raw.participantNames === 'object' && !Array.isArray(raw.participantNames)
        ? raw.participantNames
        : {},
    lastRead:
      raw?.lastRead && typeof raw.lastRead === 'object' && !Array.isArray(raw.lastRead)
        ? raw.lastRead
        : {},
    status: raw?.status || 'active',
    companyId: raw?.companyId || '',
  };
  return safe as ChatThread;
}

// --- Error boundary -------------------------------------------------------
// Surfaces runtime exceptions as readable UI instead of the default
// "Application error: client-side exception" blank screen. Critical for
// diagnosing chat crashes in prod — shows the error message + stack and
// offers a Retry button.
class ChatErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { err: Error | null; info: React.ErrorInfo | null }
> {
  state: { err: Error | null; info: React.ErrorInfo | null } = { err: null, info: null };
  static getDerivedStateFromError(err: Error) {
    return { err, info: null };
  }
  componentDidCatch(err: Error, info: React.ErrorInfo) {
    console.error('[ChatPage][ErrorBoundary] caught:', err, info);
    this.setState({ err, info });
  }
  render() {
    if (this.state.err) {
      const stack = this.state.err.stack || '';
      const componentStack = this.state.info?.componentStack || '';
      return (
        <div className="h-dvh bg-[#0a0a0a] text-white p-6 overflow-auto">
          <h1 className="text-xl text-red-400 mb-2">Chat crashed (caught by boundary)</h1>
          <p className="text-gray-400 text-sm mb-3">
            First line of the exception is shown below. Full stack is in DevTools Console
            under the tag <code className="text-[#FFD700]">[ChatPage][ErrorBoundary]</code>.
          </p>
          <pre className="text-xs bg-[#1a1a1a] border border-red-600 rounded p-3 whitespace-pre-wrap">
            {String(this.state.err.message || this.state.err)}
          </pre>
          {stack && (
            <pre className="text-[10px] bg-[#1a1a1a] border border-gray-600 rounded p-3 mt-2 whitespace-pre-wrap max-h-80 overflow-auto">
              {stack}
            </pre>
          )}
          {componentStack && (
            <pre className="text-[10px] bg-[#1a1a1a] border border-gray-600 rounded p-3 mt-2 whitespace-pre-wrap max-h-80 overflow-auto">
              {componentStack}
            </pre>
          )}
          <button
            onClick={() => this.setState({ err: null, info: null })}
            className="mt-4 px-3 py-1 bg-[#FFD700] text-black rounded text-xs"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function ChatPage() {
  return (
    <ChatErrorBoundary>
      <ChatPageInner />
    </ChatErrorBoundary>
  );
}

function ChatPageInner() {
  const { user, userCompany, loading: authLoading } = useAuth();
  // One-shot log when auth resolves — helps pin down whether a crash happens
  // before or after authentication completes.
  const authLoggedRef = useRef(false);
  if (!authLoading && !authLoggedRef.current) {
    authLoggedRef.current = true;
    console.log('[ChatPage][auth-resolved]', { uid: user?.uid, companyId: user?.companyId, role: user?.role });
  }
  // Do NOT derive a 'user:dev' fallback participant id here. With Firestore
  // IndexedDB persistence enabled, the thread subscription would fire three
  // separate times during boot — last-session cache → 'user:dev' network result
  // → real-uid network result — each calling setThreads and overwriting the
  // previous render. That produced the "correct names flash → Dev Admin flash
  // → TabletS10" sequence. Firestore thread data is the single source of truth;
  // we only subscribe once authentication has resolved to a real uid.
  const myParticipantId = user?.uid ? userParticipantId(user.uid) : '';
  const [companyId, setChatCompanyId] = useState('');

  // --- Capability gates (UI CONTAINED; server rules remain the authority) ---
  // viewChat  → may see the chat surface at all
  // sendChat  → may participate (send, DM, group, archive, broadcast)
  // manageCompany → may edit shared monitor-profile config (chat_monitors CRUD)
  const canViewChat = hasCapability(user, 'viewChat', userCompany);
  const canSendChat = hasCapability(user, 'sendChat', userCompany);
  const canManageProfiles = hasCapability(user, 'manageCompany', userCompany);

  // --- State ---
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [paneMessages, setPaneMessages] = useState<Record<string, ChatMessage[]>>({});
  const [priorities,setPriorities]=useState<Record<string,string>>({});
  const [paneInputs, setPaneInputs] = useState<Record<string, string>>({});
  const [showDriverPicker, setShowDriverPicker] = useState(false);
  const [showGroupCreator, setShowGroupCreator] = useState(false);
  const [drivers, setDrivers] = useState<{ hash: string; name: string; companyId?: string }[]>([]);
  const [driverSearch, setDriverSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupType, setGroupType] = useState<ThreadType>('service_group');
  const [groupMembers, setGroupMembers] = useState<{ hash: string; name: string }[]>([]);
  const [groupBroadcast, setGroupBroadcast] = useState(false);
  const [managingThreadId, setManagingThreadId] = useState<string | null>(null);

  // Profile state — stack-based (multiple profiles can be layered, top = visible)
  const [profiles, setProfiles] = useState<MonitorProfile[]>([]);
  const [windowLayout,setWindowLayout,windowLayoutReady]=useChatWindowLayout(myParticipantId&&companyId?`${myParticipantId}:${companyId}`:'');
  const profileStack=windowLayout.profileIds;
  const setProfileStack=(value:React.SetStateAction<string[]>)=>setWindowLayout(old=>{
    const requested=typeof value==='function'?value(old.profileIds):value;
    if(old.locked&&requested.some(id=>!old.profileIds.includes(id)))return old;
    const ids=old.locked?[...requested,...old.profileIds.filter(id=>old.pinnedIds.includes(id)&&!requested.includes(id))]:requested;
    return {...old,profileIds:ids,activeId:ids.includes(old.activeId||'')&&ids.length<=old.profileIds.length?old.activeId:ids.at(-1)||null,pinnedIds:old.pinnedIds.filter(id=>ids.includes(id))};
  });
  const [setupMode, setSetupMode] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [slotPickerIndex, setSlotPickerIndex] = useState<number | null>(null);
  const [highlightedPane, setHighlightedPane] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showFullGridNotice,setShowFullGridNotice]=useState(false);
  useEffect(() => {
    setChatCompanyId(''); setThreads([]); setPaneMessages({}); setProfiles([]); setDrivers([]);
    if (authLoading || !canViewChat || !myParticipantId) return;
    return watchStaffChatCompany(company => { setChatCompanyId(company); setToastMsg(null); }, error => setToastMsg(error.message));
  }, [authLoading, canViewChat, myParticipantId]);
  const hasInitializedRef = useRef(false); // Guard for auto-open on initial load
  // Temp slots: threads placed via sidebar click but NOT yet locked to the profile.
  // Map of slot index → SlotAssignment. Not saved to Firestore until user clicks lock.
  const [tempSlots, setTempSlots] = useState<Record<number, SlotAssignment>>({});
  const [pendingSlotUnlocks,setPendingSlotUnlocks]=useState<Record<number,SlotAssignment>>({});
  const [savingSlots, setSavingSlots] = useState<Record<number, boolean>>({});

  const [lockRequest,setLockRequest]=useState<{index:number;assignment:SlotAssignment}|null>(null);
  const [lockProfileChoice,setLockProfileChoice]=useState('');
  const [lockName,setLockName]=useState('');
  const [lockLayout,setLockLayout]=useState('2x2');
  const [lockPosition,setLockPosition]=useState(0);
  const [lockBusy,setLockBusy]=useState(false);
  const lockNewProfileIdRef=useRef<string|null>(null);
  const lockDialogRef=useRef<HTMLElement|null>(null);
  const [lockError,setLockError]=useState('');
  const [profileLockHandoff,setProfileLockHandoff]=useState<{scope:string;profileId:string;index:number;assignment:SlotAssignment}|null>(null);
  const profileCarryRef=useRef<{scope:string;temps:Record<number,SlotAssignment>}|null>(null);

  useEffect(()=>{
    if(!lockRequest)return;
    const trap=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();if(!lockBusy)setLockRequest(null);return;}
      if(e.key!=='Tab')return;
      const controls=Array.from(lockDialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')||[]);
      if(!controls.length){e.preventDefault();return;}
      const first=controls[0],last=controls[controls.length-1];
      if(!controls.includes(document.activeElement as HTMLElement)||e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last){e.preventDefault();(e.shiftKey?last:first).focus();}
    };
    document.addEventListener('keydown',trap,true);return()=>document.removeEventListener('keydown',trap,true);
  },[!!lockRequest,lockBusy]);

  // Derive active profile from top of stack
  const activeProfileId = windowLayout.activeId;
  const activeProfile = profiles.find(p => p.id === activeProfileId) || null;
  const slotScopeRef = useRef('');
  slotScopeRef.current = `${companyId}:${activeProfileId}`;

  // Clear temp slots when switching profiles
  const prevProfileScopeRef=useRef(slotScopeRef.current);
  useEffect(()=>{
    const scope=slotScopeRef.current;
    if(scope!==prevProfileScopeRef.current){
      const carry=profileCarryRef.current;
      setTempSlots(carry?.scope===scope?carry.temps:{});
      profileCarryRef.current=null;
      setPendingSlotUnlocks({});setSavingSlots({});setLockRequest(null);setProfileLockHandoff(null);setLockBusy(false);
      prevProfileScopeRef.current=scope;
    }
  },[activeProfileId,companyId]);

  useEffect(()=>{
    const confirmed=Object.keys(pendingSlotUnlocks).filter(i=>!activeProfile?.slots[Number(i)]);
    if(confirmed.length)setPendingSlotUnlocks(prev=>{const next={...prev};for(const i of confirmed)delete next[Number(i)];return next;});
  },[activeProfile,pendingSlotUnlocks]);

  // Toast auto-clear
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Highlight pane auto-clear
  useEffect(() => {
    if (highlightedPane == null) return;
    const t = setTimeout(() => setHighlightedPane(null), 1500);
    return () => clearTimeout(t);
  }, [highlightedPane]);

  // Focus any open profile while protected; adding another requires unlocking this tab.
  const bringProfileToTop = (profileId:string) => {
    if(windowLayout.locked&&!profileStack.includes(profileId)){setToastMsg('Unlock this tab layout to add another profile.');return;}
    setWindowLayout(old=>({...old,profileIds:old.profileIds.includes(profileId)?old.profileIds:[...old.profileIds,profileId],activeId:profileId}));
  };
  const removeWindowProfile=(profileId:string)=>{
    if(windowLayout.locked&&windowLayout.pinnedIds.includes(profileId))return;
    setWindowLayout(old=>{const ids=old.profileIds.filter(id=>id!==profileId);return {...old,profileIds:ids,activeId:old.activeId===profileId?ids.at(-1)||null:old.activeId,pinnedIds:old.pinnedIds.filter(id=>id!==profileId)};});
  };
  const toggleWindowProfilePin=(profileId:string)=>setWindowLayout(old=>({...old,pinnedIds:old.pinnedIds.includes(profileId)?old.pinnedIds.filter(id=>id!==profileId):[...old.pinnedIds,profileId]}));
  const toggleWindowLock=()=>setWindowLayout(old=>({...old,locked:!old.locked,pinnedIds:old.locked?old.pinnedIds:[...old.profileIds]}));

  // Grid from profile or default
  const gridLayout = activeProfile
    ? GRID_LAYOUTS.find((l) => l.label === activeProfile.gridLayout) || GRID_LAYOUTS[3]
    : GRID_LAYOUTS[3];
  const gridCols = gridLayout.cols;
  const gridRows = gridLayout.rows;
  const maxPanes = gridCols * gridRows;
  const maxPanesRef = useRef(maxPanes);
  maxPanesRef.current = maxPanes;

  // Slots from profile (or empty)
  const slots: (SlotAssignment | null)[] = activeProfile?.slots || Array(maxPanes).fill(null);

  // Map driver hashes to thread IDs — computed inline so it's always fresh.
  // Legacy / malformed threads may be missing `participants`; default to [] so
  // .find() does not throw at render.
  const driverThreadMap: Record<string, string> = {};
  for (const t of threads) {
    if (t.type !== 'direct' || t.audience === 'private_driver' || t.status === 'archived') continue;
    const driverPid = (t.participants || []).find((p) => p.startsWith('driver:'));
    if (driverPid) {
      const key = driverPid.replace('driver:', '');
      // Preserve existing driver monitor history until its team conversation exists.
      if (t.audience === 'dispatch_team' || !driverThreadMap[key]) driverThreadMap[key] = t.id;
    }
  }

  // Build openPanes from profile slots + temp overlays
  const openPanes = Array.from({length:maxPanes},(_,i)=>slots[i]||null).map((slot, i) => {
    // Temp slots overlay on top of profile slots (sidebar click without lock)
    const temp = tempSlots[i];
    const effective = temp || slot;
    if (!effective) return null;
    if (effective.threadId) return effective.threadId;
    if (effective.driverHash) return driverThreadMap[effective.driverHash] || null;
    return null;
  });

  const placementScope=`${companyId}:${activeProfileId}:${gridLayout.label}`;
  const placementBlocked=lockBusy||Object.values(savingSlots).some(Boolean)||Object.keys(pendingSlotUnlocks).length>0;
  const placementRef=useRef({scope:placementScope,slots,temporary:tempSlots,driverThreadMap,maxPanes,blocked:placementBlocked});
  placementRef.current={scope:placementScope,slots,temporary:tempSlots,driverThreadMap,maxPanes,blocked:placementBlocked};
  const currentOpen=(state:typeof placementRef.current)=>Array.from({length:state.maxPanes},(_,i)=>{
    const slot=state.temporary[i]||state.slots[i];return slot?.threadId||(slot?.driverHash?state.driverThreadMap[slot.driverHash]:null)||null;
  });
  const placeConversation=(threadId:string,title:string,target?:number,expectedScope=placementRef.current.scope)=>{
    const state=placementRef.current;if(state.scope!==expectedScope){setToastMsg('The grid changed while opening this chat. Select it again from the list.');return false;}
    if(state.blocked){setToastMsg('Wait for the chat positions to finish saving, then open this chat again.');return false;}
    const open=currentOpen(state),existing=open.indexOf(threadId);
    if(target===undefined&&existing>=0){setHighlightedPane(existing);return true;}
    const index=target??open.findIndex((id,i)=>!id&&!state.slots[i]&&!state.temporary[i]);
    if(index<0){setShowFullGridNotice(true);return false;}
    const next=moveChatToSlot(state.slots,state.temporary,open,threadId,{threadId,threadTitle:title},index);
    if(!next){if(open.every((id,i)=>!!id||!!state.slots[i]||!!state.temporary[i]))setShowFullGridNotice(true);else setToastMsg('That square is locked. Use an empty square, or unlock and close its chat first.');return false;}
    // Reserve immediately so concurrent driver lookups cannot claim the same square.
    placementRef.current={...state,temporary:next};setTempSlots(next);setSlotPickerIndex(null);setHighlightedPane(index);return true;
  };
  const gridDrag=useChatGridDrag(placementScope, (payload,index)=>{
    if(payload.scope!==placementRef.current.scope||lockBusy||Object.values(savingSlots).some(Boolean)||Object.keys(pendingSlotUnlocks).length)return;
    if(payload.driverId){void openDriverConversation(payload.driverId,payload.title,payload.audience||'dispatch',index,payload.scope);return;}
    const thread=threads.find(t=>t.id===payload.threadId);if(thread)placeConversation(thread.id,payload.title,index,payload.scope);
  });

  // Wait for the live profile snapshot before changing monitors or dropping an overlay.
  useEffect(()=>{
    const pending=profileLockHandoff;if(!pending)return;
    if(pending.scope!==slotScopeRef.current){setProfileLockHandoff(null);setLockBusy(false);return;}
    const target=profiles.find(p=>p.id===pending.profileId),saved=target?.slots[pending.index];
    if(!target||!saved||!(pending.assignment.threadId?saved.threadId===pending.assignment.threadId:saved.driverHash===pending.assignment.driverHash))return;
    const count=(GRID_LAYOUTS.find(l=>l.label===target.gridLayout)||GRID_LAYOUTS[3]);
    const size=count.cols*count.rows,carry:Record<number,SlotAssignment>={};
    for(const [key,assignment] of Object.entries(tempSlots)){
      if(assignment===pending.assignment)continue;
      let index=Number(key);
      if(index>=size||target.slots[index]||carry[index])index=Array.from({length:size},(_,i)=>i).find(i=>!target.slots[i]&&!carry[i])??-1;
      if(index>=0)carry[index]=assignment;
    }
    if(activeProfileId!==target.id){profileCarryRef.current={scope:`${companyId}:${target.id}`,temps:carry};setWindowLayout(old=>({...old,profileIds:old.profileIds.includes(target.id)?old.profileIds:[...old.profileIds,target.id],activeId:target.id}));}
    else setTempSlots(carry);
    setProfileLockHandoff(null);setLockRequest(null);setLockBusy(false);setLockError('');
  },[profileLockHandoff,profiles,companyId,activeProfileId,tempSlots]);

  useEffect(()=>{
    if(!profileLockHandoff)return;
    const timer=setTimeout(()=>{
      setProfileLockHandoff(null);setLockBusy(false);
      setLockError('The save was accepted, but its position is not confirmed yet. Your chat is still open. Check your connection and retry.');
    },20000);
    return()=>clearTimeout(timer);
  },[profileLockHandoff]);

  // --- Load profiles from Firestore ---
  useEffect(() => {
    if (authLoading || !canViewChat || !myParticipantId || !companyId) return;
    return watchStaffChat({ action: 'profiles', companyId }, rows => setProfiles(rows), error => setToastMsg(error.message));
  }, [authLoading, myParticipantId, companyId, canViewChat]);

  const windowProfilesInitialized=useRef(false);
  useEffect(()=>{windowProfilesInitialized.current=false;},[companyId,myParticipantId]);
  useEffect(()=>{
    if(!windowLayoutReady||!profiles.length)return;
    const valid=new Set(profiles.map(p=>p.id));
    const ids=profileStack.filter(id=>valid.has(id));
    if(ids.length!==profileStack.length)setWindowLayout(old=>({...old,profileIds:ids,activeId:ids.includes(old.activeId||'')?old.activeId:ids.at(-1)||null,pinnedIds:old.pinnedIds.filter(id=>valid.has(id))}));
    if(windowProfilesInitialized.current)return;
    windowProfilesInitialized.current=true;
    // Explicit profile links override an inherited tab snapshot, without shared locks.
    const requested=new URLSearchParams(window.location.search).get('profile');
    if(requested){const found=profiles.find(p=>p.id===requested||p.name.toLowerCase().replace(/\s+/g,'-')===requested);if(found)setWindowLayout(old=>({...old,profileIds:[...new Set([...old.profileIds,found.id])],activeId:found.id}));}
  },[profiles,windowLayoutReady,companyId,myParticipantId]);

  // --- Subscribe to thread list + auto-open incoming messages ---
  const prevThreadMapRef = useRef<Map<string, number>>(new Map()); // threadId → last updatedAt ms

  useEffect(() => {
    // Do not subscribe until auth resolves to a real uid. Subscribing with a
    // 'user:dev' fallback caused three successive snapshot overrides during boot
    // (cache → dev query → real-uid query), each rewriting threads state.
    if (authLoading || !canViewChat || !myParticipantId || !companyId) return;
    const unsub = watchStaffChat({ action: 'threads', companyId, ownOnly: true }, rows => {
      const list: ChatThread[] = rows.map(row => normalizeThread(row, row.id));
      setThreads(list);

      // Auto-open: detect new messages from threads not in any profile's slots
      if (hasInitializedRef.current) {
        const prevMap = prevThreadMapRef.current;
        for (const thread of list) {
          if (thread.permanent || thread.status === 'archived') continue;
          if (!thread.lastMessage?.senderId || thread.lastMessage.senderId === myParticipantId) continue;
          const ts = typeof thread.updatedAt === 'string'
            ? new Date(thread.updatedAt).getTime()
            : (thread.updatedAt as any)?.toMillis?.() || 0;
          const prevTs = prevMap.get(thread.id) || 0;
          if (ts > prevTs) {
            // New message from someone else — auto-place if not already in a profile
            // (threadToProfiles check happens via ref since we can't access useMemo here)
            autoPlaceRef.current?.(thread);
          }
        }
      }
      hasInitializedRef.current = true;

      // Update prev map
      const newMap = new Map<string, number>();
      for (const t of list) {
        const ts = typeof t.updatedAt === 'string'
          ? new Date(t.updatedAt).getTime()
          : (t.updatedAt as any)?.toMillis?.() || 0;
        newMap.set(t.id, ts);
      }
      prevThreadMapRef.current = newMap;
    });
    return () => unsub();
  }, [myParticipantId, authLoading, companyId, canViewChat]);

  // --- Subscribe to messages for open panes ---
  const activeThreadIds = openPanes.filter(Boolean) as string[];
  useEffect(() => {
    // Do not start message subscriptions OR write lastRead until auth has
    // produced a real participant identity. The profile-slot system populates
    // activeThreadIds from chat_monitors BEFORE auth resolves, so this effect
    // fires with myParticipantId === ''. updateDoc below then synchronously
    // throws `Invalid field path (lastRead.)` — the SDK validates the path
    // before the promise is even returned, so `.catch(() => {})` does not
    // swallow it. This was the exact cause of the ErrorBoundary trace from
    // the Watford Crew profile crash.
    if (authLoading || !canViewChat || !myParticipantId || !companyId) return;
    const unsubs = activeThreadIds.map(threadId => watchStaffChat({ action: 'messages', threadId, companyId }, rows => {
      setPaneMessages(prev => ({ ...prev, [threadId]: rows }));
    }, error => setToastMsg(error.message), 5000));
    return () => unsubs.forEach(stop => stop());
  }, [activeThreadIds.join(','), myParticipantId, authLoading, companyId, canViewChat]);

  // Cross-profile thread index — maps threadId to profile IDs that contain it
  const threadToProfiles = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const profile of profiles) {
      if (!profile.slots) continue;
      for (const slot of profile.slots) {
        if (!slot) continue;
        const tid = slot.threadId || (slot.driverHash ? driverThreadMap[slot.driverHash] : null);
        if (tid) {
          const existing = map.get(tid) || [];
          existing.push(profile.id);
          map.set(tid, existing);
        }
      }
    }
    return map;
  }, [profiles, driverThreadMap]);

  // Auto-place callback ref — used by thread subscription to auto-open new messages
  const autoPlaceRef = useRef<((thread: ChatThread) => void) | null>(null);
  autoPlaceRef.current = (thread: ChatThread) => {
    // Skip if thread is already in any profile or already temp-placed
    if (threadToProfiles.has(thread.id)) return;
    const alreadyTemp = Object.values(tempSlots).some(s => s.threadId === thread.id);
    if (alreadyTemp) return;
    // Only place in the top-of-stack profile's first empty slot (as temp)
    if (!activeProfile) return;
    const emptyIdx = openPanes.findIndex((p,i) => !p&&!slots[i]);
    if (emptyIdx >= 0) {
      setTempSlots(prev => ({ ...prev, [emptyIdx]: { threadId: thread.id, threadTitle: thread.title } }));
    }
    // No empty slot = sidebar-only, gold glow handles visibility
  };

  // --- Profile CRUD ---
  const createProfile = useCallback(async (name: string, layout: string) => {
    if(windowLayout.locked){setToastMsg('Unlock this tab layout to add a profile.');return;}
    if (!hasCapability(user, 'manageCompany', userCompany)) {
      setToastMsg('You do not have permission to manage monitor profiles.');
      return;
    }
    const db = getFirestoreDb();
    if (!db || !name.trim()) return;
    const layoutObj = GRID_LAYOUTS.find((l) => l.label === layout) || GRID_LAYOUTS[3];
    const slotCount = layoutObj.cols * layoutObj.rows;
    try {
      const profileId = chatIntentId();
      await staffChatCall({ action: 'saveProfile', companyId, profileId, record: {
        name: name.trim(),
        companyId: companyId || '',
        gridLayout: layout,
        threadType: 'all',
        slots: Array(slotCount).fill(null),
        createdBy: myParticipantId,
      } });
      // Push new profile onto stack
      setProfileStack(prev => [...prev.filter(id => id !== profileId), profileId]);
      setNewProfileName('');
      setSetupMode(true);
    } catch (err) {
      console.error('[ChatPage] createProfile failed', err);
      setToastMsg('Could not create profile. Check your access.');
    }
  }, [companyId, myParticipantId, user, userCompany, windowLayout.locked]);

  const saveProfileType = useCallback(async (type: FilterKey) => {
    if (!hasCapability(user, 'manageCompany', userCompany)) {
      setToastMsg('You do not have permission to manage monitor profiles.');
      return;
    }
    if (!activeProfile) return;
    const db = getFirestoreDb();
    if (!db) return;
    try {
      await staffChatCall({ action: 'saveProfile', companyId, profileId: activeProfile.id, record: { threadType: activeProfile.threadType === type ? 'all' : type } });
      // Firestore onSnapshot will update profiles → re-derives activeProfile
    } catch (err) {
      console.error('[ChatPage] saveProfileType failed', err);
      setToastMsg('Could not update profile. Check your access.');
    }
  }, [activeProfile, user, userCompany, companyId]);

  const saveProfileSlots = useCallback(async (newSlots: (SlotAssignment | null)[]) => {
    if (!hasCapability(user, 'manageCompany', userCompany)) {
      setToastMsg('You do not have permission to manage monitor profiles.');
      return false;
    }
    if (!activeProfile) {
      setToastMsg('Select a monitor profile before locking a chat position.');
      return false;
    }
    const db = getFirestoreDb();
    if (!db) return false;
    try {
      await staffChatCall({ action: 'saveProfile', companyId, profileId: activeProfile.id, record: { slots: newSlots } });
      return true;
    } catch (err) {
      console.error('[ChatPage] saveProfileSlots failed', err);
      setToastMsg('Could not update profile layout. Check your access.');
      return false;
    }
  }, [activeProfile, user, userCompany, companyId]);

  const sameAssignment=(a:SlotAssignment|null|undefined,b:SlotAssignment)=>{if(!a)return false;const left=a.threadId||(a.driverHash?driverThreadMap[a.driverHash]:undefined),right=b.threadId||(b.driverHash?driverThreadMap[b.driverHash]:undefined);return left&&right?left===right:!!a.driverHash&&a.driverHash===b.driverHash;};
  const chooseLockProfile=(id:string,request=lockRequest,newLayout=lockLayout)=>{
    setLockProfileChoice(id);
    const target=profiles.find(p=>p.id===id),layout=GRID_LAYOUTS.find(l=>l.label===(target?.gridLayout||newLayout))||GRID_LAYOUTS[3];
    const free=(i:number)=>!target?.slots[i]||!!request&&sameAssignment(target.slots[i],request.assignment);
    const index=request?.index??0;
    setLockPosition(index<layout.cols*layout.rows&&free(index)?index:Array.from({length:layout.cols*layout.rows},(_,i)=>i).find(free)??-1);
  };
  const requestSlotLock=(index:number,assignment:SlotAssignment)=>{
    if(!canManageProfiles)return;
    if(threads.find(t=>t.id===assignment.threadId)?.audience==='private_driver'){setToastMsg('Private chats cannot be saved in shared monitor profiles.');return;}
    const request={index,assignment};lockNewProfileIdRef.current=null;setLockRequest(request);setLockError('');setLockName('');setLockLayout(gridLayout.label);
    chooseLockProfile(activeProfile?.id||'',request,gridLayout.label);
  };
  const confirmSlotLock=async()=>{
    if(!lockRequest||lockBusy||!canManageProfiles||!companyId)return;
    const scope=slotScopeRef.current,target=profiles.find(p=>p.id===lockProfileChoice);
    if(lockProfileChoice&&!target){setLockError('That profile is no longer available. Choose another.');return;}
    if(windowLayout.locked&&(!target||!profileStack.includes(target.id))){setLockError('Unlock this tab layout to add another profile.');return;}
    const layout=GRID_LAYOUTS.find(l=>l.label===(target?.gridLayout||lockLayout))||GRID_LAYOUTS[3],size=layout.cols*layout.rows;
    if(!target&&!lockName.trim()){setLockError('Enter a name for the new profile.');return;}
    if(lockPosition<0||lockPosition>=size||target?.slots[lockPosition]&&!sameAssignment(target.slots[lockPosition],lockRequest.assignment)
      ||target?.id===activeProfileId&&tempSlots[lockPosition]&&!sameAssignment(tempSlots[lockPosition],lockRequest.assignment)){setLockError('That position is occupied. Choose an open position.');return;}
    const profileId=target?.id||(lockNewProfileIdRef.current??=chatIntentId());
    const newSlots=Array.from({length:size},(_,i)=>sameAssignment(target?.slots[i],lockRequest.assignment)?null:target?.slots[i]||null);
    newSlots[lockPosition]=lockRequest.assignment;
    setLockBusy(true);setLockError('');
    try{
      await staffChatCall({action:'saveProfile',companyId,profileId,record:target?{slots:newSlots}:{name:lockName.trim(),gridLayout:layout.label,threadType:'all',slots:newSlots}});
      if(slotScopeRef.current!==scope)return;
      setProfileLockHandoff({scope,profileId,index:lockPosition,assignment:lockRequest.assignment});
    }catch{if(slotScopeRef.current===scope){setLockBusy(false);setLockError('Could not save this position. Your chat is still open. Try again.');}}
  };

  const saveProfileLayout = useCallback(async (layout: string) => {
    if (!hasCapability(user, 'manageCompany', userCompany)) {
      setToastMsg('You do not have permission to manage monitor profiles.');
      return;
    }
    if (!activeProfile) return;
    const db = getFirestoreDb();
    if (!db) return;
    const layoutObj = GRID_LAYOUTS.find((l) => l.label === layout) || GRID_LAYOUTS[3];
    const slotCount = layoutObj.cols * layoutObj.rows;
    const newSlots = Array(slotCount).fill(null).map((_, i) => activeProfile.slots[i] || null);
    try {
      await staffChatCall({ action: 'saveProfile', companyId, profileId: activeProfile.id, record: { gridLayout: layout, slots: newSlots } });
    } catch (err) {
      console.error('[ChatPage] saveProfileLayout failed', err);
      setToastMsg('Could not update profile layout. Check your access.');
    }
  }, [activeProfile, user, userCompany, companyId]);

  const deleteProfile = useCallback(async (profileId: string) => {
    if(windowLayout.locked){setToastMsg('Unlock this tab layout before deleting a saved profile.');return;}
    if (!hasCapability(user, 'manageCompany', userCompany)) {
      setToastMsg('You do not have permission to manage monitor profiles.');
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;
    try {
      await staffChatCall({ action: 'deleteProfile', companyId, profileId });
      setProfileStack(prev => prev.filter(id => id !== profileId));
    } catch (err) {
      console.error('[ChatPage] deleteProfile failed', err);
      setToastMsg('Could not delete profile. Check your access.');
    }
  }, [user, userCompany, companyId, windowLayout.locked]);

  // --- Assign driver or thread to slot ---
  const assignSlot = useCallback((index: number, assignment: SlotAssignment | null) => {
    const newSlots = [...slots];
    while (newSlots.length <= index) newSlots.push(null);
    newSlots[index] = assignment;
    saveProfileSlots(newSlots);
    setSlotPickerIndex(null);
  }, [slots, saveProfileSlots]);

  // --- Archive thread ---
  const archiveThread = useCallback(async (threadId: string) => {
    if (!hasCapability(user, 'sendChat', userCompany)) {
      setToastMsg('You do not have permission to modify chats.');
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;
    try {
      await staffChatCall({ action: 'archive', companyId, threadId });
    } catch (err) {
      console.error('[ChatPage] archiveThread failed', err);
      setToastMsg('Could not archive chat. Check your access.');
    }
  }, [user, userCompany, companyId]);

  // --- Send message ---
  const sendInPane = useCallback(async (threadId: string) => {
    const text = (paneInputs[threadId] || '').trim();
    if (!text) return;
    if (!hasCapability(user, 'sendChat', userCompany)) {
      setToastMsg('You do not have permission to send messages.');
      return;
    }
    setPaneInputs((prev) => ({ ...prev, [threadId]: '' }));
    const db = getFirestoreDb();
    if (!db) return;
    try {
      await sendStaffChat(threadId, text, companyId || '',priorities[threadId]||'normal');setPriorities(v=>({...v,[threadId]:'normal'}));
    } catch (err) {
      console.error('[ChatPage] sendInPane failed', err);
      // Restore the unsent text so it isn't silently lost.
      setPaneInputs((prev) => ({ ...prev, [threadId]: text }));
      setToastMsg('Message failed to send. Check your access.');
    }
  }, [priorities, paneInputs, myParticipantId, user, userCompany, companyId]);

  // --- Start chat with driver (creates thread if needed, returns thread ID) ---
  const [newConversationScope, setNewConversationScope] = useState<'dispatch' | 'private'>('dispatch');
  const ensureDriverThread = useCallback(async (driverHash: string, driverName: string, driverCompanyId?: string, scope: 'dispatch' | 'private' = 'dispatch'): Promise<string | null> => {
    if (!hasCapability(user, 'sendChat', userCompany)) {
      setToastMsg('You do not have permission to start conversations.');
      return null;
    }
    const db = getFirestoreDb();
    if (!db) return null;
    try {
      const result = await staffChatCall({ action: scope, companyId, driverId: driverHash });
      return result.threadId;
    } catch (err) {
      console.error('[ChatPage] ensureDriverThread failed', err);
      setToastMsg('Could not open conversation. Check your access.');
      return null;
    }
  }, [myParticipantId, companyId, user, userCompany]);

  async function openDriverConversation(driverId:string,name:string,audience:'dispatch'|'private',target?:number,expectedScope=placementRef.current.scope){
    if(lockBusy)return;
    const state=placementRef.current;if(state.scope!==expectedScope)return;
    const known=threads.find(thread=>thread.participants?.includes(`driver:${driverId}`)&&(audience==='private'?thread.audience==='private_driver':thread.audience==='dispatch_team'));
    const open=currentOpen(state);
    if(known&&target===undefined&&open.includes(known.id)){placeConversation(known.id,name);setShowDriverPicker(false);return;}
    // Check capacity before creating a conversation, then check the live grid again after the await.
    const index=target??open.findIndex((id,i)=>!id&&!state.slots[i]&&!state.temporary[i]);
    if(index<0||target!==undefined&&(state.slots[index]&&!state.temporary[index]||open[index]&&!open.some((id,i)=>!id&&!state.slots[i]&&!state.temporary[i]))){setShowFullGridNotice(true);return;}
    const id=known?.id||await ensureDriverThread(driverId,name,undefined,audience);
    if(id&&placeConversation(id,name,target,expectedScope))setShowDriverPicker(false);
  }

  // --- Create group thread ---
  const createGroupThread = useCallback(async () => {
    if (!hasCapability(user, 'sendChat', userCompany)) {
      setToastMsg('You do not have permission to create group chats.');
      return;
    }
    const db = getFirestoreDb();
    if (!db || !groupName.trim() || groupMembers.length === 0) return;
    try {
      await staffChatCall({ action: 'group', companyId, requestId: chatIntentId(), type: groupType,
        title: groupName.trim(), driverIds: groupMembers.map(member => member.hash), broadcast: groupBroadcast });
      setShowGroupCreator(false);
      setGroupName('');
      setGroupMembers([]);
      setGroupType('service_group');
      setGroupBroadcast(false);
    } catch (err) {
      console.error('[ChatPage] createGroupThread failed', err);
      setToastMsg('Could not create group chat. Check your access.');
    }
  }, [groupName, groupType, groupMembers, myParticipantId, companyId, user, userCompany]);

  // --- Load drivers ---
  const loadDrivers = useCallback(async () => {
    try {
      const result = await staffChatCall({ action: 'directory', companyId });
      setDrivers(result.drivers.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)));
    } catch (err) { setToastMsg(err instanceof Error ? err.message : 'Could not load drivers'); }
  }, [companyId]);

  // --- Sidebar filtering — unanswered first, then by updatedAt ---
  const nonEmptyThreads = threads.filter((t) => t.permanent || t.lastMessage?.text || t.audience);
  const filteredThreads = useMemo(() => {
    const base = filter === 'archived'
      ? nonEmptyThreads.filter((t) => t.permanent || t.status === 'archived')
      : filter === 'all'
        ? nonEmptyThreads.filter((t) => t.status !== 'archived')
        : nonEmptyThreads.filter((t) => matchesChatFilter(t, filter) && t.status !== 'archived');

    // Sort: unanswered (unread + from someone else) first, then by updatedAt desc
    return [...base].sort((a, b) => {
      if (!!a.permanent !== !!b.permanent) return a.permanent ? -1 : 1;
      const aUnread = isThreadUnread(a, myParticipantId) && a.lastMessage?.senderId !== myParticipantId;
      const bUnread = isThreadUnread(b, myParticipantId) && b.lastMessage?.senderId !== myParticipantId;
      if (aUnread && !bUnread) return -1;
      if (!aUnread && bUnread) return 1;
      // Within same group, sort by updatedAt desc
      const aTime = typeof a.updatedAt === 'string' ? new Date(a.updatedAt).getTime() : (a.updatedAt as any)?.toMillis?.() || 0;
      const bTime = typeof b.updatedAt === 'string' ? new Date(b.updatedAt).getTime() : (b.updatedAt as any)?.toMillis?.() || 0;
      return bTime - aTime;
    });
  }, [nonEmptyThreads, filter, myParticipantId]);

  // Unread counts by thread type — for chip glow indicators
  const unreadByType = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of nonEmptyThreads) {
      if (t.status === 'archived') continue;
      if (isThreadUnread(t, myParticipantId)) {
        const category = t.audience || t.type;
        counts[category] = (counts[category] || 0) + 1;
        counts['all'] = (counts['all'] || 0) + 1;
      }
    }
    return counts;
  }, [nonEmptyThreads, myParticipantId]);

  // Show all drivers in the picker — clicking one with an existing thread opens it,
  // clicking one without creates a new thread. No more hiding drivers after first message.
  const driversWithThreads = new Map<string, string>(
    threads.filter((t) => t.audience === (newConversationScope === 'private' ? 'private_driver' : 'dispatch_team')).flatMap((t) =>
      (t.participants || []).filter((p) => p.startsWith('driver:')).map((p) => [p.replace('driver:', ''), t.id] as [string, string])
    )
  );
  const filteredDrivers = driverSearch
    ? drivers.filter(d => d.name.toLowerCase().includes(driverSearch.toLowerCase()))
    : drivers;

  const getTitle = (thread: ChatThread) => {
    if (thread.audience) return `${thread.title} · ${chatAudienceLabel(thread)}`;
    if (thread.type === 'direct') {
      const otherId = (thread.participants || []).find((p) => p !== myParticipantId);
      if (otherId && thread.participantNames?.[otherId]) return thread.participantNames[otherId];
    }
    return thread.title || 'Untitled';
  };

  // Drivers already assigned to a slot in this profile
  const assignedHashes = new Set(slots.filter(Boolean).map((s) => s!.driverHash));

  // Top-level guard: do not render the chat shell until auth has produced a
  // real Firebase uid. myParticipantId is '' pre-auth; downstream render paths
  // (Firestore reads with empty array-contains, `lastRead.${myParticipantId}`
  // writes, profile-slot driver assignment) can throw when the participant
  // identity is empty. Earlier we only guarded the subscription effect; the
  // crash came from render-time paths. Short-circuit here and let the hooks
  // above keep their stable call order (all useState / useRef / useEffect /
  // useCallback / useMemo are called before this return).
  if (authLoading || !myParticipantId) {
    return (
      <div className="h-dvh bg-[#0a0a0a] text-white flex items-center justify-center">
        <div className="text-gray-400">Loading chat...</div>
      </div>
    );
  }

  // Page-level capability gate: auth has resolved to a real identity, but this
  // user may not be entitled to the chat surface. Mirror how tabs gate on
  // viewChat — deny the surface entirely rather than render inert controls.
  if (!canViewChat) {
    return (
      <div className="h-dvh bg-[#0a0a0a] text-white flex items-center justify-center">
        <div className="text-center px-6">
          <p className="text-lg text-gray-300 mb-1">Chat unavailable</p>
          <p className="text-sm text-gray-500">You do not have permission to view chat.</p>
        </div>
      </div>
    );
  }

  // --- Render ---
  return (
    <div className="h-dvh bg-[#0a0a0a] text-white flex">
      {/* Left: Sidebar */}
      <div data-chat-sidebar className="w-80 border-r border-gray-800 flex flex-col">
        {/* Header — gear opens everything, profile name is just a label */}
        <div className="p-4 border-b border-gray-800">
          <div className="flex items-center justify-between gap-3" data-chat-title-row>
            <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#FFD700]/30 bg-[#FFD700]/10 text-[#FFD700]" aria-hidden="true">
              <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-4 3V11.5A7.5 7.5 0 0 1 9.5 4h3a7.5 7.5 0 0 1 7.5 7.5Z" />
                <path d="M8 9h6M8 13h4M17 3a6 6 0 0 1 5 6" />
              </svg>
            </span>
            <div>
              <h1 className="text-2xl font-bold text-[#FFD700] tracking-wide leading-tight">WB Chat</h1>
              <p className="text-[11px] text-gray-500 mt-0.5">Dispatch Communications</p>
            </div>
            </div>
              {canManageProfiles && (
              <button
                onClick={() => { setSetupMode(!setupMode); if (!setupMode) loadDrivers(); }}
                className={`shrink-0 p-1 text-lg transition-colors ${
                  setupMode
                    ? 'text-[#FFD700]'
                    : 'text-gray-400 hover:text-[#FFD700]'
                }`}
                title={setupMode ? 'Exit setup' : 'Setup grid'}
              >
                {setupMode ? <span className="text-xs font-semibold">Done</span> : '⚙'}
              </button>
              )}

          </div>
          <div className="mt-3 pt-2.5 border-t border-gray-800" data-chat-header-controls>
              {profiles.length === 1 && <span className="text-xs text-gray-400 block min-w-0 break-words leading-5" title={profiles[0].name}>Layout: {profiles[0].name}</span>}
              {profiles.length > 1 && (
                <div className="relative min-w-0">
                  <button
                    onClick={() => {
                      // Cycle to next profile in stack, or show dropdown if only 1
                      const menu = document.getElementById('profile-menu');
                      if (menu) menu.classList.toggle('hidden');
                    }}
                    className="text-xs text-gray-400 hover:text-white transition-colors flex items-center gap-1 max-w-full text-left break-words"
                  >
                    {windowLayout.locked && <span title="Tab layout locked">🔒</span>}
                    {activeProfile?.name || 'Select Profile'} ▾
                  </button>
                  <div id="profile-menu" className="hidden absolute right-0 top-full mt-1 bg-[#111] border border-gray-700 rounded-lg overflow-hidden z-20 min-w-[150px] shadow-lg">
                    {profiles.map((p) => (
                      <button
                        key={p.id}
                        disabled={windowLayout.locked&&!profileStack.includes(p.id)}
                        onClick={() => { bringProfileToTop(p.id); document.getElementById('profile-menu')?.classList.add('hidden'); }}
                        className={`w-full text-left px-3 py-2 text-sm hover:bg-[#1a1a1a] disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                          activeProfile?.id === p.id ? 'text-[#FFD700] font-bold' : 'text-gray-300'
                        }`}
                      >
                        {p.name}
                        {profileStack.includes(p.id) && p.id !== activeProfileId && (
                          <span className="text-gray-600 text-[10px] ml-1">stacked</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            <div className="mt-2 flex items-center justify-between gap-2">
              <button onClick={() => openChatWorkspace(true)} title="New chat window" className="ml-auto inline-flex items-center gap-1.5 rounded border border-gray-700 px-2 py-1 text-xs text-gray-300 hover:border-[#FFD700]/50 hover:text-[#FFD700]">
                New window <span aria-hidden="true">↗</span>
              </button>
            </div>
          </div>

        </div>

        {/* Filter chips */}
        <div className="flex flex-wrap gap-1.5 px-3 py-2 border-b border-gray-800">
          {FILTERS.map((f) => {
            const hasUnread = (unreadByType[f.value] || 0) > 0;
            const isActive = filter === f.value;
            return (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors relative ${
                isActive
                  ? 'bg-[#FFD700]/20 border-[#FFD700] text-[#FFD700]'
                  : hasUnread
                    ? 'bg-[#FFD700]/10 border-[#FFD700]/50 text-[#FFD700]/80 animate-pulse'
                    : 'bg-[#111] border-gray-700 text-gray-400 hover:border-gray-500'
              }`}
            >
              {f.label}
              {hasUnread && !isActive && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#FFD700]" />
              )}
            </button>
            );
          })}
        </div>

        {/* New conversation button — starting a DM is a sendChat action */}
        {canSendChat && (
        <div className="px-3 py-2 border-b border-gray-800">
          <button
            onClick={() => { setShowDriverPicker(!showDriverPicker); if (!showDriverPicker) loadDrivers(); }}
            aria-expanded={showDriverPicker}
            aria-controls="new-conversation-list"
            className={`w-full py-2 rounded-lg border text-sm font-semibold transition-colors ${
              showDriverPicker ? 'bg-[#FFD700]/20 border-[#FFD700] text-[#FFD700]' : 'bg-[#FFD700]/10 border-[#FFD700]/30 text-[#FFD700] hover:bg-[#FFD700]/20'
            }`}
          >
            {showDriverPicker ? 'Close conversation list' : 'New conversation'}
          </button>
        </div>
        )}

        {/* Direct driver picker */}
        {showDriverPicker ? (
          <div id="new-conversation-list" className="flex-1 overflow-y-auto bg-[#0d0d0d]">
            <div className="p-3 text-sm border-b border-gray-800">
              <label htmlFor="conversation-scope">Conversation audience</label>
              <select id="conversation-scope" value={newConversationScope} onChange={e => setNewConversationScope(e.target.value as 'dispatch' | 'private')} className="w-full mt-2 p-2 bg-[#222] rounded">
                <option value="dispatch">Dispatch team — all authorized dispatchers</option>
                <option value="private">Private — only you and this driver</option>
              </select>
              <p className="text-xs text-gray-400 mt-2">Click a driver to use an empty square, or drag to choose one.</p>
              <p className="text-xs text-gray-400 mt-2">{newConversationScope === 'private' ? 'Private chats cannot be saved in shared monitor profiles. Level reports stay in Dispatch team.' : 'One conversation per driver, across shifts. Level reports appear here.'}</p>
            </div>
            <input
              type="text"
              value={driverSearch}
              onChange={(e) => setDriverSearch(e.target.value)}
              placeholder="Search drivers..."
              className="w-full px-3 py-2 bg-transparent text-white text-sm placeholder-gray-500 border-b border-gray-800 focus:outline-none sticky top-0 bg-[#0d0d0d] z-10"
              autoFocus
            />
            {filteredDrivers.map((d) => {
              const hasThread = driversWithThreads.has(d.hash);
              return (
              <div
                key={d.hash}
                data-chat-driver={d.hash}
                {...gridDrag.handles({threadId:'',driverId:d.hash,title:d.name,audience:newConversationScope,scope:placementScope},lockBusy)}
                onClick={() => {void openDriverConversation(d.hash,d.name,newConversationScope);}}
                onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();void openDriverConversation(d.hash,d.name,newConversationScope);}}}
                tabIndex={0}
                title="Click to open in an empty square, or drag to choose a square. On touchscreens, press and hold to drag."
                style={{userSelect:'none',WebkitTouchCallout:'none'}}
                className={`w-full text-left px-3 py-3 text-sm hover:bg-[#FFD700]/10 hover:text-white cursor-pointer transition-colors border-b border-gray-800/30 flex items-center justify-between ${hasThread ? 'text-gray-500' : 'text-gray-300'}`}
                role="button"
              >
                <span>{d.name}</span>
                {hasThread && <span className="text-[10px] text-gray-600">open</span>}
              </div>
              );
            })}
            {filteredDrivers.length === 0 && (
              <p className="px-3 py-4 text-xs text-gray-600 text-center">No drivers found</p>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto">
            {filteredThreads.length === 0 && (
              <div className="text-center py-12 text-gray-600">
                <p className="text-sm">No active conversations</p>
              </div>
            )}
            {filteredThreads.map((thread) => {
              const unread = isThreadUnread(thread, myParticipantId);
              const isOpen = activeThreadIds.includes(thread.id);
              return (
                <button
                  key={thread.id}
                  data-chat-list-thread={thread.id}
                  title="Click to open, or drag to a grid position. On touchscreens, press and hold to drag."
                  {...gridDrag.handles({threadId:thread.id,title:getTitle(thread),scope:`${companyId}:${activeProfileId}:${gridLayout.label}`},lockBusy)}
                  style={{userSelect:'none',WebkitTouchCallout:'none'}}
                  onClick={(e) => {
                    e.stopPropagation();

                    // 1. Already visible in current profile? Just highlight that pane.
                    const existingIdx = openPanes.findIndex(p => p === thread.id);
                    if (existingIdx >= 0) {
                      setHighlightedPane(existingIdx);
                      return;
                    }

                    // 2. Thread in another stacked profile (not the current one)? Bring that profile to top.
                    const ownerProfiles = (threadToProfiles.get(thread.id) || []).filter(pid => pid !== activeProfileId&&(!windowLayout.locked||profileStack.includes(pid)));
                    if (ownerProfiles.length > 0) {
                      const inStack = ownerProfiles.sort((a, b) => profileStack.indexOf(b) - profileStack.indexOf(a));
                      bringProfileToTop(inStack[0]);
                      return;
                    }

                    // A click never displaces another conversation, including an unlocked one.
                    placeConversation(thread.id,getTitle(thread));
                  }}
                  className={`w-full text-left px-3 py-3 border-b border-gray-800/50 hover:bg-[#111] transition-colors ${
                    isOpen ? 'bg-[#111] border-l-2 border-l-[#FFD700]' : ''
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-base">{threadTypeIcon(thread.type)}</span>
                    <span className={`flex-1 text-sm truncate ${unread ? 'text-white font-bold' : 'text-gray-300'}`}>
                      {getTitle(thread)}
                    </span>
                    <span className={`text-[10px] ${unread ? 'text-[#FFD700]' : 'text-gray-600'}`}>
                      {thread.permanent && !thread.lastMessage ? '' : formatChatTime(thread.lastMessage?.timestamp || thread.updatedAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 ml-6">
                    <span className="text-xs text-gray-500 truncate flex-1">
                      {thread.type === 'whatsapp_levels' ? 'Browse processed pulls by well or driver' : thread.lastMessage?.text || 'No messages'}
                    </span>
                    {unread && <span className="w-2 h-2 rounded-full bg-[#FFD700] flex-shrink-0" />}
                  </div>
                  <div className="flex items-center gap-2 ml-6 mt-0.5">
                    <span className="text-[9px] text-gray-600 uppercase tracking-wider">
                      {chatAudienceLabel(thread)}
                    </span>
                    {!thread.permanent && thread.type !== 'direct' && canSendChat && (
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (!hasCapability(user, 'sendChat', userCompany)) {
                            setToastMsg('You do not have permission to change broadcast.');
                            return;
                          }
                          const db = getFirestoreDb();
                          if (!db) return;
                          try {
                            await staffChatCall({ action: 'broadcast', companyId, threadId: thread.id, broadcast: !(thread as any).broadcast });
                          } catch (err) {
                            console.error('[ChatPage] broadcast toggle failed', err);
                            setToastMsg('Could not change broadcast. Check your access.');
                          }
                        }}
                        className={`text-[9px] px-1.5 py-0.5 rounded transition-colors ${
                          (thread as any).broadcast
                            ? 'bg-[#FFD700]/15 text-[#FFD700]'
                            : 'text-gray-700 hover:text-gray-400'
                        }`}
                        title={(thread as any).broadcast ? 'Broadcast ON' : 'Click to enable broadcast'}
                      >
                        {(thread as any).broadcast ? '📢 BROADCAST' : '📢'}
                      </button>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {setupMode&&<aside data-chat-settings-panel aria-label="Profile settings" className="flex min-h-0 flex-col border-r border-gray-800 bg-[#0d0d0d]">
        <div className="flex items-center justify-between gap-2 p-3 border-b border-gray-700 shrink-0">
          <h2 className="text-sm font-bold text-[#FFD700]">Profile settings</h2>
          <button aria-label="Close profile settings" onClick={()=>setSetupMode(false)} className="text-gray-400 hover:text-white px-2">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <p className="text-xs text-gray-400 px-3 pt-3">Click or drag from the list into an empty square. Lock the chat position to save it.</p>
          {/* Setup panel — profiles + grid size + instructions */}
          {setupMode && (
            <div className="space-y-3 p-3">
              {/* Profile list */}
              <div className="bg-[#111] border border-gray-700 rounded-lg overflow-hidden">
                <div className="px-2 py-1.5 border-b border-gray-800">
                  <p className="text-[10px] text-gray-500 uppercase tracking-wider">Profiles</p>
                </div>
                {profiles.map((p) => (
                  <div key={p.id} className={`flex items-center justify-between px-3 py-2 hover:bg-[#1a1a1a] cursor-pointer ${
                    activeProfile?.id === p.id ? 'bg-[#FFD700]/10' : ''
                  }`}>
                    <span
                      className={`text-sm flex-1 ${activeProfile?.id === p.id ? 'text-[#FFD700] font-bold' : 'text-gray-300'}`}
                      onClick={() => bringProfileToTop(p.id)}
                    >
                      {p.name} <span className="text-[10px] text-gray-600">{p.gridLayout}</span>
                    </span>
                    <button disabled={windowLayout.locked} onClick={() => deleteProfile(p.id)} className="text-gray-600 hover:text-red-400 text-xs px-1" title="Delete profile">✕</button>
                  </div>
                ))}
                <div className="p-2 border-t border-gray-800">
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      placeholder="New profile name..."
                      disabled={windowLayout.locked}
                      className="flex-1 bg-[#0a0a0a] border border-gray-700 rounded px-2 py-1 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#FFD700]/50"
                      onKeyDown={(e) => { if (e.key === 'Enter' && newProfileName.trim()) createProfile(newProfileName, gridLayout.label); }}
                    />
                    <button
                      disabled={windowLayout.locked}
                      onClick={() => newProfileName.trim() && createProfile(newProfileName, gridLayout.label)}
                      className="px-2 py-1 rounded bg-[#FFD700]/20 text-[#FFD700] text-xs font-semibold hover:bg-[#FFD700]/30"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {activeProfile && (
                <>
                  {/* Profile type */}
                  <div className="bg-[#111] border border-gray-700 rounded-lg p-2">
                    <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">Profile Type</p>
                    <div className="flex flex-wrap gap-1">
                      {(['direct', 'shift', 'well', 'project', 'service_group'] as FilterKey[]).map((t) => (
                        <button
                          key={t}
                          onClick={() => saveProfileType(t)}
                          className={`px-2 py-1 rounded text-xs font-semibold border transition-colors ${
                            activeProfile.threadType === t
                              ? 'bg-[#FFD700]/20 border-[#FFD700] text-[#FFD700]'
                              : 'bg-[#0a0a0a] border-gray-700 text-gray-400 hover:border-gray-500'
                          }`}
                        >
                          {t === 'service_group' ? 'Crew' : t === 'direct' ? 'Direct' : t.charAt(0).toUpperCase() + t.slice(1)}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-gray-500 mt-2">Choose a type to filter slot choices. Click the selected type again for all chats.</p>
                  </div>

                  {/* Grid size */}
                  <div className="bg-[#111] border border-gray-700 rounded-lg p-2">
                    <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">Grid Size</p>
                    <div className="grid grid-cols-5 gap-1">
                      {GRID_LAYOUTS.map((layout) => (
                        <button
                          key={layout.label}
                          onClick={() => saveProfileLayout(layout.label)}
                          className={`px-1.5 py-1 rounded text-xs font-mono transition-colors ${
                            gridLayout.label === layout.label
                              ? 'bg-[#FFD700]/20 border border-[#FFD700] text-[#FFD700]'
                              : 'bg-[#0a0a0a] border border-gray-700 text-gray-400 hover:border-gray-500 hover:text-white'
                          }`}
                        >
                          {layout.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-gray-500 mt-2">
                      {activeProfile.threadType === 'direct'
                        ? 'Click grid slots to assign drivers'
                        : 'Click grid slots to assign chats'}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

        </div>
      </aside>}
      <style jsx>{`
        [data-chat-settings-panel]{width:288px;flex-shrink:0;}
        @media(max-width:1100px){[data-chat-settings-panel]{position:fixed;right:0;top:0;bottom:0;z-index:50;max-width:calc(100vw - 16px);border-left:1px solid #374151;}}
      `}</style>

      {/* Right: Profile tab strip + Chat Grid */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div data-chat-window-layout className="flex items-center gap-1 bg-[#0d0d0d] border-b border-gray-800 px-2 py-1 shrink-0">
          <div className="flex flex-1 min-w-0 gap-1 overflow-x-auto" role="tablist" aria-label="Open monitor profiles">
            {profileStack.map(pid=>{const p=profiles.find(row=>row.id===pid);if(!p)return null;const pinned=windowLayout.pinnedIds.includes(pid);return <div key={pid} data-window-profile={pid} className={`flex items-center gap-1 rounded px-2 py-1 shrink-0 ${pid===activeProfileId?'bg-[#211e08] text-[#FFD700]':'text-gray-400'}`}>
              <button role="tab" aria-selected={pid===activeProfileId} onClick={()=>bringProfileToTop(pid)} className="text-xs">{p.name}</button>
              <button title={pinned?'Unlock profile in this tab':'Lock profile in this tab'} aria-label={`${pinned?'Unlock':'Lock'} ${p.name} in this tab`} onClick={()=>toggleWindowProfilePin(pid)} className="text-xs px-1">{pinned?'🔒':'🔓'}</button>
              <button title="Remove profile from this tab" aria-label={`Remove ${p.name} from this tab`} disabled={windowLayout.locked&&pinned} onClick={()=>removeWindowProfile(pid)} className="text-xs px-1 disabled:opacity-25 disabled:cursor-not-allowed hover:text-red-400">×</button>
            </div>;})}
            {!profileStack.length&&<span className="text-xs text-gray-500 py-1">No profiles open</span>}
          </div>
          <button aria-label={windowLayout.locked?'Unlock tab layout':'Lock tab layout'} title={windowLayout.locked?'Unlock this tab to add or remove profiles freely':'Keep this tab’s current profiles; switching remains available'} disabled={lockBusy} onClick={toggleWindowLock} className={`shrink-0 text-xs px-2 py-1 rounded border ${windowLayout.locked?'text-[#FFD700] border-[#FFD700]/40':'text-gray-400 border-gray-700'}`}>{windowLayout.locked?'🔒 Tab locked':'🔓 Tab unlocked'}</button>
        </div>

      {gridDrag.drag&&<div className="fixed z-[90] pointer-events-none rounded border border-[#FFD700] bg-[#222] px-3 py-2 text-sm text-[#FFD700] shadow-xl" style={{left:gridDrag.drag.x+14,top:gridDrag.drag.y+14,maxWidth:280}}>{gridDrag.drag.payload.title}</div>}
      {lockRequest&&<div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={()=>{if(!lockBusy)setLockRequest(null);}}>
        <section ref={lockDialogRef} style={{maxHeight:'90dvh',overflowY:'auto'}} role="dialog" aria-modal="true" aria-labelledby="chat-lock-title" className="w-full max-w-md rounded-xl border border-gray-700 bg-[#151515] p-5 shadow-xl" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&!lockBusy)setLockRequest(null);}}>
          <h2 id="chat-lock-title" className="font-bold text-[#FFD700] mb-2">Lock chat position</h2>
          <p className="text-sm text-gray-300 mb-4">{lockRequest.assignment.threadTitle||lockRequest.assignment.driverName||'Chat'}</p>
          <label className="block text-sm mb-3">Monitor profile
            <select autoFocus aria-label="Monitor profile" disabled={lockBusy} value={lockProfileChoice} onChange={e=>chooseLockProfile(e.target.value)} className="block w-full mt-1 bg-[#222] border border-gray-600 rounded p-2">
              {profiles.map(p=><option key={p.id} value={p.id} disabled={windowLayout.locked&&!profileStack.includes(p.id)}>{p.name}</option>)}<option value="" disabled={windowLayout.locked}>Create a new profile…</option>
            </select>
          </label>
          {!lockProfileChoice&&<>
            <label className="block text-sm mb-3">Profile name<input aria-label="Profile name" maxLength={120} disabled={lockBusy} value={lockName} onChange={e=>setLockName(e.target.value)} className="block w-full mt-1 bg-[#222] border border-gray-600 rounded p-2"/></label>
            <label className="block text-sm mb-3">Grid size<select aria-label="Grid size" disabled={lockBusy} value={lockLayout} onChange={e=>{setLockLayout(e.target.value);setLockPosition(0);}} className="block w-full mt-1 bg-[#222] border border-gray-600 rounded p-2">{GRID_LAYOUTS.map(l=><option key={l.label}>{l.label}</option>)}</select></label>
          </>}
          <label className="block text-sm mb-3">Position<select aria-label="Position" disabled={lockBusy} value={lockPosition} onChange={e=>setLockPosition(Number(e.target.value))} className="block w-full mt-1 bg-[#222] border border-gray-600 rounded p-2">
            <option value={-1} disabled>Choose an open position</option>
            {(()=>{const target=profiles.find(p=>p.id===lockProfileChoice),layout=GRID_LAYOUTS.find(l=>l.label===(target?.gridLayout||lockLayout))||GRID_LAYOUTS[3];return Array.from({length:layout.cols*layout.rows},(_,i)=>{const occupied=!!target?.slots[i]&&!sameAssignment(target.slots[i],lockRequest.assignment)||target?.id===activeProfileId&&!!tempSlots[i]&&!sameAssignment(tempSlots[i],lockRequest.assignment);return <option key={i} value={i} disabled={occupied}>Row {Math.floor(i/layout.cols)+1}, column {i%layout.cols+1}{occupied?' — occupied':''}</option>;});})()}
          </select></label>
          <p className="text-xs text-gray-400 mb-3">Profiles remain available in Settings for editing. Unlock a chat before dragging it to another position.</p>
          {lockError&&<p role="alert" className="text-sm text-red-400 mb-3">{lockError}</p>}
          <div className="flex justify-end gap-2"><button disabled={lockBusy} onClick={()=>setLockRequest(null)} className="px-3 py-2 rounded border border-gray-600">Cancel</button><button disabled={lockBusy||lockPosition<0||!lockProfileChoice&&!lockName.trim()} onClick={confirmSlotLock} className="px-3 py-2 rounded bg-[#FFD700] text-black disabled:opacity-50">{lockBusy?'Saving position…':'Save and lock'}</button></div>
        </section>
      </div>}

      {showFullGridNotice&&<div className="fixed inset-0 z-[85] bg-black/70 flex items-center justify-center p-4" onClick={()=>setShowFullGridNotice(false)}>
        <section role="alertdialog" aria-modal="true" aria-labelledby="full-grid-title" className="max-w-md rounded-xl border border-gray-600 bg-[#151515] p-5 text-sm shadow-xl" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')setShowFullGridNotice(false);}}>
          <h2 id="full-grid-title" className="text-[#FFD700] font-bold text-lg mb-3">This profile grid is full</h2>
          <p className="text-gray-200">To add a conversation, unlock and close a chat, increase Grid Size in Settings, switch profiles, or open a new window.</p>
          <p className="text-gray-400 mt-2">To add another profile to this tab, unlock the tab layout first.</p>
          <div className="flex flex-wrap justify-end gap-2 mt-4">
            <button className="border border-gray-600 rounded px-3 py-2" onClick={()=>{setShowFullGridNotice(false);setShowDriverPicker(false);setSetupMode(true);}}>Settings</button>
            <button className="border border-gray-600 rounded px-3 py-2" onClick={()=>{openChatWorkspace(true);setShowFullGridNotice(false);}}>New window</button>
            <button autoFocus className="bg-[#FFD700] text-black rounded px-3 py-2" onClick={()=>setShowFullGridNotice(false)}>Got it</button>
          </div>
        </section>
      </div>}

      {/* Toast notification */}
      {toastMsg && (
        <div className="fixed top-4 right-4 z-50 bg-[#FFD700] text-black px-4 py-2 rounded-lg shadow-lg text-sm font-medium animate-pulse">
          {toastMsg}
        </div>
      )}

      <div className="flex-1 overflow-hidden relative" style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${gridCols}, 1fr)`,
        gridTemplateRows: `repeat(${gridRows}, 1fr)`,
        gap: '1px',
        background: '#1a1a1a',
      }}>

        {Array.from({length:maxPanes},(_,i)=>slots[i]||null).map((slot, index) => {
          const threadId = openPanes[index];
          const thread = threadId ? threads.find((t) => t.id === threadId) : null;
          const msgs = threadId ? (paneMessages[threadId] || []) : [];
          const inputText = threadId ? (paneInputs[threadId] || '') : '';
          const lastMsg = msgs[msgs.length - 1];
          const hasUnread = thread?.type !== 'whatsapp_levels' && lastMsg && lastMsg.senderId !== myParticipantId;

          const pane=(()=>{
          // Setup mode — show slot assignment UI
          if (setupMode && (!threadId || slotPickerIndex===index)) {
            const profileType = activeProfile?.threadType || 'all';
            const isDirectProfile = profileType === 'direct';
            const slotLabel = slot?.driverName || slot?.threadTitle || null;
            // Group threads matching this profile type
            const matchingThreads = threads.filter((t) => (profileType === 'all' || t.type === profileType) && t.status !== 'archived');
            const assignedThreadIds = new Set(slots.filter(Boolean).map((s) => s!.threadId).filter(Boolean));

            return (
              <div key={index} className="flex flex-col items-center justify-center bg-[#0a0a0a] border border-dashed border-gray-700 relative">
                <p className="text-[10px] text-gray-600 absolute top-2 left-3">Slot {index + 1}</p>
                {slotLabel ? (
                  <div className="text-center">
                    <p className="text-sm font-bold text-[#FFD700]">{slotLabel}</p>
                    <div className="flex gap-2 mt-2">
                      <button
                        onClick={() => { setSlotPickerIndex(index); if (isDirectProfile || profileType === 'all') loadDrivers(); }}
                        className="text-xs px-2 py-1 rounded bg-[#1a1a1a] border border-gray-700 text-gray-400 hover:text-white"
                      >
                        Change
                      </button>
                      <button
                        onClick={() => assignSlot(index, null)}
                        className="text-xs px-2 py-1 rounded bg-[#1a1a1a] border border-gray-700 text-gray-400 hover:text-red-400"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => { setSlotPickerIndex(index); if (isDirectProfile || profileType === 'all') loadDrivers(); }}
                    className="text-sm text-gray-500 hover:text-[#FFD700] transition-colors"
                  >
                    + {isDirectProfile ? 'Assign Driver' : 'Assign Chat'}
                  </button>
                )}

                {/* Inline picker for this slot */}
                {slotPickerIndex === index && (
                  <div className="absolute inset-0 bg-[#0a0a0a]/95 z-10 flex flex-col overflow-hidden rounded">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-gray-800">
                      <p className="text-xs text-gray-400">Assign to Slot {index + 1}</p>
                      <button onClick={() => { setSlotPickerIndex(null); setGroupName(''); setGroupMembers([]); setGroupBroadcast(false); }} className="text-gray-400 hover:text-white text-sm px-1.5 py-0.5 rounded hover:bg-gray-700 transition-colors">✕ Close</button>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                      {(isDirectProfile || profileType === 'all') && (
                        // Driver picker for direct profiles
                        drivers.filter((d) => !assignedHashes.has(d.hash) || d.hash === slot?.driverHash).map((d) => (
                          <div
                            key={d.hash}
                            onClick={() => assignSlot(index, { driverHash: d.hash, driverName: d.name })}
                            className="px-3 py-2 text-sm text-gray-300 hover:bg-[#FFD700]/10 hover:text-white cursor-pointer border-b border-gray-800/30"
                          >
                            {d.name}
                          </div>
                        ))
                      )}
                      {!isDirectProfile && (
                        // Thread picker + inline create for group profiles
                        <>
                          {matchingThreads.filter((t) => !assignedThreadIds.has(t.id) || t.id === slot?.threadId).map((t) => (
                            <div
                              key={t.id}
                              onClick={() => assignSlot(index, { threadId: t.id, threadTitle: t.title })}
                              className="px-3 py-2 text-sm text-gray-300 hover:bg-[#FFD700]/10 hover:text-white cursor-pointer border-b border-gray-800/30"
                            >
                              {t.title} <span className="text-[10px] text-gray-600">({t.participants?.length || 0})</span>
                            </div>
                          ))}
                          {/* Inline group creation */}
                          {profileType !== 'all' && <div className="p-2 border-t border-gray-700">
                            <input
                              type="text"
                              value={groupName}
                              onChange={(e) => setGroupName(e.target.value)}
                              placeholder="New group name..."
                              className="w-full bg-[#1a1a1a] border border-gray-700 rounded px-2 py-1 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#FFD700]/50 mb-1"
                            />
                            {/* Member chips */}
                            {groupMembers.length > 0 && (
                              <div className="flex flex-wrap gap-1 mb-1">
                                {groupMembers.map((m) => (
                                  <span key={m.hash} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FFD700]/15 text-[#FFD700] text-[10px]">
                                    {m.name.split(' ')[0]}
                                    <button onClick={() => setGroupMembers((prev) => prev.filter((p) => p.hash !== m.hash))} className="hover:text-red-400">✕</button>
                                  </span>
                                ))}
                              </div>
                            )}
                            {/* Broadcast toggle */}
                            <button
                              onClick={() => setGroupBroadcast(!groupBroadcast)}
                              className={`w-full flex items-center justify-between py-1 px-1 rounded text-[10px] mb-1 ${groupBroadcast ? 'text-[#FFD700]' : 'text-gray-600'}`}
                            >
                              <span>Broadcast (no replies)</span>
                              <span>{groupBroadcast ? '📢' : '💬'}</span>
                            </button>
                            {/* Driver list */}
                            <div className="max-h-24 overflow-y-auto border border-gray-800 rounded mb-1">
                              {drivers.filter((d) => !groupMembers.some((m) => m.hash === d.hash)).map((d) => (
                                <div
                                  key={d.hash}
                                  onClick={() => setGroupMembers((prev) => [...prev, { hash: d.hash, name: d.name }])}
                                  className="px-2 py-1 text-[11px] text-gray-400 hover:bg-[#FFD700]/10 hover:text-white cursor-pointer border-b border-gray-800/30"
                                >
                                  + {d.name}
                                </div>
                              ))}
                            </div>
                            <div className="flex gap-1">
                              <button
                                onClick={() => { setSlotPickerIndex(null); setGroupName(''); setGroupMembers([]); setGroupBroadcast(false); }}
                                className="flex-1 py-1 rounded text-xs font-semibold bg-gray-700 text-gray-300 hover:bg-gray-600 transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={async () => {
                                  if (!groupName.trim() || groupMembers.length === 0) return;
                                  if (!hasCapability(user, 'sendChat', userCompany)) {
                                    setToastMsg('You do not have permission to create group chats.');
                                    return;
                                  }
                                  setGroupType(profileType as ThreadType);
                                  const db = getFirestoreDb();
                                  if (!db) return;
                                  try {
                                    const result = await staffChatCall({ action: 'group', companyId, requestId: chatIntentId(), type: profileType,
                                      title: groupName.trim(), driverIds: groupMembers.map(member => member.hash), broadcast: groupBroadcast });
                                    const threadRef = { id: result.threadId };
                                    assignSlot(index, { threadId: threadRef.id, threadTitle: groupName.trim() });
                                  } catch (err) {
                                    console.error('[ChatPage] inline createGroup failed', err);
                                    setToastMsg('Could not create group chat. Check your access.');
                                  }
                                }}
                                disabled={!groupName.trim() || groupMembers.length === 0 || !canSendChat}
                                className={`flex-1 py-1 rounded text-xs font-semibold ${
                                  groupName.trim() && groupMembers.length > 0 && canSendChat ? 'bg-[#FFD700] text-black' : 'bg-gray-800 text-gray-600'
                                }`}
                              >
                                Create + Assign ({groupMembers.length})
                              </button>
                            </div>
                          </div>}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          }

          // Empty slot — no driver assigned AND no temp thread
          if (!slot && !threadId) {
            return (
              <div key={index} className="bg-[#0a0a0a] flex items-center justify-center">
                <p className="text-gray-600 text-xs">{gridDrag.drag?'Drop chat here':'Open'}</p>
              </div>
            );
          }

          // Assigned slot but no thread yet (profile has driver hash but no chat thread exists)
          if (!threadId && slot) {
            const slotLabel = slot.driverName || slot.threadTitle || 'Unlinked';
            return (
              <div key={index} className="flex flex-col min-w-0 min-h-0 bg-[#0a0a0a]">
                <div className="flex items-center justify-between px-3 py-2 border-b border-gray-800 bg-[#0d0d0d] flex-shrink-0">
                  <p className="text-sm font-bold text-gray-500 truncate">{slotLabel}</p>
                </div>
                <div className="flex-1 flex items-center justify-center">
                  <div className="text-center">
                    <p className="text-gray-700 text-xs">No messages yet</p>
                    {slot.driverHash && (
                      <button
                        onClick={async () => {
                          await ensureDriverThread(slot.driverHash!, slot.driverName!);
                        }}
                        className="mt-2 text-xs text-[#FFD700]/60 hover:text-[#FFD700] transition-colors"
                      >
                        Start conversation
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          }

          if(!threadId)return null;
          // Active chat pane
          return (
            <div key={index} className={`flex flex-col min-w-0 min-h-0 bg-[#0a0a0a] transition-all ${
              highlightedPane === index ? 'ring-2 ring-[#FFD700] ring-inset' : ''
            }`}>
              {/* Header: drag here; message text retains native selection. */}
              <div {...gridDrag.handles({threadId:threadId!,title:thread?getTitle(thread):'Chat',scope:`${companyId}:${activeProfileId}:${gridLayout.label}`},!tempSlots[index]||lockBusy)}
                title={tempSlots[index]?'Drag to move; on touchscreens, press and hold to drag.':'Unlock this chat to move it.'}
                data-chat-drag-header={threadId} style={{userSelect:'none',WebkitTouchCallout:'none',cursor:tempSlots[index]?'grab':'default'}} className={`flex items-center justify-between px-3 py-2 border-b flex-shrink-0 transition-colors ${
                hasUnread ? 'bg-[#FFD700]/10 border-[#FFD700]/40' : highlightedPane === index ? 'bg-[#FFD700]/20 border-[#FFD700]/60' : 'bg-[#0d0d0d] border-gray-800'
              }`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">{thread ? threadTypeIcon(thread.type) : ''}</span>
                    <p className={`text-sm font-bold truncate ${hasUnread ? 'text-[#FFD700]' : 'text-white'}`}>
                      {/* Title fallback chain:
                          1. thread (via participants query) — preferred
                          2. persisted slot's saved title (group or driver slot)
                          3. overlaid temp slot's saved title
                          4. 'Thread' sentinel so an orphan pane is never blank
                         Threads where the admin isn't listed in participants
                         won't appear in threads[] but CAN still be a pinned
                         pane via the profile's chat_monitors slot — that's
                         why slot.threadTitle matters. */}
                      {thread
                        ? getTitle(thread)
                        : (slot?.threadTitle
                          || slot?.driverName
                          || tempSlots[index]?.threadTitle
                          || tempSlots[index]?.driverName
                          || 'Thread')}
                    </p>
                    {hasUnread && <span className="w-2 h-2 rounded-full bg-[#FFD700] animate-pulse flex-shrink-0" />}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {/* Slot lock: temp slots show open lock, click to persist to profile */}
                  {(() => {
                    const isTemp = !!tempSlots[index];
                    const unlockSlot = async () => {
                      // Move persisted slot to temp (remove from Firestore)
                      const currentSlot = slots[index];
                      if (!currentSlot) return;
                      const scope = slotScopeRef.current;
                      const newSlots = [...slots];
                      newSlots[index] = null;
                      setSavingSlots(prev => ({ ...prev, [index]: true }));
                      const saved = await saveProfileSlots(newSlots);
                      if (slotScopeRef.current !== scope) return;
                      if (saved) {
                        setTempSlots(prev => ({ ...prev, [index]: currentSlot }));
                        setPendingSlotUnlocks(prev=>({...prev,[index]:currentSlot}));
                      }
                      setSavingSlots(prev => ({ ...prev, [index]: false }));
                    };
                    const removeTemp = () => {
                      setTempSlots(prev => { const next = { ...prev }; delete next[index]; return next; });
                    };
                    return (
                      <>
                        {/* Locking/unlocking a slot persists shared profile config
                            (chat_monitors) — gate on manageCompany. removeTemp is
                            local-only state, so it stays available to anyone. */}
                        {canManageProfiles && (
                        <button
                          onClick={isTemp ? ()=>requestSlotLock(index,tempSlots[index]) : unlockSlot}
                          disabled={lockBusy || Object.values(savingSlots).some(Boolean) || Object.keys(pendingSlotUnlocks).length > 0}
                          className={`text-xs px-1 py-0.5 rounded transition-colors ${
                            isTemp ? 'text-gray-500 hover:text-[#FFD700]' : 'text-[#FFD700]/60 hover:text-[#FFD700]'
                          }`}
                          title={lockBusy&&lockRequest?.index===index || savingSlots[index] || pendingSlotUnlocks[index] ? 'Saving chat position' : isTemp ? 'Lock to this profile slot' : 'Unlock (temporary)'}
                        >
                          {isTemp ? '🔓' : '🔒'}
                        </button>
                        )}
                        {isTemp && (
                          <button
                            onClick={removeTemp}
                            className="text-gray-600 hover:text-red-400 text-xs px-0.5 transition-colors"
                            title="Close temporary chat"
                          >
                            ✕
                          </button>
                        )}
                      </>
                    );
                  })()}
                  {thread && !thread.permanent && thread.type !== 'direct' && canSendChat && (
                    <button
                      onClick={() => { setManagingThreadId(managingThreadId === threadId ? null : threadId); loadDrivers(); }}
                      className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                        managingThreadId === threadId ? 'text-[#FFD700] bg-[#FFD700]/10' : 'text-gray-600 hover:text-white'
                      }`}
                      title="Manage members"
                    >
                      {thread.participants?.length || 0}
                    </button>
                  )}
                  {thread && !thread.permanent && thread.type !== 'direct' && canSendChat && (
                    <button
                      onClick={async () => {
                        if (!hasCapability(user, 'sendChat', userCompany)) {
                          setToastMsg('You do not have permission to change broadcast.');
                          return;
                        }
                        const db = getFirestoreDb();
                        if (!db) return;
                        try {
                          await staffChatCall({ action: 'broadcast', companyId, threadId, broadcast: !(thread as any).broadcast });
                        } catch (err) {
                          console.error('[ChatPage] broadcast toggle failed', err);
                          setToastMsg('Could not change broadcast. Check your access.');
                        }
                      }}
                      className={`text-xs px-1 py-0.5 rounded transition-colors ${
                        (thread as any).broadcast ? 'text-[#FFD700] bg-[#FFD700]/10' : 'text-gray-600 hover:text-gray-400'
                      }`}
                      title={(thread as any).broadcast ? 'Broadcast ON — drivers can\'t reply' : 'Broadcast OFF — drivers can reply'}
                    >
                      {(thread as any).broadcast ? '📢' : '💬'}
                    </button>
                  )}
                  {!thread?.permanent && <button
                    onClick={() => archiveThread(threadId)}
                    className="text-gray-600 hover:text-[#FFD700] p-1 transition-colors"
                    title="Archive chat"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="21 8 21 21 3 21 3 8" /><rect x="1" y="3" width="22" height="5" /><line x1="10" y1="12" x2="14" y2="12" />
                    </svg>
                  </button>}
                </div>
              </div>

              {/* Member management panel */}
              {managingThreadId === threadId && thread && !thread.permanent && thread.type !== 'direct' && (
                <div className="border-b border-gray-800 bg-[#0d0d0d] px-3 py-2 flex-shrink-0 max-h-32 overflow-y-auto">
                  <div className="flex flex-wrap gap-1 mb-1">
                    {(thread.participants || []).filter((p: string) => p.startsWith('driver:')).map((pid: string) => {
                      const name = thread.participantNames?.[pid] || pid;
                      return (
                        <span key={pid} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1a1a1a] text-[10px] text-gray-300">
                          {name.split(' ')[0]}
                          <button
                            onClick={async () => {
                              if (!hasCapability(user, 'sendChat', userCompany)) {
                                setToastMsg('You do not have permission to edit members.');
                                return;
                              }
                              const db = getFirestoreDb();
                              if (!db) return;
                              const newParticipants = (thread.participants || []).filter((p: string) => p !== pid);
                              const newNames = { ...(thread.participantNames || {}) };
                              delete newNames[pid];
                              try {
                                await staffChatCall({ action: 'members', companyId, threadId, driverIds: newParticipants.filter(p => p.startsWith('driver:')).map(p => p.slice(7)) });
                              } catch (err) {
                                console.error('[ChatPage] remove member failed', err);
                                setToastMsg('Could not remove member. Check your access.');
                              }
                            }}
                            className="text-gray-600 hover:text-red-400"
                          >✕</button>
                        </span>
                      );
                    })}
                  </div>
                  <select
                    className="w-full bg-[#1a1a1a] border border-gray-700 rounded px-2 py-1 text-xs text-gray-400"
                    value=""
                    onChange={async (e) => {
                      const d = drivers.find((dr) => dr.hash === e.target.value);
                      if (!d) return;
                      if (!hasCapability(user, 'sendChat', userCompany)) {
                        setToastMsg('You do not have permission to edit members.');
                        return;
                      }
                      const db = getFirestoreDb();
                      if (!db) return;
                      const pid = `driver:${d.hash}`;
                      if ((thread.participants || []).includes(pid)) return;
                      try {
                        await staffChatCall({ action: 'members', companyId, threadId, driverIds: [...(thread.participants || []).filter(p => p.startsWith('driver:')).map(p => p.slice(7)), d.hash] });
                      } catch (err) {
                        console.error('[ChatPage] add member failed', err);
                        setToastMsg('Could not add member. Check your access.');
                      }
                    }}
                  >
                    <option value="">+ Add driver...</option>
                    {drivers.filter((d) => !(thread.participants || []).includes(`driver:${d.hash}`)).map((d) => (
                      <option key={d.hash} value={d.hash}>{d.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Messages */}
              {thread?.type === 'whatsapp_levels' ? <WhatsappLevelsFeed key={companyId+':'+threadId} scope={`${companyId}:${threadId}`} messages={msgs} participantId={myParticipantId}/> : <>
              <ChatMessageViewport scope={`${companyId}:${threadId}`} messages={msgs} participantId={myParticipantId}
                onRead={threadId && !threadId.startsWith('announcements_') ? () => {void staffChatCall({action:'read',threadId,companyId}).catch(()=>{});} : undefined}>
                {msgs.map((msg) => {
                  if (msg.requiresAcknowledgement) return <AnnouncementMessage key={msg.id} message={msg} />;
                  const isMine = msg.senderId === myParticipantId;
                  const isSystem = msg.type === 'system';
                  const isLevelReport = msg.type === 'level_report';
                  const isPhoto = msg.type === 'photo' && (msg as any).photoUrl;
                  if (isSystem) {
                    return (
                      <div key={msg.id} data-chat-message-id={msg.id} className="flex justify-center my-1">
                        <div onContextMenu={selectChatMessageText} className="bg-[#1a1a1a] border border-gray-700 rounded-lg px-2 py-0.5">
                          <p data-chat-message-text className="text-gray-400 text-xs text-center select-text">{msg.text}</p>
                          <ChatMessageFooter message={msg} />
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={msg.id} data-chat-message-id={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                      <div onContextMenu={selectChatMessageText} className={`max-w-[80%] rounded-xl px-3 py-1.5 ${
                        isMine ? 'bg-[#FFD700] text-black rounded-br-sm' : 'bg-[#1a1a1a] text-gray-200 rounded-bl-sm'
                      }`}>
                        {!isMine && !isLevelReport && msg.senderName && <p className="text-[10px] font-semibold mb-0.5 text-[#FFD700]">{msg.senderName}</p>}
                        {isLevelReport && (
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="text-sm">💧</span>
                            <span className="text-[10px] font-bold tracking-wider text-[#FFD700] uppercase">Level Report</span>
                          </div>
                        )}
                        {isPhoto ? (
                          <a href={(msg as any).photoUrl} target="_blank" rel="noopener noreferrer">
                            <img src={(msg as any).photoUrl} alt="Photo" className="rounded-lg max-w-full max-h-32 cursor-pointer hover:opacity-80" />
                          </a>
                        ) : (
                          <p data-chat-message-text className="text-sm whitespace-pre-wrap break-words select-text">{msg.text}</p>
                        )}
                        <ChatMessageFooter message={msg} mine={isMine} />
                      </div>
                    </div>
                  );
                })}
              </ChatMessageViewport>

              {thread?.permanent && <p className="px-3 py-2 text-xs text-[#FFD700] bg-[#211d08]">Post to all drivers, including off shift. Each driver must acknowledge.</p>}
              {threadId?.startsWith('dispatch_')&&!thread?.permanent&&canSendChat&&<Priority value={priorities[threadId]||'normal'} change={v=>setPriorities(p=>({...p,[threadId]:v}))}/>}
              {/* Input */}
              <div className="flex items-center gap-2 px-2 py-1.5 border-t border-gray-800 bg-[#0d0d0d] flex-shrink-0">
                <div className="flex-1 flex items-end gap-1">
                  <textarea
                    value={inputText}
                    onChange={(e) => setPaneInputs((prev) => ({ ...prev, [threadId]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (canSendChat) sendInPane(threadId); } }}
                    placeholder={canSendChat ? (thread?.permanent ? 'Announcement to all drivers' : 'Shift+Enter for new line') : 'You do not have permission to send messages'}
                    rows={1}
                    disabled={!canSendChat}
                    className="flex-1 bg-[#1a1a1a] border border-gray-700 rounded-2xl px-3 py-1.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#FFD700]/50 resize-none overflow-y-auto disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ minHeight: '32px', maxHeight: '110px', fieldSizing: 'content' } as React.CSSProperties}
                  />
                  {inputText && (
                    <button
                      onClick={() => setPaneInputs((prev) => ({ ...prev, [threadId]: '' }))}
                      className="text-gray-500 hover:text-white text-xs pb-1.5 flex-shrink-0"
                      title="Clear"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <button
                  onClick={() => sendInPane(threadId)}
                  disabled={!inputText.trim() || !canSendChat}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors flex-shrink-0 ${
                    inputText.trim() && canSendChat ? 'bg-[#FFD700] text-black' : 'bg-gray-700 text-gray-500'
                  }`}
                >
                  ➤
                </button>
              </div>
              </>}
            </div>
          );
          })();
          return <div key={index} data-chat-slot={index} className={`min-w-0 min-h-0 grid ${gridDrag.drag?.target===index?'ring-2 ring-inset ring-[#FFD700]':''}`}>{pane}</div>;
        })}
      </div>
      </div>{/* end flex-col wrapper for tab strip + grid */}
    </div>
  );
}
