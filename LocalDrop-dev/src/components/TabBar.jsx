import { Activity, Clipboard, Files, Info, LogOut, MessageCircle, MoreHorizontal, Network, QrCode, Settings, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import styles from './TabBar.module.css';

const TABS = [
  { id: 'files', label: 'Files', icon: Files },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'clipboard', label: 'Clipboard', icon: Clipboard },
  { id: 'activity', label: 'Activity', icon: Activity },
];

export default function TabBar({
  active,
  onChange,
  session,
  serverInfo,
  onOpenSettings,
  onQR,
  onLogout,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const navButton = (item) => {
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        className={`${styles.navItem} ${active === item.id ? styles.active : ''}`}
        onClick={() => onChange(item.id)}
        aria-current={active === item.id ? 'page' : undefined}
      >
        <Icon size={18} />
        <span>{item.label}</span>
      </button>
    );
  };

  function openSettings(section) {
    setMoreOpen(false);
    onOpenSettings(section);
  }

  return (
    <aside className={styles.sidebar}>
      <div className={styles.sectionLabel}>Workspace</div>
      <nav className={styles.nav}>{TABS.map(navButton)}</nav>
      <button
        className={`${styles.navItem} ${styles.mobileMore} ${moreOpen ? styles.active : ''}`}
        onClick={() => setMoreOpen(true)}
        aria-expanded={moreOpen}
      >
        <MoreHorizontal size={18} />
        <span>More</span>
      </button>

      <div className={styles.sessionCard}>
        <div className={styles.sessionHeading}>
          <ShieldCheck size={16} />
          <span>Session</span>
        </div>
        <strong>{session === 'main' ? 'Main session' : session}</strong>
        <div className={styles.sessionStatus}><span /> Local network</div>
      </div>

      <div className={styles.bottom}>
        {navButton({ id: 'settings', label: 'Settings', icon: Settings })}
      </div>

      {moreOpen && (
        <div className={styles.moreBackdrop} onClick={(e) => e.target === e.currentTarget && setMoreOpen(false)}>
          <section className={styles.moreSheet} role="dialog" aria-modal="true" aria-label="More options">
            <header>
              <div><strong>More</strong><span>Session and app controls</span></div>
              <button onClick={() => setMoreOpen(false)} aria-label="Close more menu"><X size={17} /></button>
            </header>
            <div className={styles.sessionSummary}>
              <span><ShieldCheck size={17} /></span>
              <div><strong>{session === 'main' ? 'Main session' : session}</strong><small className="mono">{serverInfo ? `${serverInfo.ip}:${serverInfo.port}` : 'Local network'}</small></div>
            </div>
            <div className={styles.moreList}>
              <button onClick={() => openSettings('appearance')}><Settings size={18}/><span><strong>Settings</strong><small>Appearance and preferences</small></span></button>
              <button onClick={() => openSettings('session')}><Info size={18}/><span><strong>Session information</strong><small>Current room and controls</small></span></button>
              <button onClick={() => openSettings('security')}><ShieldCheck size={18}/><span><strong>Security</strong><small>Password and access settings</small></span></button>
              <button onClick={() => openSettings('network')}><Network size={18}/><span><strong>Network</strong><small>Server address and status</small></span></button>
              <button onClick={() => { setMoreOpen(false); onQR(); }}><QrCode size={18}/><span><strong>QR connection</strong><small>Connect another device</small></span></button>
              <button className={styles.logout} onClick={() => { setMoreOpen(false); onLogout(); }}><LogOut size={18}/><span><strong>{session === 'main' ? 'Switch session' : 'Leave session'}</strong><small>Return to session picker</small></span></button>
            </div>
          </section>
        </div>
      )}
    </aside>
  );
}
