import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ResumeOfferView } from './RidePanel';
import { ResumedVideoHint } from './RouteVideo';

const NOW = 1_800_000_000_000;
const noop = () => {};
/** Server rendering separates text from expressions with comments; read it as a person would. */
const render = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');

describe('ResumeOfferView', () => {
  it('offers to resume at the distance, or discard', () => {
    const html = render(
      <ResumeOfferView
        offer={{ kind: 'offer', routeName: 'Col du Test', distanceM: 4210, savedAt: NOW - 5 * 60_000 }}
        now={NOW}
        onResume={noop}
        onDiscard={noop}
      />,
    );
    expect(html).toContain('Resume ride at 4.21 km');
    expect(html).toContain('Discard');
    expect(html).toContain('Col du Test');
    expect(html).toContain('5 min ago');
    expect(html).toContain('starts paused');
  });

  it('tells the rider which route to load when it is another one', () => {
    const html = render(
      <ResumeOfferView
        offer={{ kind: 'hint', routeName: 'Col du Test', distanceM: 4210, savedAt: NOW - 3 * 3_600_000 }}
        now={NOW}
        onResume={noop}
        onDiscard={noop}
      />,
    );
    expect(html).toContain('Load that route');
    expect(html).toContain('Col du Test');
    expect(html).toContain('3 h ago');
    expect(html).not.toContain('Resume ride at');
    expect(html).toContain('Discard');
  });

  it('shows nothing without an offer', () => {
    expect(render(<ResumeOfferView offer={null} now={NOW} onResume={noop} onDiscard={noop} />)).toBe('');
  });
});

describe('ResumedVideoHint', () => {
  it('asks for the video again and says where it will jump to', () => {
    const html = render(<ResumedVideoHint resumedAtM={4210} />);
    expect(html).toContain('4.21 km');
    expect(html).toContain('choose it again');
  });
  it('is absent for an ordinary ride', () => {
    expect(render(<ResumedVideoHint resumedAtM={null} />)).toBe('');
  });
});
