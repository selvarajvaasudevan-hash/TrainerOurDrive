import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('renders both device cards and blank live tiles before anything connects', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Smart trainer');
    expect(html).toContain('Heart rate strap');
    expect(html.match(/>Connect</g)).toHaveLength(2);
    expect(html).toContain('>--<');
  });
});
