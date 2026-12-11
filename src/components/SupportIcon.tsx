import { faMugHot } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

/** The mug beside every support link. Decoration only: the link's text says what it is. */
export function SupportIcon() {
  return <FontAwesomeIcon icon={faMugHot} className="support-icon" aria-hidden="true" />;
}
