import { PrivacyPage } from './PrivacyPage';
import { TermsPage } from './TermsPage';

const PAGES = [
  { path: '/privacy', title: 'Privacy policy', Page: PrivacyPage },
  { path: '/terms', title: 'Terms of use', Page: TermsPage },
];

/** The legal page at this address, or null for the app. A trailing slash is fine. */
export const legalPageFor = (pathname: string) => PAGES.find((p) => p.path === pathname.replace(/\/+$/, '')) ?? null;
