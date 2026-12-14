import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Check, Clipboard, Copy, ExternalLink, Info,
  Radio, RefreshCw, Wifi, X,
} from 'lucide-react';
import styles from './QRModal.module.css';

function connectionUrl(serverInfo) {
  if (serverInfo?.url) return serverInfo.url;
  if (serverInfo?.ip && serverInfo?.port) {
    return `http://${serverInfo.ip}:${serverInfo.port}`;
  }
  return '';
}

export default function QRModal({
  serverInfo,
  serverInfoStatus,
  session,
  isMainSession,
  onRefresh,
  onClose,
}) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(null);
  const [copyError, setCopyError] = useState('');
  const [qrLoaded, setQrLoaded] = useState(false);
  const [qrError, setQrError] = useState(false);
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);
  const copyTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const touchStartY = useRef(0);

  const url = connectionUrl(serverInfo);
  const available = serverInfoStatus === 'available' && Boolean(url);
  const loading = serverInfoStatus === 'loading';
  const sessionLabel = isMainSession ? 'Main session' : session;

  const close = useCallback(() => {
    setVisible(false);
    closeTimerRef.current = setTimeout(onClose, 220);
  }, [onClose]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      clearTimeout(closeTimerRef.current);
      clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    onRefresh?.();
  }, [onRefresh]);

  useEffect(() => {
    setQrLoaded(false);
    setQrError(false);
  }, [url]);

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') {
        close();
        return;
      }
      if (event.key !== 'Tab' || !modalRef.current) return;
      const focusable = [...modalRef.current.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  async function copyText(text, target) {
    setCopyError('');
    try {
      try {
        await navigator.clipboard.writeText(text);
      } catch (_) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copiedSuccessfully = document.execCommand('copy');
        textarea.remove();
        if (!copiedSuccessfully) throw new Error('Clipboard access was denied');
      }
      setCopied(target);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(null), 1800);
    } catch (error) {
      setCopyError(error.message || 'Could not copy');
    }
  }

  const qrSrc = available
    ? `https://api.qrserver.com/v1/create-qr-code/?size=320x320&color=1C261E&bgcolor=FFFFFF&qzone=2&data=${encodeURIComponent(url)}`
    : null;

  return (
    <div
      className={`${styles.backdrop} ${visible ? styles.backdropVisible : ''}`}
      onClick={(event) => event.target === event.currentTarget && close()}
    >
      <section
        ref={modalRef}
        className={`${styles.modal} ${visible ? styles.modalVisible : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="connection-title"
        onTouchStart={(event) => {
          touchStartY.current = event.touches[0].clientY;
        }}
        onTouchEnd={(event) => {
          if (event.changedTouches[0].clientY - touchStartY.current > 60) close();
        }}
      >
        <header className={styles.header}>
          <div className={styles.headerTitle}>
            <span className={styles.headerIcon}><Radio size={21} /></span>
            <div>
              <h2 id="connection-title">Connect another device</h2>
              <p>Use the network address or scan the QR code.</p>
            </div>
          </div>
          <button ref={closeButtonRef} className={styles.close} onClick={close} aria-label="Close connection panel">
            <X size={18} />
          </button>
        </header>

        <div className={styles.body}>
          <section className={styles.qrSection} aria-label="QR code connection">
            <div className={styles.sectionHeading}>
              <span>1</span>
              <div><h3>Scan to connect</h3><p>Point another device's camera here.</p></div>
            </div>

            <div className={styles.qrFrame}>
              {loading && (
                <div className={styles.qrLoading}><RefreshCw size={24} /><span>Checking server…</span></div>
              )}
              {!loading && !available && (
                <div className={styles.qrUnavailable}>
                  <AlertTriangle size={26} />
                  <strong>Connection unavailable</strong>
                  <span>Check the server and try again.</span>
                </div>
              )}
              {available && qrSrc && (
                <>
                  {!qrLoaded && !qrError && <div className={styles.qrLoading}><RefreshCw size={24} /><span>Generating QR…</span></div>}
                  {qrError ? (
                    <div className={styles.qrUnavailable}>
                      <AlertTriangle size={26} />
                      <strong>QR could not load</strong>
                      <span>Copy the connection URL instead.</span>
                    </div>
                  ) : (
                    <img
                      src={qrSrc}
                      alt={`QR code for ${url}`}
                      className={`${styles.qr} ${qrLoaded ? styles.qrLoaded : ''}`}
                      onLoad={() => setQrLoaded(true)}
                      onError={() => setQrError(true)}
                    />
                  )}
                </>
              )}
            </div>

            <div className={styles.sessionBadge}>
              <Radio size={14} />
              <span>Active session</span>
              <strong>{sessionLabel}</strong>
            </div>
          </section>

          <div className={styles.details}>
            <section className={styles.addressSection} aria-label="Network address">
              <div className={styles.sectionHeading}>
                <span>2</span>
                <div><h3>Network address</h3><p>Use these details when scanning is unavailable.</p></div>
              </div>

              <div className={`${styles.status} ${styles[serverInfoStatus]}`}>
                <span className={styles.statusDot} />
                {loading
                  ? 'Loading connection information'
                  : available
                    ? 'Server available'
                    : 'Server unavailable'}
              </div>

              <div className={styles.addressGrid}>
                <div className={styles.field}>
                  <label>IP address</label>
                  <div className={styles.fieldRow}>
                    <code>{serverInfo?.ip || 'Unavailable'}</code>
                    <button
                      onClick={() => copyText(serverInfo?.ip || '', 'ip')}
                      disabled={!serverInfo?.ip}
                      aria-label="Copy IP address"
                    >
                      {copied === 'ip' ? <Check size={15} /> : <Copy size={15} />}
                      {copied === 'ip' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
                <div className={styles.field}>
                  <label>Port</label>
                  <div className={styles.port}><code>{serverInfo?.port || 'Unavailable'}</code></div>
                </div>
              </div>

              <div className={styles.field}>
                <label htmlFor="connection-url">Full connection URL</label>
                <div className={styles.urlRow}>
                  <input
                    id="connection-url"
                    readOnly
                    value={url}
                    placeholder={loading ? 'Loading…' : 'Unavailable'}
                    onFocus={(event) => event.target.select()}
                  />
                  <button
                    onClick={() => copyText(url, 'url')}
                    disabled={!url}
                    aria-label="Copy connection URL"
                  >
                    {copied === 'url' ? <Check size={16} /> : <Clipboard size={16} />}
                    {copied === 'url' ? 'Copied' : 'Copy URL'}
                  </button>
                </div>
              </div>

              <div className={styles.sessionInfo}>
                <span>Current session</span>
                <strong>{sessionLabel}</strong>
              </div>

              {copyError && <div className={styles.copyError}><AlertTriangle size={14} /> {copyError}</div>}
            </section>

            <section className={styles.instructionsSection} aria-label="Connection instructions">
              <div className={styles.sectionHeading}>
                <span>3</span>
                <div><h3>How to connect</h3><p>It takes only a few seconds.</p></div>
              </div>
              <ol className={styles.steps}>
                <li><span>1</span><p>Connect both devices to the same local network.</p></li>
                <li><span>2</span><p>Open the camera or QR scanner on the other device.</p></li>
                <li><span>3</span><p>Scan the QR code and open the connection URL.</p></li>
                <li><span>4</span><p>{isMainSession ? 'The Main session is open and ready.' : `Choose "${sessionLabel}" in the session picker, then enter its password.`}</p></li>
              </ol>

              <div className={styles.troubleshooting}>
                <Info size={15} />
                <div>
                  <strong>Cannot connect?</strong>
                  <p>Confirm both devices are on the same Wi-Fi, disable guest-network isolation, and verify the LocalDrop server is running.</p>
                </div>
              </div>

              {!available && (
                <button className={styles.retry} onClick={onRefresh} disabled={loading}>
                  <RefreshCw size={15} /> {loading ? 'Checking…' : 'Try again'}
                </button>
              )}
            </section>
          </div>
        </div>

        {available && (
          <a className={styles.openLink} href={url} target="_blank" rel="noreferrer">
            <ExternalLink size={15} /> Open connection URL
          </a>
        )}
      </section>
    </div>
  );
}
