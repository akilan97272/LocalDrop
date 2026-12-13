import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Archive, ChevronDown, Clipboard, Code2, Cpu, Download, Eye, File,
  FileText, Image, LayoutGrid, List, MoreVertical, Music, RefreshCw,
  Search, Trash2, Video, X,
} from 'lucide-react';
import {
  deleteBulk,
  deleteFile,
  downloadBulk,
  downloadFile,
  previewUrl,
} from '../api/client';
import { useToast } from '../hooks/useToast';
import {
  getFileKind,
  getFileTypeLabel,
  isImageFile,
} from '../utils/fileType';
import FilePreview from './FilePreview';
import styles from './FileList.module.css';

function humanSize(file) {
  if (file.size_human) return file.size_human;
  const bytes = file.size;
  if (!Number.isFinite(bytes)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function FileTypeIcon({ file, size = 20 }) {
  const kind = getFileKind(file);
  const props = { size, strokeWidth: 1.8 };
  if (kind === 'image') return <Image {...props} />;
  if (kind === 'video') return <Video {...props} />;
  if (kind === 'audio') return <Music {...props} />;
  if (kind === 'archive') return <Archive {...props} />;
  if (kind === 'code') return <Code2 {...props} />;
  if (kind === 'executable') return <Cpu {...props} />;
  if (kind === 'text' || kind === 'pdf') return <FileText {...props} />;
  return <File {...props} />;
}

function FileActions({ file, onPreview, onDownload, onCopy, onDelete, compact = false }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const width = menuRef.current.offsetWidth;
    const height = menuRef.current.offsetHeight;
    let left = rect.right - width;
    let top = rect.bottom + 6;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - height - 6);
    }
    setPosition({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (
        !menuRef.current?.contains(event.target)
        && !buttonRef.current?.contains(event.target)
      ) close();
    }
    function escape(event) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, close]);

  function run(action) {
    close();
    action();
  }

  const menu = open && createPortal(
    <div
      ref={menuRef}
      className={styles.actionMenu}
      style={{ top: position.top, left: position.left }}
      onClick={(event) => event.stopPropagation()}
    >
      <button onClick={() => run(onPreview)}><Eye size={16} /> Preview</button>
      <button onClick={() => run(onDownload)}><Download size={16} /> Download</button>
      <button onClick={() => run(onCopy)}><Clipboard size={16} /> Copy file info</button>
      <button className={styles.dangerAction} onClick={() => run(onDelete)}><Trash2 size={16} /> Delete</button>
    </div>,
    document.body,
  );

  return (
    <div className={compact ? styles.compactActions : styles.actions}>
      <div className={styles.directActions}>
        <button onClick={(event) => { event.stopPropagation(); onPreview(); }} title="Preview"><Eye size={16} /></button>
        <button onClick={(event) => { event.stopPropagation(); onDownload(); }} title="Download"><Download size={16} /></button>
      </div>
      <button
        ref={buttonRef}
        className={styles.moreButton}
        onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}
        aria-label={`Actions for ${file.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreVertical size={18} />
      </button>
      {menu}
    </div>
  );
}

function ListRow({ file, selected, onToggle, onPreview, onDownload, onCopy, onDelete }) {
  return (
    <div
      className={`${styles.row} ${selected ? styles.selected : ''}`}
      onClick={onPreview}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPreview();
        }
      }}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        onClick={(event) => event.stopPropagation()}
        aria-label={`Select ${file.name}`}
      />
      <span className={styles.fileIcon}><FileTypeIcon file={file} /></span>
      <div className={styles.nameCell}>
        <strong title={file.name}>{file.name}</strong>
        <span>{getFileTypeLabel(file)} · {humanSize(file)}</span>
      </div>
      <span className={`${styles.size} mono`}>{humanSize(file)}</span>
      <span className={styles.type}>{getFileTypeLabel(file)}</span>
      <span className={styles.date}>{file.uploaded || '—'}</span>
      <FileActions
        file={file}
        onPreview={onPreview}
        onDownload={onDownload}
        onCopy={onCopy}
        onDelete={onDelete}
      />
    </div>
  );
}

function GridCard({ file, selected, onToggle, onPreview, onDownload, onCopy, onDelete }) {
  return (
    <article
      className={`${styles.card} ${selected ? styles.selected : ''}`}
      onClick={onPreview}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPreview();
        }
      }}
    >
      <div className={styles.cardTop}>
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          onClick={(event) => event.stopPropagation()}
          aria-label={`Select ${file.name}`}
        />
        <FileActions
          file={file}
          compact
          onPreview={onPreview}
          onDownload={onDownload}
          onCopy={onCopy}
          onDelete={onDelete}
        />
      </div>
      <div className={styles.thumbnail}>
        {isImageFile(file)
          ? <img src={previewUrl(file.name)} alt="" />
          : <FileTypeIcon file={file} size={32} />}
      </div>
      <div className={styles.cardName} title={file.name}>{file.name}</div>
      <div className={`${styles.cardMeta} mono`}>
        <span>{humanSize(file)}</span>
        <span>{getFileTypeLabel(file)}</span>
      </div>
    </article>
  );
}

export default function FileList({ files, onRefresh }) {
  const toast = useToast();
  const [view, setView] = useState('list');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('name-asc');
  const [selected, setSelected] = useState(new Set());
  const [previewName, setPreviewName] = useState(null);
  const [reloading, setReloading] = useState(false);

  const displayed = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = files.filter((file) => (
      !normalizedQuery || file.name.toLowerCase().includes(normalizedQuery)
    ));

    return [...filtered].sort((a, b) => {
      if (sort === 'name-desc') return b.name.localeCompare(a.name);
      if (sort === 'size-asc') return (a.size || 0) - (b.size || 0);
      if (sort === 'size-desc') return (b.size || 0) - (a.size || 0);
      if (sort === 'date-desc' || sort === 'date-asc') {
        const aDate = Number(a.timestamp) ? Number(a.timestamp) * 1000 : Date.parse(a.uploaded || '');
        const bDate = Number(b.timestamp) ? Number(b.timestamp) * 1000 : Date.parse(b.uploaded || '');
        const direction = sort === 'date-desc' ? -1 : 1;
        return direction * ((aDate || 0) - (bDate || 0));
      }
      return a.name.localeCompare(b.name);
    });
  }, [files, query, sort]);

  useEffect(() => {
    const names = new Set(files.map((file) => file.name));
    setSelected((current) => {
      const next = new Set([...current].filter((name) => names.has(name)));
      return next.size === current.size ? current : next;
    });
  }, [files]);

  const previewIndex = displayed.findIndex((file) => file.name === previewName);
  const preview = previewIndex >= 0 ? displayed[previewIndex] : null;
  const allVisibleSelected = displayed.length > 0 && displayed.every((file) => selected.has(file.name));

  function toggle(name) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) displayed.forEach((file) => next.delete(file.name));
      else displayed.forEach((file) => next.add(file.name));
      return next;
    });
  }

  async function reload() {
    setReloading(true);
    try {
      await onRefresh();
    } finally {
      setReloading(false);
    }
  }

  async function handleDelete(name) {
    if (!confirm(`Delete "${name}"?`)) return;
    try {
      await deleteFile(name);
      toast(`Deleted ${name}`, 'success');
      setSelected((current) => {
        const next = new Set(current);
        next.delete(name);
        return next;
      });
      if (previewName === name) setPreviewName(null);
      await onRefresh();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function handleBulkDelete() {
    const names = [...selected];
    if (!names.length || !confirm(`Delete ${names.length} file${names.length === 1 ? '' : 's'}?`)) return;
    try {
      await deleteBulk(names);
      toast(`Deleted ${names.length} file${names.length === 1 ? '' : 's'}`, 'success');
      setSelected(new Set());
      setPreviewName(null);
      await onRefresh();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function handleBulkDownload() {
    const names = [...selected];
    if (!names.length) return;
    try {
      await downloadBulk(names);
      toast(`Downloading ${names.length} file${names.length === 1 ? '' : 's'} as ZIP`, 'info');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function copyInfo(file) {
    const info = [
      file.name,
      humanSize(file),
      getFileTypeLabel(file),
      file.uploaded ? `Uploaded ${file.uploaded}` : '',
    ].filter(Boolean).join('\n');
    try {
      try {
        await navigator.clipboard.writeText(info);
      } catch (_) {
        const textarea = document.createElement('textarea');
        textarea.value = info;
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) throw new Error('Clipboard access was denied');
      }
      toast('File information copied', 'success');
    } catch (error) {
      toast(error.message || 'Could not copy file information', 'error');
    }
  }

  const fileProps = (file) => ({
    file,
    selected: selected.has(file.name),
    onToggle: () => toggle(file.name),
    onPreview: () => setPreviewName(file.name),
    onDownload: () => downloadFile(file.name),
    onCopy: () => copyInfo(file),
    onDelete: () => handleDelete(file.name),
  });

  return (
    <section className={styles.workspace}>
      <div className={styles.pageHeader}>
        <div>
          <h1>Files</h1>
          <p>{files.length} file{files.length === 1 ? '' : 's'} in this session</p>
        </div>
        <div className={styles.headerTools}>
          <div className={styles.search}>
            <Search size={16} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search files"
              aria-label="Search files"
            />
            {query && (
              <button onClick={() => setQuery('')} title="Clear search" aria-label="Clear search">
                <X size={15} />
              </button>
            )}
          </div>
          <div className={styles.selectWrap}>
            <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort files">
              <option value="name-asc">Name: A–Z</option>
              <option value="name-desc">Name: Z–A</option>
              <option value="size-asc">Size: Smallest first</option>
              <option value="size-desc">Size: Largest first</option>
              <option value="date-desc">Newest first</option>
              <option value="date-asc">Oldest first</option>
            </select>
            <ChevronDown size={14} />
          </div>
          <div className={styles.viewToggle}>
            <button className={view === 'list' ? styles.viewActive : ''} onClick={() => setView('list')} title="List view" aria-label="List view">
              <List size={17} />
            </button>
            <button className={view === 'grid' ? styles.viewActive : ''} onClick={() => setView('grid')} title="Grid view" aria-label="Grid view">
              <LayoutGrid size={17} />
            </button>
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <label>
          <input
            type="checkbox"
            checked={allVisibleSelected}
            onChange={toggleAll}
            disabled={!displayed.length}
          />
          {selected.size
            ? `${selected.size} selected`
            : `${displayed.length} visible`}
        </label>
        <div>
          {selected.size > 0 && (
            <>
              <button onClick={handleBulkDownload}><Download size={15} /> Download ZIP</button>
              <button className={styles.delete} onClick={handleBulkDelete}><Trash2 size={15} /> Delete</button>
              <button onClick={() => setSelected(new Set())}>Clear</button>
            </>
          )}
          <button onClick={reload} disabled={reloading} title="Refresh">
            <RefreshCw className={reloading ? styles.spinning : ''} size={15} />
          </button>
        </div>
      </div>

      {!files.length ? (
        <div className={styles.empty}>
          <File size={28} /><strong>No files yet</strong>
          <span>Upload a file to share it on this network.</span>
        </div>
      ) : !displayed.length ? (
        <div className={styles.empty}>
          <Search size={28} /><strong>No matching files</strong>
          <span>Try another search term.</span>
        </div>
      ) : view === 'grid' ? (
        <div className={styles.grid}>
          {displayed.map((file) => <GridCard key={file.name} {...fileProps(file)} />)}
        </div>
      ) : (
        <div className={styles.list}>
          <div className={styles.listHeader}>
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleAll}
              aria-label="Select all visible files"
            />
            <span>Name</span>
            <span>Size</span>
            <span>Type</span>
            <span>Uploaded</span>
            <span />
          </div>
          {displayed.map((file) => <ListRow key={file.name} {...fileProps(file)} />)}
        </div>
      )}

      {preview && (
        <FilePreview
          file={preview}
          onClose={() => setPreviewName(null)}
          onDownload={() => downloadFile(preview.name)}
          onDelete={() => handleDelete(preview.name)}
          hasPrev={previewIndex > 0}
          hasNext={previewIndex < displayed.length - 1}
          onPrev={() => setPreviewName(displayed[Math.max(0, previewIndex - 1)].name)}
          onNext={() => setPreviewName(displayed[Math.min(displayed.length - 1, previewIndex + 1)].name)}
          onFileChanged={() => { setPreviewName(null); onRefresh(); }}
        />
      )}
    </section>
  );
}
