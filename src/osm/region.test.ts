import { describe, expect, it } from 'vitest';
import { driveOverride, driveSideAt, lookAt, regionAt, sideSign } from './region';

/** Places are named here only to give the tests real coordinates; the code knows no place names. */
describe('region from a location', () => {
  it('an Indian city: traffic keeps left, buildings are tropical plaster', () => {
    expect(regionAt(13.0827, 80.2707)).toEqual({ drive: 'left', look: 'tropical' });
    expect(regionAt(28.6139, 77.209)).toEqual({ drive: 'left', look: 'tropical' });
  });

  it('a Canadian city: traffic keeps right, buildings are North American', () => {
    expect(regionAt(44.6488, -63.5752)).toEqual({ drive: 'right', look: 'northAmerica' });
    expect(regionAt(49.2827, -123.1207)).toEqual({ drive: 'right', look: 'northAmerica' });
  });

  it('the same rules give the right answer for other places', () => {
    expect(regionAt(51.5074, -0.1278)).toEqual({ drive: 'left', look: 'temperate' });
    expect(regionAt(48.8566, 2.3522)).toEqual({ drive: 'right', look: 'temperate' });
    expect(driveSideAt(-33.8688, 151.2093)).toBe('left');
    expect(driveSideAt(35.6762, 139.6503)).toBe('left');
    expect(driveSideAt(1.3521, 103.8198)).toBe('left');
    expect(regionAt(19.4326, -99.1332)).toEqual({ drive: 'right', look: 'tropical' });
    expect(regionAt(25.2048, 55.2708)).toEqual({ drive: 'right', look: 'tropical' });
    expect(driveSideAt(34.5553, 69.2075)).toBe('right');
  });

  it('is a pure function of the location', () => {
    expect(regionAt(13.0827, 80.2707)).toEqual(regionAt(13.0827, 80.2707));
    expect(lookAt(13.0827, 80.2707 + 360)).toBe('tropical');
  });

  it('can be overridden from the address', () => {
    expect(driveOverride('?drive=left')).toBe('left');
    expect(driveOverride('?x=1&drive=right')).toBe('right');
    expect(driveOverride('?drive=up')).toBeNull();
    expect(driveOverride('')).toBeNull();
  });

  it('mirrors lateral offsets for left-hand traffic', () => {
    expect(sideSign('right')).toBe(1);
    expect(sideSign('left')).toBe(-1);
  });
});
