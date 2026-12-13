import { useState, useEffect, useRef, useCallback } from 'react';
import { Check, Clipboard, Copy, Send, Trash2 } from 'lucide-react';
import { getClipboard, postClipboard, clearClipboard } from '../api/client';
import { useToast } from '../hooks/useToast';
import styles from './ClipboardPanel.module.css';

function ClipItem({ item, index, copiedId, onCopy }) {
  const time = new Date(item.updated * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <article className={styles.clip}>
      <div className={styles.clipMeta}><span className="mono">{time}</span><button onClick={() => onCopy(item.text, index)}>{copiedId === index ? <><Check size={14}/> Copied</> : <><Copy size={14}/> Copy</>}</button></div>
      <p>{item.text}</p>
    </article>
  );
}

export default function ClipboardPanel({ active }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [items, setItems] = useState([]);
  const [copiedId, setCopiedId] = useState(null);
  const [sending, setSending] = useState(false);
  const intervalRef = useRef(null);

  const poll = useCallback(async () => {
    try { const data = await getClipboard(); setItems(data.items || []); } catch (_) {}
  }, []);

  useEffect(() => {
    if (!active) return;
    poll();
    intervalRef.current = setInterval(poll, 4000);
    return () => clearInterval(intervalRef.current);
  }, [active, poll]);

  async function handleSend() {
    const trimmed = text.trim();
    if (!trimmed) { toast('Nothing to share — type something first.', 'warn'); return; }
    setSending(true);
    try {
      await postClipboard(trimmed);
      setText('');
      await poll();
      toast('Text shared', 'success');
    } catch (err) { toast(err.message, 'error'); }
    finally { setSending(false); }
  }

  async function handleClear() {
    try { await clearClipboard(); setItems([]); setText(''); toast('Clipboard cleared', 'warn'); }
    catch (err) { toast(err.message, 'error'); }
  }

  async function handleCopy(itemText, id) {
    try { await navigator.clipboard.writeText(itemText); }
    catch (_) {
      const ta = document.createElement('textarea');
      ta.value = itemText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedId(id);
    toast('Copied', 'success');
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <section className={styles.workspace}>
      <header className={styles.header}><div><h1>Clipboard</h1><p>Share text between devices on this session.</p></div><span className={styles.count}>{items.length} item{items.length !== 1 ? 's' : ''}</span></header>
      <div className={styles.compose}>
        <div className={styles.composeTitle}><Clipboard size={18}/><strong>Share text</strong><span className="mono">{text.length.toLocaleString()} chars</span></div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Type or paste text to share…" rows={5} />
        <div className={styles.actions}><button className={styles.clear} onClick={handleClear}><Trash2 size={15}/> Clear all</button><button className={styles.send} onClick={handleSend} disabled={sending}><Send size={15}/> {sending ? 'Sharing…' : 'Share text'}</button></div>
      </div>
      <div className={styles.listHeader}><strong>Shared clips</strong><span>Newest first</span></div>
      {items.length === 0 ? (
        <div className={styles.empty}><Clipboard size={28}/><strong>Nothing shared yet</strong><span>Share text above or from another device.</span></div>
      ) : (
        <div className={styles.list}>{items.map((item, i) => <ClipItem key={`${item.updated}-${i}`} item={item} index={i} copiedId={copiedId} onCopy={handleCopy}/>)}</div>
      )}
    </section>
  );
}
