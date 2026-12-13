import { useState, useEffect, useCallback } from 'react';
import { Activity, Download, RotateCcw, Trash2, UserPlus, XCircle, Zap } from 'lucide-react';
import { getActivity } from '../api/client';
import styles from './ActivityPanel.module.css';

const EVENT_META = {
  upload: { icon: Download, color: 'var(--accent)' },
  delete: { icon: Trash2, color: 'var(--danger)' },
  restore: { icon: RotateCcw, color: 'var(--warn)' },
  join: { icon: UserPlus, color: 'var(--success)' },
  create: { icon: Zap, color: 'var(--accent)' },
  disband: { icon: XCircle, color: 'var(--danger)' },
  default: { icon: Activity, color: 'var(--muted)' },
};

function timeAgo(ts) {
  const diff = (Date.now() / 1000) - ts;
  if (diff < 60)       return 'just now';
  if (diff < 3600)     return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400)    return `${Math.floor(diff / 3600)}h ago`;
  return new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function EventRow({ event }) {
  const meta = EVENT_META[event.type] || EVENT_META.default;
  const Icon = meta.icon;
  const target = event.target || '';
  const basename = target.includes('/') ? target.split('/').pop() : target;

  return (
    <div className={styles.row}>
      <span className={styles.rowIcon} style={{ color: meta.color }}><Icon size={16}/></span>
      <div className={styles.rowBody}>
        <span className={styles.rowText}>
          <strong className={styles.rowType} style={{ color: meta.color }}>
            {event.type.charAt(0).toUpperCase() + event.type.slice(1)}
          </strong>
          {' — '}
          <span className={styles.rowTarget} title={target}>{basename}</span>
          {event.type === 'upload' && event.version > 1 && (
            <span className={styles.versionBadge}>v{event.version}</span>
          )}
          {event.type === 'restore' && (
            <span className={styles.versionBadge}>
              v{event.from_version} → v{event.new_version}
            </span>
          )}
          {event.type === 'delete' && event.versions_removed > 1 && (
            <span className={styles.versionBadge}>{event.versions_removed} versions</span>
          )}
        </span>
        <span className={`${styles.rowTime} mono`}>{timeAgo(event.ts)}</span>
      </div>
    </div>
  );
}

export default function ActivityPanel({ active }) {
  const [events,  setEvents]  = useState([]);
  const [loading, setLoading] = useState(true);
  const [limit,   setLimit]   = useState(50);

  const load = useCallback(async (lim = limit) => {
    try {
      const data = await getActivity(lim);
      setEvents(data.events || []);
    } catch (_) {}
    finally { setLoading(false); }
  }, [limit]);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    load();
    const id = setInterval(() => load(), 10000);
    return () => clearInterval(id);
  }, [active, load]);

  async function loadMore() {
    const newLimit = limit + 50;
    setLimit(newLimit);
    await load(newLimit);
  }

  if (loading) {
    return (
      <div className={styles.spinner}>
        <div className={styles.spinnerDot} />
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <span className={styles.headerIcon}><Activity size={18}/></span>
        <span className={styles.headerTitle}>Activity</span>
        <span className={styles.headerCount}>{events.length} events</span>
        <button className={styles.refreshBtn} onClick={() => load()} title="Refresh"><RotateCcw size={15}/></button>
      </div>

      {events.length === 0 ? (
        <div className={`${styles.empty} glass`}>
          <span className={styles.emptyIcon}><Activity size={28}/></span>
          <p>No activity yet in this room.</p>
        </div>
      ) : (
        <>
          <div className={`${styles.feed} glass`}>
            {events.map(e => <EventRow key={e.id} event={e} />)}
          </div>
          {events.length >= limit && (
            <button className={styles.loadMore} onClick={loadMore}>
              Load more
            </button>
          )}
        </>
      )}
    </div>
  );
}
