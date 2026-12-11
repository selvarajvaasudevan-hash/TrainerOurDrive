import { SOURCE_URL, SUPPORT_URL } from '@/config';
import { SupportButton } from './SupportButton';

/**
 * License and source link, shown inside the Diagnostics panel. Don't remove
 * it: AGPL-3.0 §13 requires the hosted site to offer its source to users (the
 * Bluetooth layer is adapted from Auuki, AGPL-3.0). GlobeRide (MIT) is credited
 * too, as its license asks. See NOTICE.md.
 */
export function SourceNotice() {
  return (
    <div className="source-notice small muted">
      <p>
        Spinterra is free software under the GNU AGPL v3.{' '}
        {SOURCE_URL ? (
          <a href={SOURCE_URL} target="_blank" rel="noreferrer">
            Source code
          </a>
        ) : (
          <span>Source code: set VITE_SOURCE_URL.</span>
        )}
      </p>
      <p>
        Includes code adapted from{' '}
        <a href="https://github.com/dvmarinoff/Auuki" target="_blank" rel="noreferrer">
          Auuki
        </a>{' '}
        (AGPL-3.0) and{' '}
        <a href="https://github.com/masonwyatt23/globeride" target="_blank" rel="noreferrer">
          GlobeRide
        </a>{' '}
        (MIT). Map data © OpenStreetMap contributors.
      </p>
      {SUPPORT_URL && (
        <p>
          <SupportButton />
        </p>
      )}
    </div>
  );
}
