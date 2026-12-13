import { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowUp, Edit3, MessageCircle, Trash2 } from 'lucide-react';
import { getChat, sendChatMessage, clearChat } from '../api/client';
import { useToast } from '../hooks/useToast';
import styles from './ChatPanel.module.css';

const NAME_KEY = 'localdrop_chat_name';
const POLL_MS  = 2500;

function getStoredName() {
  return localStorage.getItem(NAME_KEY) || '';
}

function setStoredName(name) {
  localStorage.setItem(NAME_KEY, name);
}

// Deterministic colour per author name, so the same person always
// gets the same bubble accent without any server-side identity.
function colorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 65%, 55%)`;
}

function formatTime(ts) {
  return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateDivider(ts) {
  const d = new Date(ts * 1000);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString())     return 'Today';
  if (d.toDateString() === yesterday.toDateString())  return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// ── Name prompt (first time only) ──────────────────────────────────
function NamePrompt({ onSet }) {
  const [name, setName] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = name.trim().slice(0, 32);
    if (!trimmed) return;
    setStoredName(trimmed);
    onSet(trimmed);
  }

  return (
    <div className={`${styles.namePrompt} glass`}>
      <span className={styles.namePromptIcon}><MessageCircle size={26} /></span>
      <div className={styles.namePromptTitle}>What should we call you?</div>
      <div className={styles.namePromptSub}>This name shows next to your messages in this room.</div>
      <form onSubmit={handleSubmit} className={styles.namePromptForm}>
        <input
          ref={inputRef}
          type="text"
          className={styles.namePromptInput}
          placeholder="Your name"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={32}
        />
        <button type="submit" className={styles.namePromptBtn} disabled={!name.trim()}>
          Continue →
        </button>
      </form>
    </div>
  );
}

// ── Single message bubble ────────────────────────────────────────
function MessageBubble({ msg, isMine, showAuthor }) {
  const color = colorForName(msg.author);
  return (
    <div className={`${styles.msgRow} ${isMine ? styles.msgRowMine : ''}`}>
      {!isMine && showAuthor && (
        <div className={styles.msgAvatar} style={{ background: color }}>
          {msg.author.charAt(0).toUpperCase()}
        </div>
      )}
      {!isMine && !showAuthor && <div className={styles.msgAvatarSpacer} />}

      <div className={styles.msgCol}>
        {!isMine && showAuthor && (
          <span className={styles.msgAuthor} style={{ color }}>{msg.author}</span>
        )}
        <div className={`${styles.bubble} ${isMine ? styles.bubbleMine : styles.bubbleTheirs}`}>
          <span className={styles.bubbleText}>{msg.text}</span>
          <span className={styles.bubbleTime}>{formatTime(msg.ts)}</span>
        </div>
      </div>
    </div>
  );
}

// ── Main ChatPanel ────────────────────────────────────────────────
export default function ChatPanel({ active }) {
  const toast = useToast();
  const [myName, setMyName]   = useState(getStoredName());
  const [messages, setMessages] = useState([]);
  const [draft, setDraft]     = useState('');
  const [sending, setSending] = useState(false);
  const [typing, setTyping]   = useState(false);

  const lastTsRef    = useRef(0);
  const pollRef       = useRef(null);
  const scrollRef     = useRef(null);
  const textareaRef   = useRef(null);
  const isFirstLoad   = useRef(true);

  const scrollToBottom = useCallback((smooth = true) => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }, []);

  const poll = useCallback(async () => {
    try {
      const data = await getChat(lastTsRef.current);
      const newMsgs = data.messages || [];
      if (newMsgs.length > 0) {
        setMessages(prev => {
          const merged = [...prev, ...newMsgs];
          // Dedup by id just in case of overlap
          const seen = new Set();
          const deduped = merged.filter(m => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
          });
          return deduped;
        });
        lastTsRef.current = Math.max(...newMsgs.map(m => m.ts));
        if (!isFirstLoad.current) scrollToBottom();
      }
      isFirstLoad.current = false;
    } catch (_) {}
  }, [scrollToBottom]);

  // Initial load (full history) + start polling
  useEffect(() => {
    if (!active || !myName) return;
    lastTsRef.current = 0;
    setMessages([]);
    isFirstLoad.current = true;

    getChat(0).then(data => {
      const msgs = data.messages || [];
      setMessages(msgs);
      if (msgs.length) lastTsRef.current = Math.max(...msgs.map(m => m.ts));
      scrollToBottom(false);
    }).catch(() => {});

    pollRef.current = setInterval(poll, POLL_MS);
    return () => clearInterval(pollRef.current);
  }, [active, myName, poll, scrollToBottom]);

  async function handleSend() {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setDraft('');
    try {
      const msg = await sendChatMessage(text, myName);
      setMessages(prev => [...prev, msg]);
      lastTsRef.current = Math.max(lastTsRef.current, msg.ts);
      scrollToBottom();
    } catch (err) {
      toast(err.message || 'Failed to send message', 'error');
      setDraft(text); // restore on failure
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  async function handleClear() {
    if (!confirm('Clear all chat history in this room? This cannot be undone.')) return;
    try {
      await clearChat();
      setMessages([]);
      lastTsRef.current = 0;
      toast('Chat history cleared.', 'warn');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  if (!myName) {
    return <NamePrompt onSet={setMyName} />;
  }

  // Group consecutive messages from the same author + insert date dividers
  const rows = [];
  let lastAuthor = null;
  let lastDate   = null;
  messages.forEach((m, i) => {
    const dateLabel = formatDateDivider(m.ts);
    if (dateLabel !== lastDate) {
      rows.push({ type: 'divider', label: dateLabel, key: `d-${m.id}` });
      lastDate = dateLabel;
      lastAuthor = null;
    }
    const showAuthor = m.author !== lastAuthor;
    rows.push({ type: 'msg', msg: m, showAuthor, key: m.id });
    lastAuthor = m.author;
  });

  return (
    <div className={styles.wrap}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.headerIcon}><MessageCircle size={18} /></span>
          <span className={styles.headerTitle}>Room Chat</span>
        </div>
        <div className={styles.headerRight}>
          <span className={styles.youAre}>
            You: <strong style={{ color: colorForName(myName) }}>{myName}</strong>
          </span>
          <button className={styles.changeNameBtn} onClick={() => setMyName('') || localStorage.removeItem(NAME_KEY)}>
            <Edit3 size={15} />
          </button>
          <button className={styles.clearBtn} onClick={handleClear} title="Clear chat"><Trash2 size={15} /></button>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className={`${styles.messages} glass`}>
        {rows.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}>👋</span>
            <p>No messages yet — say hello!</p>
          </div>
        ) : (
          rows.map(row => row.type === 'divider'
            ? <div key={row.key} className={styles.dateDivider}><span>{row.label}</span></div>
            : <MessageBubble
                key={row.key}
                msg={row.msg}
                isMine={row.msg.author === myName}
                showAuthor={row.showAuthor}
              />
          )
        )}
      </div>

      {/* Composer */}
      <div className={`${styles.composer} glass`}>
        <textarea
          ref={textareaRef}
          className={styles.composerInput}
          placeholder="Type a message…"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
        />
        <button
          className={styles.sendBtn}
          onClick={handleSend}
          disabled={!draft.trim() || sending}
        >
          {sending ? <span className={styles.sendSpinner} /> : <ArrowUp size={18} />}
        </button>
      </div>
    </div>
  );
}
