import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadFile } from '../api/client';

let transferId = 0;

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${Math.ceil(seconds % 60)}s`;
  return `${Math.ceil(seconds)}s`;
}

export default function useTransfers(onUploadDone) {
  const [queue, setQueue] = useState([]);
  const queueRef = useRef([]);
  const mountedRef = useRef(true);

  const replaceQueue = useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(queueRef.current) : updater;
    queueRef.current = next;
    if (mountedRef.current) setQueue(next);
  }, []);

  const updateItem = useCallback((id, patch) => {
    replaceQueue((items) => items.map((item) => (
      item.id === id ? { ...item, ...patch } : item
    )));
  }, [replaceQueue]);

  const processOne = useCallback(async (item) => {
    const controller = new AbortController();
    const startedAt = Date.now();
    updateItem(item.id, {
      controller,
      status: 'uploading',
      pct: 0,
      loaded: 0,
      speed: null,
      eta: null,
      error: null,
      startedAt,
      completedAt: null,
    });

    try {
      await uploadFile(item.file, {
        relPath: item.relPath,
        signal: controller.signal,
        onProgress(pct, loaded, total, speed) {
          const eta = speed > 0 ? formatEta((total - loaded) / speed) : null;
          updateItem(item.id, {
            pct,
            loaded,
            total,
            speed: speed > 0 ? speed : null,
            eta,
          });
        },
      });

      const completedAt = Date.now();
      const elapsedMs = completedAt - startedAt;
      updateItem(item.id, {
        pct: 100,
        loaded: item.size,
        total: item.size,
        status: 'done',
        error: null,
        completedAt,
        elapsedMs,
        averageSpeed: elapsedMs > 0 ? item.size / (elapsedMs / 1000) : null,
      });
      onUploadDone?.();
    } catch (error) {
      const cancelled = error.message === 'Upload cancelled';
      updateItem(item.id, {
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled
          ? 'Upload cancelled'
          : error.status === 413
            ? 'File too large for server limit'
            : error.message || 'Upload failed',
        completedAt: Date.now(),
        controller: null,
      });
    }
  }, [onUploadDone, updateItem]);

  const addFiles = useCallback(async (files) => {
    const entries = Array.from(files);
    if (!entries.length) return;

    const items = entries.map((file) => ({
      id: ++transferId,
      name: file.webkitRelativePath || file.name,
      size: file.size,
      type: 'upload',
      status: 'uploading',
      pct: 0,
      loaded: 0,
      total: file.size,
      speed: null,
      eta: null,
      error: null,
      file,
      relPath: file.webkitRelativePath
        ? file.webkitRelativePath.split('/').slice(0, -1).join('/')
        : '',
    }));

    replaceQueue((current) => [...current, ...items]);
    for (const item of items) {
      await processOne(item);
    }
  }, [processOne, replaceQueue]);

  const cancel = useCallback((id) => {
    const item = queueRef.current.find((entry) => entry.id === id);
    item?.controller?.abort();
  }, []);

  const retry = useCallback((id) => {
    const item = queueRef.current.find((entry) => entry.id === id);
    if (item && item.status !== 'uploading') {
      processOne(item);
    }
  }, [processOne]);

  const dismiss = useCallback((id) => {
    replaceQueue((items) => items.filter((item) => item.id !== id));
  }, [replaceQueue]);

  const clearCompleted = useCallback(() => {
    replaceQueue((items) => items.filter((item) => item.status !== 'done'));
  }, [replaceQueue]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current.forEach((item) => item.controller?.abort());
    };
  }, []);

  return {
    queue,
    addFiles,
    cancel,
    retry,
    dismiss,
    clearCompleted,
  };
}

export { formatSize, formatEta };
