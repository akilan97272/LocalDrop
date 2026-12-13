import { useRef, useState, useCallback, useEffect } from 'react';
import { AlertCircle, Check, CloudUpload, FilePlus, FolderOpen } from 'lucide-react';
import { uploadFile } from '../api/client';
import { useToast } from '../hooks/useToast';
import styles from './UploadZone.module.css';

function humanSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return `${bytes.toFixed(1)} ${units[i]}`;
}

function humanEta(sec) {
  if (sec == null || !isFinite(sec)) return '…';
  if (sec > 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
  if (sec > 60) return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
  return `${Math.ceil(sec)}s`;
}

let queueId = 0;

export default function UploadZone({ onUploadDone, onQueueChange }) {
  const toast = useToast();
  const fileRef = useRef();
  const folderRef = useRef();
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState([]);

  const updateItem = useCallback((id, patch) => {
    setQueue((q) => q.map((item) => item.id === id ? { ...item, ...patch } : item));
  }, []);
  const removeItem = useCallback((id) => setQueue((q) => q.filter((item) => item.id !== id)), []);

  useEffect(() => {
    onQueueChange?.(queue);
  }, [queue, onQueueChange]);

  async function processOne(item) {
    const controller = new AbortController();
    updateItem(item.id, {
      controller,
      cancel: () => controller.abort(),
      status: 'uploading',
      pct: 0,
      metrics: '',
    });
    const start = Date.now();
    try {
      await uploadFile(item.file, {
        relPath: item.relPath,
        signal: controller.signal,
        onProgress(pct, loaded, total, speed) {
          const eta = speed > 0 ? humanEta((total - loaded) / speed) : '…';
          const metrics = speed > 0
            ? `${humanSize(loaded)} / ${humanSize(total)} · ${humanSize(speed)}/s · ETA ${eta}`
            : `${humanSize(loaded)} / ${humanSize(total)}`;
          updateItem(item.id, { pct, metrics });
        },
      });
      const elapsedSeconds = (Date.now() - start) / 1000;
      const elapsed = elapsedSeconds.toFixed(1);
      const average = elapsedSeconds > 0
        ? ` · avg ${humanSize(item.size / elapsedSeconds)}/s`
        : '';
      updateItem(item.id, {
        pct: 100,
        status: 'done',
        metrics: `${humanSize(item.size)} in ${elapsed}s${average}`,
      });
      toast(`${item.name} uploaded`, 'success');
      onUploadDone?.();
    } catch (err) {
      const cancelled = err.message === 'Upload cancelled';
      const msg = cancelled
        ? 'Upload cancelled'
        : err.status === 413 ? 'File too large for server limit' : err.message;
      updateItem(item.id, {
        status: cancelled ? 'cancelled' : 'error',
        metrics: msg,
      });
      toast(msg, 'error', 6000);
    }
  }

  async function processFiles(files) {
    const arr = Array.from(files);
    if (!arr.length) return;
    const items = arr.map((file) => {
      const item = {
        id: ++queueId,
        name: file.webkitRelativePath || file.name,
        size: file.size,
        pct: 0,
        status: 'uploading',
        metrics: '',
        file,
        relPath: file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(0, -1).join('/') : '',
      };
      item.retry = () => processOne(item);
      item.dismiss = () => removeItem(item.id);
      return item;
    });
    setQueue((q) => [...q, ...items]);

    for (const item of items) {
      await processOne(item);
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    processFiles(e.dataTransfer.files);
  }

  return (
    <section className={styles.section}>
      <div
        className={`${styles.zone} ${dragging ? styles.over : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <span className={styles.icon}><CloudUpload size={26} /></span>
        <div className={styles.copy}>
          <strong>{dragging ? 'Drop to upload' : 'Drop files here'}</strong>
          <span>or choose files from your device</span>
        </div>
        <div className={styles.actions}>
          <button onClick={() => fileRef.current.click()}><FilePlus size={16} /> Choose files</button>
          <button onClick={() => folderRef.current.click()}><FolderOpen size={16} /> Choose folder</button>
        </div>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => processFiles(e.target.files)} />
        <input ref={folderRef} type="file" multiple webkitdirectory="" hidden onChange={(e) => processFiles(e.target.files)} />
      </div>

      {queue.length > 0 && (
        <div className={styles.queue}>
          {queue.map((item) => (
            <div key={item.id} className={styles.item}>
              <span className={styles.statusIcon}>
                {item.status === 'done' ? <Check size={16} /> : item.status === 'error' || item.status === 'cancelled' ? <AlertCircle size={16} /> : <CloudUpload size={16} />}
              </span>
              <div className={styles.itemMain}>
                <div className={styles.itemHead}><strong>{item.name}</strong><span>{item.status === 'uploading' ? `${item.pct}%` : item.status === 'done' ? 'Done' : item.status === 'cancelled' ? 'Cancelled' : 'Failed'}</span></div>
                <div className={styles.progress}><span style={{ width: `${item.pct}%` }} /></div>
                {item.metrics && <small className="mono">{item.metrics}</small>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
