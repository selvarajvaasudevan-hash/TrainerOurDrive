import { SOURCE_URL } from '@/config';

/**
 * Kept deliberately small, but don't remove it: AGPL-3.0 §13 requires the
 * hosted site to offer its source to users (the Bluetooth layer is adapted
 * from Auuki, AGPL-3.0). See NOTICE.md.
 */
export function Footer() {
  return (
    <footer className="footer">
      {SOURCE_URL ? (
        <a href={SOURCE_URL} target="_blank" rel="noreferrer" title="Free software under the GNU AGPL v3">
          Source (AGPL)
        </a>
      ) : (
        <span>Source (AGPL): set VITE_SOURCE_URL</span>
      )}
    </footer>
  );
}
