const IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif',
]);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'ogg', 'mkv', 'avi']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus']);
const PDF_EXTENSIONS = new Set(['pdf']);
const ARCHIVE_EXTENSIONS = new Set(['zip', 'tar', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz']);
const EXECUTABLE_EXTENSIONS = new Set(['exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'appimage']);
const CODE_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'kt', 'swift', 'c', 'cpp', 'cs',
  'go', 'rs', 'rb', 'php', 'sh', 'bash', 'zsh', 'html', 'css', 'scss',
  'json', 'xml', 'yaml', 'yml', 'toml', 'sql', 'lua', 'r', 'jl', 'vue',
  'svelte', 'dockerfile', 'makefile',
]);
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'log', 'env', 'ini', 'conf']);

export function getFileExtension(name = '') {
  const base = name.split('/').pop() || name;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function getFileKind(file = {}) {
  const name = file.name || '';
  const extension = getFileExtension(name);
  const mime = (file.mime || file.type || '').toLowerCase();

  if (IMAGE_EXTENSIONS.has(extension) || mime.startsWith('image/')) return 'image';
  if (VIDEO_EXTENSIONS.has(extension) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXTENSIONS.has(extension) || mime.startsWith('audio/')) return 'audio';
  if (PDF_EXTENSIONS.has(extension) || mime.includes('pdf')) return 'pdf';
  if (ARCHIVE_EXTENSIONS.has(extension) || mime.includes('zip') || mime.includes('tar') || mime.includes('gzip')) return 'archive';
  if (EXECUTABLE_EXTENSIONS.has(extension)) return 'executable';
  if (CODE_EXTENSIONS.has(extension)) return 'code';
  if (TEXT_EXTENSIONS.has(extension) || mime.startsWith('text/') || file.kind === 'text') return 'text';
  if (file.kind && ['image', 'video', 'audio', 'pdf', 'archive', 'text'].includes(file.kind)) {
    return file.kind;
  }
  return 'unknown';
}

export function getFileTypeLabel(file) {
  const kind = getFileKind(file);
  const labels = {
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    pdf: 'PDF',
    archive: 'Archive',
    executable: 'Executable',
    code: 'Code',
    text: 'Text',
    unknown: 'File',
  };
  return labels[kind];
}

export function getPreviewType(file) {
  const kind = getFileKind(file);
  if (['image', 'video', 'audio', 'pdf', 'code'].includes(kind)) return kind;
  if (kind === 'text') return 'code';
  return 'unsupported';
}

export function isImageFile(file) {
  return getFileKind(file) === 'image';
}
