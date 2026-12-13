import { useState, useEffect, useRef } from 'react';
import { Eye, EyeOff, House, LogIn, Plus, Radio, X } from 'lucide-react';
import { listSessions, createSession, joinSession } from '../api/client';
import styles from './SessionPicker.module.css';

function Modal({ title, onClose, children }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => requestAnimationFrame(() => setVisible(true)), []);
  function close() { setVisible(false); setTimeout(onClose, 180); }
  return (
    <div className={`${styles.backdrop} ${visible ? styles.visible : ''}`} onClick={(e) => e.target === e.currentTarget && close()}>
      <div className={styles.modal}><button className={styles.close} onClick={close} aria-label="Close"><X size={16}/></button><h2>{title}</h2>{children}</div>
    </div>
  );
}

function CreateModal({ onClose, onCreate }) {
  const [name,setName]=useState(''); const [pw,setPw]=useState(''); const [confirm,setConfirm]=useState('');
  const [show,setShow]=useState(false); const [loading,setLoading]=useState(false); const [error,setError]=useState('');
  const ref=useRef(null); useEffect(()=>ref.current?.focus(),[]);
  async function submit(e){
    e.preventDefault(); setError('');
    if(!name.trim()) return setError('Enter a session name.');
    if(pw.length<4) return setError('Password must be at least 4 characters.');
    if(pw!==confirm) return setError('Passwords do not match.');
    setLoading(true);
    try { onCreate(await createSession(name.trim(),pw)); } catch(err){setError(err.message||'Failed to create session');} finally{setLoading(false);}
  }
  return <Modal title="Create a session" onClose={onClose}><p className={styles.modalSub}>Create a private room and share the name and password.</p>
    <form onSubmit={submit} className={styles.form}>
      <label>Session name<input ref={ref} value={name} onChange={(e)=>setName(e.target.value)} maxLength={48} placeholder="e.g. project-alpha"/></label>
      <label>Password<div className={styles.password}><input type={show?'text':'password'} value={pw} onChange={(e)=>setPw(e.target.value)} autoComplete="new-password"/><button type="button" onClick={()=>setShow(s=>!s)}>{show?<EyeOff size={16}/>:<Eye size={16}/>}</button></div></label>
      <label>Confirm password<input type={show?'text':'password'} value={confirm} onChange={(e)=>setConfirm(e.target.value)} autoComplete="new-password"/></label>
      {error&&<div className={styles.error}>{error}</div>}
      <button className={styles.submit} disabled={loading||!name.trim()||pw.length<4||pw!==confirm}>{loading?'Creating…':<> <Plus size={16}/> Create session</>}</button>
    </form>
  </Modal>;
}

function JoinModal({ sessions,prefill,onClose,onJoin }) {
  const [name,setName]=useState(prefill||''); const [pw,setPw]=useState(''); const [show,setShow]=useState(false);
  const [loading,setLoading]=useState(false); const [error,setError]=useState('');
  const joinable=sessions.filter(s=>!s.main);
  async function submit(e){e.preventDefault();setError('');if(!name)return setError('Select or enter a session.');setLoading(true);try{onJoin(await joinSession(name,pw));}catch(err){setError(err.message||'Failed to join session');}finally{setLoading(false);}}
  return <Modal title="Join a session" onClose={onClose}><p className={styles.modalSub}>Enter an existing session name and password.</p>
    <form onSubmit={submit} className={styles.form}>
      {joinable.length>0&&<div className={styles.chips}>{joinable.map(s=><button type="button" key={s.id} className={name===s.id?styles.active:''} onClick={()=>setName(s.id)}>{s.displayName}</button>)}</div>}
      <label>Session name<input value={name} onChange={(e)=>setName(e.target.value)} placeholder="Session name"/></label>
      <label>Password<div className={styles.password}><input type={show?'text':'password'} value={pw} onChange={(e)=>setPw(e.target.value)} autoComplete="current-password"/><button type="button" onClick={()=>setShow(s=>!s)}>{show?<EyeOff size={16}/>:<Eye size={16}/>}</button></div></label>
      {error&&<div className={styles.error}>{error}</div>}
      <button className={styles.submit} disabled={loading||!name}>{loading?'Joining…':<> <LogIn size={16}/> Join session</>}</button>
    </form>
  </Modal>;
}

export default function SessionPicker({ onEnter }) {
  const [sessions,setSessions]=useState([]); const [loading,setLoading]=useState(true);
  const [showCreate,setShowCreate]=useState(false); const [showJoin,setShowJoin]=useState(false); const [prefill,setPrefill]=useState('');
  useEffect(()=>{listSessions().then(d=>setSessions(d.sessions||[])).catch(()=>setSessions([{id:'main',displayName:'Main',main:true}])).finally(()=>setLoading(false));},[]);
  function enterMain(){onEnter({session:'main',token:null});}
  function created(data){localStorage.setItem('localdrop_token',data.token);localStorage.setItem('localdrop_session',data.session);onEnter({session:data.session,displayName:data.displayName});}
  function joined(data){localStorage.setItem('localdrop_token',data.token);localStorage.setItem('localdrop_session',data.session);onEnter({session:data.session});}
  const other=sessions.filter(s=>!s.main);
  return <div className={styles.wrap}>
    <main className={styles.content}>
      <div className={styles.brand}><span><Radio size={24}/></span><strong>Local<span>Drop</span></strong><p>Choose a local sharing session to continue.</p></div>
      <button className={styles.mainCard} onClick={enterMain}><span className={styles.mainIcon}><House size={21}/></span><div><strong>Main session</strong><small>Open access · no password required</small></div><span>Continue →</span></button>
      <div className={styles.divider}><span>or choose a room</span></div>
      {loading?<div className={styles.loading}>Loading sessions…</div>:other.length? <div className={styles.grid}>{other.map(s=><button key={s.id} onClick={()=>{setPrefill(s.id);setShowJoin(true)}}><span><LogIn size={18}/></span><strong>{s.displayName}</strong><small>Password protected</small></button>)}</div>:<div className={styles.noSessions}>No private sessions yet</div>}
      <div className={styles.actions}><button onClick={()=>{setPrefill('');setShowJoin(true)}}><LogIn size={16}/> Join a session</button><button className={styles.primary} onClick={()=>setShowCreate(true)}><Plus size={16}/> Create session</button></div>
    </main>
    {showCreate&&<CreateModal onClose={()=>setShowCreate(false)} onCreate={created}/>}
    {showJoin&&<JoinModal sessions={sessions} prefill={prefill} onClose={()=>{setShowJoin(false);setPrefill('')}} onJoin={joined}/>}
  </div>;
}
