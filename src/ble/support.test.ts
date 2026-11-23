import { describe, expect, it } from 'vitest';
import { isAppleMobileDevice } from './support';

const UA = {
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
};

describe('isAppleMobileDevice', () => {
  it('detects iPhone browsers, including Chrome', () => {
    expect(isAppleMobileDevice(UA.iphoneChrome, 5)).toBe(true);
    expect(isAppleMobileDevice(UA.iphoneSafari, 5)).toBe(true);
  });

  it('detects an iPad that reports a desktop Mac user agent', () => {
    expect(isAppleMobileDevice(UA.ipadDesktopMode, 5)).toBe(true);
  });

  it('does not flag a real Mac, Android or Windows', () => {
    expect(isAppleMobileDevice(UA.macChrome, 0)).toBe(false);
    expect(isAppleMobileDevice(UA.androidChrome, 5)).toBe(false);
    expect(isAppleMobileDevice(UA.windowsEdge, 10)).toBe(false);
  });
});
