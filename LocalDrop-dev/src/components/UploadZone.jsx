import { useRef, useState } from 'react';
import { CloudUpload, FilePlus, FolderOpen } from 'lucide-react';
import styles from './UploadZone.module.css';

export default function UploadZone({ onFilesSelected }) {
  const fileRef = useRef();
  const folderRef = useRef();
  const [dragging, setDragging] = useState(false);

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    onFilesSelected(e.dataTransfer.files);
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
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => onFilesSelected(e.target.files)} />
        <input ref={folderRef} type="file" multiple webkitdirectory="" hidden onChange={(e) => onFilesSelected(e.target.files)} />
      </div>
    </section>
  );
}
