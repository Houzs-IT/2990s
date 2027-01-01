import styles from './Dashboard.module.css';

const HUB_URL = 'https://support.houzscentury.com/health?tab=2990';

/* System Health lives in the IT Hub since January 2027. Kept for old bookmarks. */
export const SystemHealthMoved = () => (
  <div className={styles.page}>
    <header className={styles.header}>
      <h2 className="t-h2">System Health has moved to IT Support</h2>
      <p className="t-body fg-muted">
        It is now in IT Support, under Admin, System health, 2990s.
      </p>
    </header>
    <p className="t-body">
      <a href={HUB_URL} target="_blank" rel="noreferrer">Open IT Support</a>
    </p>
    <p className="t-body fg-muted">
      You need an IT Support account that may see System health. If it does not open, ask IT.
    </p>
  </div>
);
