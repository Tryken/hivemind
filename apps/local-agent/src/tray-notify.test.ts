import { describe, expect, it, vi } from 'vitest';
import { createTrayNotifier, NOTIFY_DEBOUNCE_MS } from './tray-notify';

const setup = (prefs = { notifyQuestions: true, notifyDisconnect: true }) => {
  const show = vi.fn();
  let t = 1000;
  const notify = createTrayNotifier({ prefs: () => prefs, show, now: () => t });
  return { show, notify, advance: (ms: number) => (t += ms) };
};

describe('tray notifier', () => {
  it('notifies on open question and permission', () => {
    const { show, notify } = setup();
    expect(notify('question')).toBe(true);
    expect(notify('permission')).toBe(true);
    expect(show).toHaveBeenCalledTimes(2);
    expect(show.mock.calls[0]![0]).toBe('Rückfrage offen');
  });

  it('notifies on lost connection', () => {
    const { show, notify } = setup();
    expect(notify('disconnected')).toBe(true);
    expect(show).toHaveBeenCalledWith('Verbindung getrennt', expect.any(String));
  });

  it('stays silent when the switch is off', () => {
    const { show, notify } = setup({ notifyQuestions: false, notifyDisconnect: false });
    notify('question');
    notify('permission');
    notify('disconnected');
    expect(show).not.toHaveBeenCalled();
  });

  it('debounces repeats of the same event', () => {
    const { show, notify, advance } = setup();
    notify('disconnected');
    advance(1000);
    expect(notify('disconnected')).toBe(false);
    advance(NOTIFY_DEBOUNCE_MS);
    expect(notify('disconnected')).toBe(true);
    expect(show).toHaveBeenCalledTimes(2);
  });
});
