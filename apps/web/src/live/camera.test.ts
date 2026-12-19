import { describe, expect, it, rs } from '@rstest/core';
import { SCAN_VIDEO_CONSTRAINTS, openScanCamera, preferContinuousFocus, scheduleScanFrame } from './camera';

describe('scan camera', () => {
  it('asks for a large rear frame and falls back when that size is refused', async () => {
    const calls: MediaStreamConstraints[] = [];
    const stream = { getTracks: () => [] } as unknown as MediaStream;
    const getUserMedia = rs.fn(async (constraints: MediaStreamConstraints) => {
      calls.push(constraints);
      if (calls.length === 1) throw new DOMException('overconstrained', 'OverconstrainedError');
      return stream;
    });
    await expect(openScanCamera(getUserMedia)).resolves.toBe(stream);
    expect(calls.map((call) => call.audio)).toEqual([false, false]);
    expect(calls[0]?.video).toEqual(SCAN_VIDEO_CONSTRAINTS[0]);
    expect(calls[1]?.video).toEqual(SCAN_VIDEO_CONSTRAINTS[1]);
  });

  it('does not try another size after NotAllowedError or SecurityError', async () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const getUserMedia = rs.fn(async () => {
        throw new DOMException('denied', name);
      });
      await expect(openScanCamera(getUserMedia)).rejects.toMatchObject({ name });
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    }
  });

  it('tries the next size when the camera is busy or the size is refused', async () => {
    const stream = { getTracks: () => [] } as unknown as MediaStream;
    for (const name of ['NotReadableError', 'AbortError']) {
      const calls: string[] = [];
      const getUserMedia = rs.fn(async () => {
        calls.push(name);
        if (calls.length === 1) throw new DOMException('retry', name);
        return stream;
      });
      await expect(openScanCamera(getUserMedia)).resolves.toBe(stream);
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    }
  });

  it('requests continuous focus only when the track lists it', async () => {
    const apply = rs.fn(async () => undefined);
    const quiet = {
      getCapabilities: () => ({}),
      applyConstraints: apply,
    } as unknown as MediaStreamTrack;
    await preferContinuousFocus(quiet);
    expect(apply).not.toHaveBeenCalled();

    const focused = {
      getCapabilities: () => ({ focusMode: ['manual', 'continuous'] }),
      applyConstraints: apply,
    } as unknown as MediaStreamTrack;
    await preferContinuousFocus(focused);
    expect(apply).toHaveBeenCalledTimes(1);
    const calls = apply.mock.calls as unknown as ReadonlyArray<readonly [{ advanced?: { focusMode?: string }[] }]>;
    expect(calls[0]?.[0]?.advanced?.[0]?.focusMode).toBe('continuous');

    apply.mockRejectedValueOnce(new Error('refused'));
    await expect(preferContinuousFocus(focused)).resolves.toBeUndefined();
  });

  it('waits for the next video frame when the element can report one', () => {
    let cancelId = 0;
    const video = {
      requestVideoFrameCallback: (callback: () => void) => {
        callback();
        return 4;
      },
      cancelVideoFrameCallback: (id: number) => {
        cancelId = id;
      },
    } as unknown as HTMLVideoElement;
    let ran = false;
    const cancel = scheduleScanFrame(video, () => {
      ran = true;
    });
    expect(ran).toBe(true);
    cancel();
    expect(cancelId).toBe(4);
  });
});
