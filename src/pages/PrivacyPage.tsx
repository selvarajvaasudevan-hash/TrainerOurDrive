import { CONTACT_EMAIL } from '@/config';
import { LegalLayout } from './LegalLayout';

/**
 * Every statement here describes what the code does. If you change what is stored or sent
 * (accounts, rooms, browser storage, map providers), change this page and LEGAL_UPDATED.
 */
export function PrivacyPage() {
  const email = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
  return (
    <LegalLayout title="Privacy policy">
      <p>
        Spinterra is run by Vaasu Software Solutions in Halifax, Nova Scotia, Canada. This page says what the app does
        with your information.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>You can ride without an account. Your settings and rides then stay in your browser.</li>
        <li>If you sign in or ride in a group room, some information is sent to our database service, Supabase.</li>
        <li>No ads, no analytics or tracking scripts, and we don't sell or rent your data.</li>
      </ul>

      <h2>Information kept in your browser</h2>
      <p>The app saves these in your browser's local storage, on your device:</p>
      <ul>
        <li>your rider weight, bike weight and wheel size, and the name you use in group rooms;</li>
        <li>app settings, such as trainer difficulty, map view, screen layout, voice warnings and video timing;</li>
        <li>
          how you like the street view to look (time of day, quality, and real map details on or off), under the name
          trainerourdrive.streetLook; it is never sent to us or to a group room;
        </li>
        <li>
          your latest ride: the route's name, and for each second your position on the route, speed, power, cadence and
          heart rate;
        </li>
        <li>where you got to in an unfinished ride, so you can resume it after a reload;</li>
        <li>
          map details downloaded for a route's street view (buildings, roads and trees around it), so they needn't be
          downloaded again, in the browser's IndexedDB;
        </li>
        <li>if you sign in, the token that keeps you signed in.</li>
      </ul>
      <p>
        We don't set cookies. Clearing this site's data in your browser removes all of the above. GPX files and videos
        you open are read on your device, and videos are never uploaded. A route's coordinates are sent to us only if you
        create a group room with it, or as part of a ride saved to your account.
      </p>
      <p>
        Your trainer and heart rate strap connect to your browser over Bluetooth. Their readings leave your device only
        as described below.
      </p>

      <h2>Accounts (optional)</h2>
      <p>
        To sign in you give us your email address, and we send you a sign-in link. There's no password. Sign-in and
        account storage are provided by Supabase, and the email is sent through Resend. While you're signed in we store:
      </p>
      <ul>
        <li>your email address;</li>
        <li>your name, rider weight, bike weight and trainer difficulty, so they follow you to other devices;</li>
        <li>
          your saved rides: the route's name, start time, moving time, distance, climbing and average power, plus a
          ride file (.FIT) with your position on the route, elevation, speed, power, cadence and heart rate over the
          ride.
        </li>
      </ul>
      <p>
        A ride longer than about a minute is saved to your account automatically when it ends. Other users can't see
        your account or your rides. As the operator, we have access to the database.
      </p>

      <h2>Group rooms (optional)</h2>
      <p>You don't need an account to use a room. Anyone who has the room's code can join it.</p>
      <ul>
        <li>
          <strong>Creating a room</strong> uploads the route's name and its coordinates and elevation, so others can ride
          it. A route can show where you live, so choose it with that in mind.
        </li>
        <li>
          <strong>While you're in a room</strong>, about once a second the others receive your name, whether you're
          riding or paused, how far along the route you are, your speed, power and watts per kilogram, and your heart
          rate if a strap is connected. We don't save this live data.
        </li>
        <li>
          The host also shares the route's length and point count and, if they use a video, the video file's size and
          length. The video itself is never sent.
        </li>
      </ul>
      <p>
        A room's code stops working after 14 days, and the room's data, including its route, is deleted automatically
        after 30 days. To have it deleted sooner, email us the room code.
      </p>

      <h2>Maps</h2>
      <p>
        Map pictures and map data are loaded straight from other services. Like any website you visit, they receive your
        IP address and browser details, and they can tell which area of the map you're looking at, which is roughly where
        your route is.
      </p>
      <ul>
        <li>
          <a href="https://openfreemap.org">OpenFreeMap</a>: the 3D map and street view;
        </li>
        <li>
          <a href="https://osmfoundation.org/wiki/Privacy_Policy">OpenStreetMap</a>: the flat map;
        </li>
        <li>
          <a href="https://registry.opendata.aws/terrain-tiles/">Amazon Web Services terrain tiles</a>: hills in the 3D
          map;
        </li>
        <li>
          <a href="https://www.maptiler.com/privacy-policy/">MapTiler</a>: the small satellite map on the ride screen.
        </li>
      </ul>

      <h3>Street view map details</h3>
      <p>
        When you use the street view, your browser sends the area around your route (the boundaries of small boxes along
        it) to the <a href="https://wiki.osmfoundation.org/wiki/Privacy_Policy">OpenStreetMap</a> Overpass service, at
        overpass-api.de or a public mirror such as overpass.openstreetmap.fr, to download the real buildings, roads and
        trees there. The service can therefore tell roughly where your route is and, like any website you visit, receives
        your IP address and browser details. The request goes straight from your browser: it doesn't pass through us. The
        details are stored only in your browser, where Diagnostics can clear them.
      </p>

      <h2>Services we rely on</h2>
      <ul>
        <li>
          <a href="https://vercel.com/legal/privacy-policy">Vercel</a> hosts the website. Its servers receive your IP
          address and browser details when you load it.
        </li>
        <li>
          <a href="https://supabase.com/privacy">Supabase</a> runs sign-in, the database, file storage and the live
          connection for group rooms.
        </li>
        <li>
          <a href="https://resend.com/legal/privacy-policy">Resend</a> sends the sign-in emails. It receives your email
          address.
        </li>
      </ul>

      <h2>Where your information is kept</h2>
      <p>
        Account data and saved rides are stored in the United States, so your information is processed outside Canada.
        Group room routes are stored there too. The other services above, and the map providers, may also process
        information outside Canada.
      </p>

      <h2>Tips</h2>
      <p>
        The support links are ordinary links to <a href="https://stripe.com/privacy">Stripe</a>: nothing from Stripe
        loads unless you click one. Tips are processed by Stripe under its own privacy policy. We don't see your card
        details. Stripe may share your name, email address and any message with us.
      </p>

      <h2>Deleting your data</h2>
      <ul>
        <li>
          <strong>A saved ride:</strong> press Delete next to it under My rides.
        </li>
        <li>
          <strong>Your account and everything in it:</strong> email {email} from the address you signed in with. We'll
          delete your account, profile, rides and ride files within 30 days.
        </li>
        <li>
          <strong>A group room:</strong> it's deleted after 30 days; email us the room code to have it deleted sooner.
        </li>
        <li>
          <strong>Data in your browser:</strong> clear this site's data in your browser settings. Signing out alone
          doesn't remove it.
        </li>
      </ul>
      <p>We keep account data until you delete it or ask us to.</p>

      <h2>Questions and changes</h2>
      <p>
        You can ask for a copy of your information, ask us to correct it, or ask anything else at {email}. If this policy
        changes, we'll update this page and the date at the top.
      </p>
    </LegalLayout>
  );
}
