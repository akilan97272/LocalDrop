import { CloudUpload, Moon, QrCode, Radio, Sun, LogOut } from 'lucide-react';
import styles from './Header.module.css';

export default function Header({
  serverInfo,
  session,
  isMainSession,
  onQR,
  theme,
  onToggleTheme,
  onLogout,
  onTransfers,
  transferCount = 0,
  serverInfoStatus = 'loading',
}) {
  const connectionAvailable = serverInfoStatus === 'available' && serverInfo;
  const connectionText = connectionAvailable
    ? `${serverInfo.ip}:${serverInfo.port}`
    : serverInfoStatus === 'loading'
      ? 'Checking connection'
      : 'Server unavailable';

  return (
    <header className={styles.header}>
      <div className={styles.brand}>
        <span className={styles.brandIcon}><Radio size={18} /></span>
        <span>Local<span>Drop</span></span>
      </div>

      <div className={styles.context}>
        <span className={`${styles.statusDot} ${styles[serverInfoStatus]}`} />
        <span>{connectionText}</span>
        <span className={styles.divider} />
        <span className={styles.sessionName}>{isMainSession ? 'Main session' : session}</span>
      </div>

      <div className={styles.mobileContext}>
        <span className={styles.statusDot} />
        <span>{isMainSession ? 'Main' : session}</span>
      </div>

      <div className={styles.controls}>
        <button
          className={styles.networkButton}
          onClick={onQR}
          title="Connect another device"
          aria-label="Connect another device"
        >
          <QrCode size={15} />
          <span className={styles.networkLabel}>Connect device</span>
          {connectionAvailable && (
            <span className={`${styles.networkAddress} mono`}>
              {serverInfo.ip}:{serverInfo.port}
            </span>
          )}
        </button>
        <button className={styles.iconButton} onClick={onTransfers} title="Open transfer queue">
          <CloudUpload size={17} />
          {transferCount > 0 && <span className={styles.transferBadge}>{transferCount}</span>}
        </button>
        <button className={styles.iconButton} onClick={onToggleTheme} title="Toggle theme">
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button className={`${styles.iconButton} ${styles.logoutButton}`} onClick={onLogout} title={isMainSession ? 'Switch session' : 'Leave session'}>
          <LogOut size={17} />
        </button>
      </div>
    </header>
  );
}
