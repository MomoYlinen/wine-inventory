import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LabelCamera from './LabelCamera.svelte';

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function withCamera() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  return { stop, getUserMedia };
}

describe('LabelCamera', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  });

  it('gives a viewfinder shot together with where the frame guide sat in it', async () => {
    const { stop } = withCamera();
    const oncapture = vi.fn();
    const { container } = render(LabelCamera, { oncapture, oncancel: vi.fn() });
    const video = await waitFor(() => {
      const v = container.querySelector('video');
      if (!v) throw new Error('no video yet');
      return v as HTMLVideoElement;
    });
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    video.getBoundingClientRect = () => rect(24, 100, 390, 600);
    (container.querySelector('.frame') as HTMLElement).getBoundingClientRect = () => rect(24 + 74, 100 + 90, 242, 420);
    const shot = new Blob(['s'], { type: 'image/jpeg' });
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') return realCreate(tag);
      return { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (cb: (b: Blob | null) => void) => cb(shot) } as unknown as HTMLElement;
    }) as typeof document.createElement);

    await fireEvent.click(screen.getByRole('button', { name: 'Ota kuva' }));

    expect(oncapture).toHaveBeenCalledTimes(1);
    const [photo, frame] = oncapture.mock.calls[0];
    expect(photo).toBe(shot);
    expect(frame.x).toBeCloseTo(0.19, 2);
    expect(frame.y).toBeCloseTo(0.197, 2);
    expect(frame.w).toBeCloseTo(0.621, 2);
    expect(frame.h).toBeCloseTo(0.606, 2);
    expect(stop).toHaveBeenCalled(); // the camera is switched off once the photo is taken
  });

  it('still cuts to the middle of a viewfinder shot when the guide cannot be measured (never the whole frame)', async () => {
    withCamera();
    const oncapture = vi.fn();
    const { container } = render(LabelCamera, { oncapture, oncancel: vi.fn() });
    const video = await waitFor(() => {
      const v = container.querySelector('video');
      if (!v) throw new Error('no video yet');
      return v as HTMLVideoElement;
    });
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    // jsdom lays nothing out: every rectangle is 0 × 0, like a screen that has not been drawn yet
    const shot = new Blob(['s'], { type: 'image/jpeg' });
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') return realCreate(tag);
      return { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (cb: (b: Blob | null) => void) => cb(shot) } as unknown as HTMLElement;
    }) as typeof document.createElement);
    await fireEvent.click(screen.getByRole('button', { name: 'Ota kuva' }));
    expect(oncapture).toHaveBeenCalledWith(shot, { x: 0.19, y: 0.15, w: 0.62, h: 0.7 });
  });

  it('gives a picked file without a frame', async () => {
    const oncapture = vi.fn();
    const { container } = render(LabelCamera, { oncapture, oncancel: vi.fn() });
    const gallery = container.querySelectorAll('input[type="file"]')[1] as HTMLInputElement;
    const file = new File(['f'], 'label.jpg', { type: 'image/jpeg' });
    Object.defineProperty(gallery, 'files', { value: [file], configurable: true });
    await fireEvent.change(gallery);
    expect(oncapture).toHaveBeenCalledWith(file, null);
  });

  it('stops the camera and calls oncancel on Peruuta', async () => {
    const { stop, getUserMedia } = withCamera();
    const oncancel = vi.fn();
    const { container } = render(LabelCamera, { oncapture: vi.fn(), oncancel });
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    await fireEvent.click(screen.getByRole('button', { name: 'Peruuta' }));
    expect(stop).toHaveBeenCalled();
    expect(oncancel).toHaveBeenCalledTimes(1);
  });

  it('says why and disables the controls when blocked', () => {
    render(LabelCamera, { blocked: true, oncapture: vi.fn(), oncancel: vi.fn() });
    expect(screen.getByText('Lisääminen vaatii yhteyden.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Ota kuva' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Valitse kuvista' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
