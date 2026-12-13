import { describe, expect, it } from 'vitest';
import { fullscreenKind, ICON, onButton } from './fullscreen';

describe('full-screen button', () => {
  it('goes full screen where the browser can, and hints at the home screen on a phone that cannot', () => {
    expect(fullscreenKind({ standalone: false, api: true, touch: false })).toBe('api');
    expect(fullscreenKind({ standalone: false, api: true, touch: true })).toBe('api');
    expect(fullscreenKind({ standalone: false, api: false, touch: true })).toBe('hint');
  });

  it('is not there when started from the home screen, or on a desktop browser that cannot', () => {
    expect(fullscreenKind({ standalone: true, api: true, touch: true })).toBe('none');
    expect(fullscreenKind({ standalone: true, api: false, touch: true })).toBe('none');
    expect(fullscreenKind({ standalone: false, api: false, touch: false })).toBe('none');
  });

  it('takes presses on and around the icon in the corner only', () => {
    expect(onButton(ICON.x + 2, ICON.y + 2)).toBe(true);
    expect(onButton(0, 0)).toBe(true);
    expect(onButton(19, 15)).toBe(true);
    expect(onButton(20, 5)).toBe(false);
    expect(onButton(5, 16)).toBe(false);
    expect(onButton(160, 100)).toBe(false);
  });
});
