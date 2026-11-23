import { SOURCE_URL } from '@/config';

export function Footer() {
  return (
    <footer className="footer muted small">
      <p>
        TrainerOurDrive is free software under the GNU Affero General Public License v3.{' '}
        {SOURCE_URL ? (
          <a href={SOURCE_URL} target="_blank" rel="noreferrer">
            Source code
          </a>
        ) : (
          <span>Source code: repository URL not configured (set VITE_SOURCE_URL).</span>
        )}
      </p>
      <p>
        Bluetooth protocol code adapted from{' '}
        <a href="https://github.com/dvmarinoff/Auuki" target="_blank" rel="noreferrer">
          Auuki
        </a>{' '}
        (AGPL-3.0).
      </p>
    </footer>
  );
}
