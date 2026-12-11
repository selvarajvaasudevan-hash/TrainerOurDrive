import { CONTACT_EMAIL, SOURCE_URL } from '@/config';
import { LegalLayout } from './LegalLayout';

export function TermsPage() {
  return (
    <LegalLayout title="Terms of use">
      <p>
        Spinterra is a product of Vaasu Software Solutions, Halifax, Nova Scotia, Canada. By using it you agree to these
        terms.
      </p>

      <h2>A free app, provided as is</h2>
      <p>
        Spinterra is free to use. It's provided "as is" and "as available", without warranties of any kind. It may have
        bugs, show inaccurate numbers, lose a ride or be unavailable, and we may change or stop it at any time. To the
        extent the law allows, we aren't liable for any loss, damage or injury that comes from using it.
      </p>

      <h2>Who can use it</h2>
      <p>
        You must be at least 13 years old to use Spinterra. If you're under 18, you need a parent's or guardian's OK.
      </p>

      <h2>Ride safely</h2>
      <p>
        The app changes your smart trainer's resistance while you ride, and it can't see you or your equipment. You're
        responsible for using your trainer safely: set it up as its maker says, check your bike is secure, keep children
        and pets clear of the moving parts, and stop if something seems wrong. Exercise has risks; if you're unsure
        whether it's safe for you, ask a doctor first. Spinterra doesn't give medical or training advice.
      </p>

      <h2>Group rooms and your routes</h2>
      <p>
        Only share routes you're allowed to share, and be considerate to the people you ride with. Anyone with a room code
        can join the room. We may remove rooms or accounts that are used to abuse the service or other people.
      </p>

      <h2>Supporter tips</h2>
      <p>
        Tips sent through Stripe or Ko-fi are voluntary and non-refundable, except where the law requires a refund. A
        tip doesn't buy extra features or a service.
      </p>

      <h2>Open source</h2>
      <p>
        Spinterra is free software under the{' '}
        <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
          GNU Affero General Public License v3.0
        </a>
        .{' '}
        {SOURCE_URL ? (
          <>
            You can get the{' '}
            <a href={SOURCE_URL} target="_blank" rel="noreferrer">
              source code
            </a>
            .
          </>
        ) : (
          <>Email us for the source code.</>
        )}{' '}
        These terms don't limit the rights that licence gives you.
      </p>

      <h2>Privacy</h2>
      <p>
        The <a href="/privacy">privacy policy</a> says what information the app handles.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of Nova Scotia, Canada, and the federal laws of Canada that apply there.
      </p>

      <h2>Changes and contact</h2>
      <p>
        We may update these terms; the date at the top shows the latest version. Questions:{' '}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalLayout>
  );
}
