import { AlertCircle, Check, CloudUpload, RotateCcw, X, XCircle } from 'lucide-react';
import styles from './TransferPanel.module.css';

function humanSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toFixed(1)} ${units[i]}`;
}

export default function TransferPanel({ queue, onClose }) {
  const active = queue.filter((item) => item.status === 'uploading');
  const completed = queue.filter((item) => item.status !== 'uploading');

  return (
    <div className={styles.backdrop} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className={styles.panel} role="dialog" aria-modal="true" aria-label="Transfer queue">
        <header>
          <div><span className={styles.headerIcon}><CloudUpload size={18} /></span><div><h2>Transfers</h2><p>{active.length} active · {queue.length} total</p></div></div>
          <button onClick={onClose} aria-label="Close transfer queue"><X size={17} /></button>
        </header>

        <div className={styles.content}>
          {!queue.length ? (
            <div className={styles.empty}><CloudUpload size={30} /><strong>No transfers</strong><span>Uploads will appear here as they run.</span></div>
          ) : (
            queue.map((item) => (
              <article key={item.id} className={styles.item}>
                <div className={styles.itemTop}>
                  <span className={`${styles.statusIcon} ${styles[item.status]}`}>
                    {item.status === 'done' ? <Check size={16} /> : item.status === 'uploading' ? <CloudUpload size={16} /> : <AlertCircle size={16} />}
                  </span>
                  <div className={styles.itemName}><strong>{item.name}</strong><span>{humanSize(item.size)} · {item.status === 'uploading' ? `${item.pct}%` : item.status === 'done' ? 'Completed' : item.status === 'cancelled' ? 'Cancelled' : 'Failed'}</span></div>
                  {item.status === 'uploading' && item.cancel && (
                    <button className={styles.iconButton} onClick={item.cancel} title="Cancel upload"><XCircle size={17} /></button>
                  )}
                  {item.status !== 'uploading' && item.dismiss && (
                    <button className={styles.iconButton} onClick={item.dismiss} title="Dismiss transfer"><X size={16} /></button>
                  )}
                </div>
                <div className={styles.progress}><span style={{ width: `${item.pct}%` }} /></div>
                {item.metrics && <p className="mono">{item.metrics}</p>}
                {(item.status === 'error' || item.status === 'cancelled') && item.retry && (
                  <button className={styles.retry} onClick={item.retry}><RotateCcw size={14} /> Retry upload</button>
                )}
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
