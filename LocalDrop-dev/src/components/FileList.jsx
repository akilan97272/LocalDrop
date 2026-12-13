import { useMemo, useState } from 'react';
import {
  Archive, ChevronDown, Code2, Download, Eye, File, FileText,
  FolderTree, Image, LayoutGrid, List, MoreVertical, Music, RefreshCw, Search,
  Trash2, Film,
} from 'lucide-react';
import { downloadFile, previewUrl, deleteFile, deleteBulk, downloadBulk } from '../api/client';
import { useToast } from '../hooks/useToast';
import FilePreview from './FilePreview';
import styles from './FileList.module.css';

function humanSize(file) {
  if (file.size_human) return file.size_human;
  const bytes = file.size;
  if (bytes == null) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toFixed(1)} ${units[i]}`;
}

function extension(name) {
  return (name.split('.').pop() || '').toLowerCase();
}

function FileTypeIcon({ name, size = 20 }) {
  const ext = extension(name);
  const props = { size, strokeWidth: 1.8 };
  if (['jpg','jpeg','png','gif','webp','svg','bmp','avif'].includes(ext)) return <Image {...props} />;
  if (['mp4','mov','mkv','avi','webm'].includes(ext)) return <Film {...props} />;
  if (['mp3','wav','flac','aac','ogg','m4a'].includes(ext)) return <Music {...props} />;
  if (['zip','tar','gz','rar','7z'].includes(ext)) return <Archive {...props} />;
  if (['js','jsx','ts','tsx','py','java','css','html','json','yaml','yml','sh'].includes(ext)) return <Code2 {...props} />;
  if (['txt','md','csv','pdf','doc','docx'].includes(ext)) return <FileText {...props} />;
  return <File {...props} />;
}

function Actions({ file, onPreview, onDownload, onDelete, compact = false }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const run = (action) => {
    setMenuOpen(false);
    action();
  };
  return (
    <div className={compact ? styles.compactActions : styles.actions}>
      <div className={styles.directActions}>
        <button onClick={(e) => { e.stopPropagation(); onPreview(); }} title="Preview"><Eye size={16} /></button>
        <button onClick={(e) => { e.stopPropagation(); onDownload(); }} title="Download"><Download size={16} /></button>
        <button className={styles.dangerAction} onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Delete"><Trash2 size={16} /></button>
      </div>
      <div className={styles.moreWrap}>
        <button className={styles.moreButton} onClick={(e) => { e.stopPropagation(); setMenuOpen((open) => !open); }} title="File actions"><MoreVertical size={18} /></button>
        {menuOpen && (
          <div className={styles.actionMenu} onClick={(e) => e.stopPropagation()}>
            <button onClick={() => run(onPreview)}><Eye size={16}/> Preview</button>
            <button onClick={() => run(onDownload)}><Download size={16}/> Download</button>
            <button className={styles.dangerAction} onClick={() => run(onDelete)}><Trash2 size={16}/> Delete</button>
          </div>
        )}
      </div>
    </div>
  );
}

function ListRow({ file, selected, onToggle, onPreview, onDownload, onDelete }) {
  return (
    <div className={`${styles.row} ${selected ? styles.selected : ''}`} onClick={onToggle}>
      <input type="checkbox" checked={selected} onChange={onToggle} onClick={(e) => e.stopPropagation()} />
      <span className={styles.fileIcon}><FileTypeIcon name={file.name} /></span>
      <div className={styles.nameCell}>
        <strong>{file.name}</strong>
        <span>{file.kind || extension(file.name).toUpperCase() || 'File'}<b className={styles.mobileSize}> · {humanSize(file)}</b></span>
      </div>
      <span className={`${styles.size} mono`}>{humanSize(file)}</span>
      <span className={styles.date}>{file.uploaded || '—'}</span>
      <Actions file={file} onPreview={onPreview} onDownload={onDownload} onDelete={onDelete} />
    </div>
  );
}

function GridCard({ file, selected, onToggle, onPreview, onDownload, onDelete }) {
  const image = ['jpg','jpeg','png','gif','webp','svg','bmp','avif'].includes(extension(file.name));
  return (
    <div className={`${styles.card} ${selected ? styles.selected : ''}`} onClick={onPreview}>
      <div className={styles.cardTop}>
        <input type="checkbox" checked={selected} onChange={onToggle} onClick={(e) => e.stopPropagation()} />
        <Actions file={file} onPreview={onPreview} onDownload={onDownload} onDelete={onDelete} compact />
      </div>
      <div className={styles.thumbnail}>
        {image ? <img src={previewUrl(file.name)} alt="" /> : <FileTypeIcon name={file.name} size={30} />}
      </div>
      <div className={styles.cardName}>{file.name}</div>
      <div className={`${styles.cardMeta} mono`}><span>{humanSize(file)}</span><span>{file.kind || extension(file.name).toUpperCase()}</span></div>
    </div>
  );
}

export default function FileList({ files, onRefresh }) {
  const toast = useToast();
  const [view, setView] = useState('list');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('name');
  const [selected, setSelected] = useState(new Set());
  const [previewName, setPreviewName] = useState(null);
  const [reloading, setReloading] = useState(false);

  const displayed = useMemo(() => {
    const filtered = files.filter((f) => f.name.toLowerCase().includes(query.toLowerCase()));
    return [...filtered].sort((a, b) => {
      if (sort === 'size') return (b.size || 0) - (a.size || 0);
      if (sort === 'date') return String(b.uploaded || '').localeCompare(String(a.uploaded || ''));
      return a.name.localeCompare(b.name);
    });
  }, [files, query, sort]);

  const previewIndex = displayed.findIndex((f) => f.name === previewName);
  const preview = previewIndex >= 0 ? displayed[previewIndex] : null;

  function toggle(name) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }

  function toggleAll() {
    const all = displayed.every((f) => selected.has(f.name));
    setSelected((prev) => {
      const next = new Set(prev);
      displayed.forEach((f) => all ? next.delete(f.name) : next.add(f.name));
      return next;
    });
  }

  async function reload() {
    setReloading(true);
    await onRefresh();
    setTimeout(() => setReloading(false), 450);
  }

  async function handleDelete(name) {
    if (!confirm(`Delete "${name}"?`)) return;
    try {
      await deleteFile(name);
      toast(`Deleted ${name}`, 'success');
      setSelected((prev) => { const next = new Set(prev); next.delete(name); return next; });
      if (previewName === name) setPreviewName(null);
      onRefresh();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function handleBulkDelete() {
    const names = [...selected];
    if (!names.length || !confirm(`Delete ${names.length} file(s)?`)) return;
    try {
      await deleteBulk(names);
      toast(`Deleted ${names.length} file(s)`, 'success');
      setSelected(new Set());
      setPreviewName(null);
      onRefresh();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function handleBulkDownload() {
    const names = [...selected];
    if (!names.length) return;
    try {
      await downloadBulk(names);
      toast(`Downloading ${names.length} file(s) as ZIP`, 'info');
    } catch (err) { toast(err.message, 'error'); }
  }

  const fileProps = (file) => ({
    file,
    selected: selected.has(file.name),
    onToggle: () => toggle(file.name),
    onPreview: () => setPreviewName(file.name),
    onDownload: () => downloadFile(file.name),
    onDelete: () => handleDelete(file.name),
  });

  return (
    <section className={styles.workspace}>
      <div className={styles.pageHeader}>
        <div>
          <h1>Your files</h1>
          <p>Files shared on this local network session.</p>
        </div>
        <div className={styles.headerTools}>
          <div className={styles.search}><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search files" /></div>
          <div className={styles.selectWrap}>
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort files">
              <option value="name">Name</option><option value="size">Size</option><option value="date">Date</option>
            </select><ChevronDown size={14} />
          </div>
          <div className={styles.viewToggle}>
            <button className={view === 'list' ? styles.viewActive : ''} onClick={() => setView('list')} title="List view"><List size={17} /></button>
            <button className={view === 'grid' ? styles.viewActive : ''} onClick={() => setView('grid')} title="Grid view"><LayoutGrid size={17} /></button>
            <button className={view === 'tree' ? styles.viewActive : ''} onClick={() => setView('tree')} title="Folder view"><FolderTree size={17} /></button>
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <label><input type="checkbox" checked={displayed.length > 0 && displayed.every((f) => selected.has(f.name))} onChange={toggleAll} /> {selected.size ? `${selected.size} selected` : `${files.length} file${files.length === 1 ? '' : 's'}`}</label>
        <div>
          {selected.size > 0 && <>
            <button onClick={handleBulkDownload}><Download size={15} /> ZIP</button>
            <button className={styles.delete} onClick={handleBulkDelete}><Trash2 size={15} /> Delete</button>
          </>}
          <button onClick={reload} disabled={reloading} title="Refresh"><RefreshCw className={reloading ? styles.spinning : ''} size={15} /></button>
        </div>
      </div>

      {!files.length ? (
        <div className={styles.empty}><File size={28} /><strong>No files yet</strong><span>Upload a file above to share it on this network.</span></div>
      ) : !displayed.length ? (
        <div className={styles.empty}><Search size={28} /><strong>No matching files</strong><span>Try another search term.</span></div>
      ) : view === 'tree' ? (
        <div className={styles.tree}>
          {displayed.map((file) => (
            <div key={file.name} className={styles.treeRow}>
              <FileTypeIcon name={file.name} />
              <span>{file.name}</span><span className="mono">{humanSize(file)}</span>
              <Actions {...fileProps(file)} />
            </div>
          ))}
        </div>
      ) : view === 'grid' ? (
        <div className={styles.grid}>{displayed.map((file) => <GridCard key={file.name} {...fileProps(file)} />)}</div>
      ) : (
        <div className={styles.list}>{displayed.map((file) => <ListRow key={file.name} {...fileProps(file)} />)}</div>
      )}

      {preview && (
        <FilePreview
          file={preview}
          onClose={() => setPreviewName(null)}
          onDownload={() => downloadFile(preview.name)}
          onDelete={() => { handleDelete(preview.name); setPreviewName(null); }}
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
