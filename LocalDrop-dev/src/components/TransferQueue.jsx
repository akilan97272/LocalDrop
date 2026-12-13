import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Archive, Ban, Check, CloudUpload, Code2, Cpu,
  File, FileText, Image, Music, RotateCcw, Trash2, Video, X,
} from 'lucide-react';
import { getFileKind } from '../utils/fileType';
import { formatSize } from '../hooks/useTransfers';
import styles from './TransferQueue.module.css';

function FileTypeIcon({ name }) {
  const kind = getFileKind({ name });
  const props = { size: 19, strokeWidth: 1.8 };
  if (kind === 'image') return <Image {...props} />;
  if (kind === 'video') return <Video {...props} />;
  if (kind === 'audio') return <Music {...props} />;
  if (kind === 'archive') return <Archive {...props} />;
  if (kind === 'code') return <Code2 {...props} />;
  if (kind === 'executable') return <Cpu {...props} />;
  if (kind === 'text' || kind === 'pdf') return <FileText {...props} />;
  return <File {...props} />;
}

function elapsedLabel(milliseconds) {
  if (!Number.isFinite(milliseconds)) return null;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

function speedLabel(bytesPerSecond) {
  return Number.isFinite(bytesPerSecond) ? `${formatSize(bytesPerSecond)}/s` : null;
}

export default function TransferQueue({
  queue,
  onClose,
  onCancel,
  onRetry,
  onDismiss,
  onClearCompleted,
}) {
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const counts = useMemo(() => ({
    all: queue.length,
    active: queue.filter((item) => item.status === 'uploading').length,
    completed: queue.filter((item) => item.status === 'done').length,
    failed: queue.filter((item) => item.status === 'error' || item.status === 'cancelled').length,
  }), [queue]);

  const visible = queue.filter((item) => {
    if (filter === 'active') return item.status === 'uploading';
    if (filter === 'completed') return item.status === 'done';
    if (filter === 'failed') return item.status === 'error' || item.status === 'cancelled';
    return true;
  });

  return (
    <div className={styles.backdrop} onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section className={styles.panel} role="dialog" aria-modal="true" aria-label="Transfer queue">
        <header className={styles.header}>
          <div className={styles.heading}>
            <span className={styles.headerIcon}><CloudUpload size={18} /></span>
            <div><h2>Transfers</h2><p>{counts.active} active · {queue.length} total</p></div>
          </div>
          <button className={styles.closeButton} onClick={onClose} aria-label="Close transfer queue"><X size={18} /></button>
        </header>

        <div className={styles.filters}>
          {[
            ['all', 'All'],
            ['active', 'Active'],
            ['completed', 'Completed'],
            ['failed', 'Failed'],
          ].map(([value, label]) => (
            <button
              key={value}
              className={filter === value ? styles.activeFilter : ''}
              onClick={() => setFilter(value)}
            >
              {label}<span>{counts[value]}</span>
            </button>
          ))}
        </div>

        <div className={styles.content}>
          {queue.length > 0 && counts.completed > 0 && (
            <button className={styles.clearCompleted} onClick={onClearCompleted}>
              <Trash2 size={14} /> Clear {counts.completed} completed
            </button>
          )}

          {!visible.length ? (
            <div className={styles.empty}>
              <CloudUpload size={30} />
              <strong>No {filter === 'all' ? '' : filter} transfers</strong>
              <span>{filter === 'all' ? 'Uploads will appear here as they run.' : 'Nothing matches this filter.'}</span>
            </div>
          ) : visible.map((item) => {
            const isActive = item.status === 'uploading';
            const isDone = item.status === 'done';
            const isCancelled = item.status === 'cancelled';
            const statusLabel = isActive ? 'Uploading' : isDone ? 'Completed' : isCancelled ? 'Cancelled' : 'Failed';
            const elapsed = elapsedLabel(item.elapsedMs);
            const average = speedLabel(item.averageSpeed);

            return (
              <article key={item.id} className={`${styles.item} ${styles[item.status]}`}>
                <div className={styles.itemTop}>
                  <span className={styles.fileIcon}><FileTypeIcon name={item.name} /></span>
                  <div className={styles.itemName}>
                    <strong title={item.name}>{item.name}</strong>
                    <span>{formatSize(item.size)} · {statusLabel}</span>
                  </div>
                  <span className={`${styles.statusMarker} ${styles[item.status]}`} aria-label={statusLabel}>
                    {isActive
                      ? <CloudUpload size={15} />
                      : isDone
                        ? <Check size={15} />
                        : isCancelled
                          ? <Ban size={15} />
                          : <AlertCircle size={15} />}
                  </span>
                  {isActive && item.controller && (
                    <button className={styles.iconButton} onClick={() => onCancel(item.id)} title="Cancel upload">
                      <X size={17} />
                    </button>
                  )}
                  {!isActive && (
                    <button className={styles.iconButton} onClick={() => onDismiss(item.id)} title="Dismiss transfer">
                      <X size={16} />
                    </button>
                  )}
                </div>

                {isActive && (
                  <>
                    <div className={styles.progress}>
                      <span style={{ width: `${item.pct}%` }} />
                    </div>
                    <div className={styles.metrics}>
                      <span>{item.pct}%</span>
                      <span>{item.speed ? `${formatSize(item.speed)}/s` : 'Speed unavailable'}</span>
                      <span>{item.eta ? `ETA ${item.eta}` : 'ETA unavailable'}</span>
                    </div>
                  </>
                )}

                {isDone && (
                  <div className={styles.completedMeta}>
                    <span><Check size={14} /> {formatSize(item.loaded)} transferred</span>
                    {elapsed && <span>{elapsed} elapsed</span>}
                    {average && <span>{average} average</span>}
                  </div>
                )}

                {!isActive && !isDone && (
                  <div className={styles.error}>
                    {isCancelled ? <Ban size={15} /> : <AlertCircle size={15} />}
                    <span>{item.error || 'Transfer failed'}</span>
                  </div>
                )}

                {!isActive && !isDone && (
                  <button className={styles.retry} onClick={() => onRetry(item.id)}>
                    <RotateCcw size={14} /> Retry upload
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
