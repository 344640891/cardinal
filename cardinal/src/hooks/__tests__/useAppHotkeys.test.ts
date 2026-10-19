import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { subscribeQuickLookKeydown } from '../../runtime/tauriEventRuntime';
import { openResultPath } from '../../utils/openResultPath';
import { revealResultPath } from '../../utils/revealResultPath';
import { useAppHotkeys } from '../useAppHotkeys';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('../../runtime/tauriEventRuntime', () => ({
  subscribeQuickLookKeydown: vi.fn(),
}));

vi.mock('../../utils/openResultPath', () => ({
  openResultPath: vi.fn(),
}));

vi.mock('../../utils/revealResultPath', () => ({
  revealResultPath: vi.fn(),
}));

const mockedSubscribeQuickLookKeydown = vi.mocked(subscribeQuickLookKeydown);
const mockedInvoke = vi.mocked(invoke);
const mockedOpenResultPath = vi.mocked(openResultPath);
const mockedRevealResultPath = vi.mocked(revealResultPath);

type HookProps = {
  activeTab: 'files' | 'events';
  activeRowIndex: number | null;
  getSelectedPaths: () => string[];
  selectedIndicesRef: { current: number[] };
  focusSearchInput: () => void;
  focusAndSelectSearchInput: () => void;
  clearSelection: () => void;
  navigateSelection: (delta: 1 | -1, options?: { extend?: boolean }) => void;
  triggerQuickLook: () => void;
};

describe('useAppHotkeys', () => {
  const quickLookUnlisten = vi.fn();
  const focusSearchInput = vi.fn();
  const focusAndSelectSearchInput = vi.fn();
  const clearSelection = vi.fn();
  const navigateSelection = vi.fn();
  const triggerQuickLook = vi.fn();

  let quickLookListener: ((payload: any) => void) | null;

  const renderHotkeys = (overrides: Partial<HookProps> = {}) =>
    renderHook((props: HookProps) => useAppHotkeys(props), {
      initialProps: {
        activeTab: 'files',
        activeRowIndex: 1,
        getSelectedPaths: () => ['/tmp/a', '/tmp/b'],
        selectedIndicesRef: { current: [0] },
        focusSearchInput,
        focusAndSelectSearchInput,
        clearSelection,
        navigateSelection,
        triggerQuickLook,
        ...overrides,
      },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    quickLookListener = null;
    mockedInvoke.mockResolvedValue(undefined);

    mockedSubscribeQuickLookKeydown.mockImplementation((listener) => {
      quickLookListener = listener;
      return quickLookUnlisten;
    });
  });

  it('handles Meta+F, Meta+R, Meta+O, and Meta+C shortcuts on files tab', async () => {
    renderHotkeys();

    const findEvent = new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(findEvent);
    });
    expect(focusAndSelectSearchInput).toHaveBeenCalledTimes(1);
    expect(findEvent.defaultPrevented).toBe(true);

    const openEvent = new KeyboardEvent('keydown', {
      key: 'o',
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(openEvent);
    });
    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/a');
    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/b');

    mockedOpenResultPath.mockClear();
    const revealEvent = new KeyboardEvent('keydown', {
      key: 'r',
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(revealEvent);
    });
    expect(mockedRevealResultPath).toHaveBeenCalledWith('/tmp/a');
    expect(mockedRevealResultPath).toHaveBeenCalledWith('/tmp/b');
    expect(mockedRevealResultPath).toHaveBeenCalledTimes(2);
    expect(mockedOpenResultPath).not.toHaveBeenCalled();

    const copyEvent = new KeyboardEvent('keydown', {
      key: 'c',
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(copyEvent);
    });
    expect(mockedInvoke).toHaveBeenCalledWith('copy_files_to_clipboard', {
      paths: ['/tmp/a', '/tmp/b'],
    });
  });

  it('opens selected results with Enter', () => {
    renderHotkeys();

    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(enterEvent);
    });

    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/a');
    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/b');
    expect(enterEvent.defaultPrevented).toBe(true);
  });

  it('resolves paths from the list when a memoized selection snapshot is stale', () => {
    renderHotkeys({ getSelectedPaths: () => ['/tmp/fresh-result'] });

    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(enterEvent);
    });

    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/fresh-result');
    expect(enterEvent.defaultPrevented).toBe(true);
  });

  it('resolves hydrated paths at shortcut time instead of using a stale snapshot', () => {
    const getSelectedPaths = vi.fn(() => ['/tmp/hydrated/file.txt']);
    renderHotkeys({ getSelectedPaths });

    const revealEvent = new KeyboardEvent('keydown', {
      key: 'r',
      metaKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(revealEvent);
    });

    expect(getSelectedPaths).toHaveBeenCalledTimes(1);
    expect(mockedRevealResultPath).toHaveBeenCalledWith('/tmp/hydrated/file.txt');
    expect(mockedOpenResultPath).not.toHaveBeenCalled();
    expect(revealEvent.defaultPrevented).toBe(true);
  });

  it('opens a hydrated selected result with Enter even when the render snapshot is empty', () => {
    const getSelectedPaths = vi.fn(() => ['/tmp/hydrated/file.txt']);
    renderHotkeys({ getSelectedPaths });

    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(enterEvent);
    });

    expect(getSelectedPaths).toHaveBeenCalledTimes(1);
    expect(mockedOpenResultPath).toHaveBeenCalledWith('/tmp/hydrated/file.txt');
    expect(enterEvent.defaultPrevented).toBe(true);
  });

  it('reveals the selected result when Command+R is pressed from the search field', () => {
    renderHotkeys();
    const input = document.createElement('input');
    document.body.appendChild(input);

    const revealEvent = new KeyboardEvent('keydown', {
      key: 'r',
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      input.dispatchEvent(revealEvent);
    });

    expect(mockedRevealResultPath).toHaveBeenCalledTimes(2);
    expect(mockedRevealResultPath).toHaveBeenCalledWith('/tmp/a');
    expect(mockedRevealResultPath).toHaveBeenCalledWith('/tmp/b');
    expect(mockedOpenResultPath).not.toHaveBeenCalled();
    expect(revealEvent.defaultPrevented).toBe(true);
    input.remove();
  });

  it.each(['input', 'textarea'] as const)(
    'selects all text in a focused %s with Command+A',
    (tagName) => {
      renderHotkeys();
      const input = document.createElement(tagName);
      input.value = 'Cardinal 搜索文本';
      document.body.appendChild(input);
      input.focus();
      input.setSelectionRange(2, 4);

      const selectAllEvent = new KeyboardEvent('keydown', {
        key: 'a',
        metaKey: true,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        input.dispatchEvent(selectAllEvent);
      });

      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
      expect(document.activeElement).toBe(input);
      expect(selectAllEvent.defaultPrevented).toBe(true);
      expect(clearSelection).not.toHaveBeenCalled();
      expect(navigateSelection).not.toHaveBeenCalled();
      input.remove();
    },
  );

  it.each([
    { metaKey: false },
    { altKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { isComposing: true },
  ])('does not select text for A with modifiers %j', (modifiers) => {
    renderHotkeys();
    const input = document.createElement('input');
    input.value = 'Cardinal';
    document.body.appendChild(input);
    input.setSelectionRange(2, 4);

    const event = new KeyboardEvent('keydown', {
      key: 'a',
      metaKey: true,
      cancelable: true,
      bubbles: true,
      ...modifiers,
    });
    act(() => {
      input.dispatchEvent(event);
    });

    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(4);
    expect(event.defaultPrevented).toBe(false);
    input.remove();
  });

  it('does not override native copy shortcuts inside editable fields', () => {
    renderHotkeys();

    const input = document.createElement('input');
    document.body.appendChild(input);

    const copyEvent = new KeyboardEvent('keydown', {
      key: 'c',
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });

    act(() => {
      input.dispatchEvent(copyEvent);
    });

    expect(mockedInvoke).not.toHaveBeenCalledWith('copy_files_to_clipboard', {
      paths: ['/tmp/a', '/tmp/b'],
    });
    expect(copyEvent.defaultPrevented).toBe(false);

    input.remove();
  });

  it('still routes Meta+F to the app search input from editable fields', () => {
    renderHotkeys();

    const input = document.createElement('input');
    document.body.appendChild(input);

    const findEvent = new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });

    act(() => {
      input.dispatchEvent(findEvent);
    });

    expect(focusAndSelectSearchInput).toHaveBeenCalledTimes(1);
    expect(findEvent.defaultPrevented).toBe(true);

    input.remove();
  });

  it('handles space and arrow navigation on files tab', () => {
    renderHotkeys();

    const spaceEvent = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(spaceEvent);
    });
    expect(triggerQuickLook).toHaveBeenCalledTimes(1);
    expect(spaceEvent.defaultPrevented).toBe(true);

    const downEvent = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      shiftKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(downEvent);
    });
    expect(navigateSelection).toHaveBeenCalledWith(1, { extend: true });

    const upEvent = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(upEvent);
    });
    expect(navigateSelection).toHaveBeenCalledWith(-1, { extend: false });
  });

  it('returns focus to the search input when navigating up from the first result', () => {
    renderHotkeys({ activeRowIndex: 0 });

    const upEvent = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(upEvent);
    });

    expect(clearSelection).toHaveBeenCalledTimes(1);
    expect(focusSearchInput).toHaveBeenCalledTimes(1);
    expect(focusAndSelectSearchInput).not.toHaveBeenCalled();
    expect(navigateSelection).not.toHaveBeenCalled();
    expect(upEvent.defaultPrevented).toBe(true);
  });

  it('handles Quick Look runtime keydown events and cleanup', async () => {
    const { rerender, unmount } = renderHotkeys();

    await waitFor(() => {
      expect(quickLookListener).not.toBeNull();
    });

    act(() => {
      quickLookListener?.({
        keyCode: 125,
        modifiers: {
          shift: true,
          control: false,
          option: false,
          command: false,
        },
      });
    });
    expect(navigateSelection).toHaveBeenCalledWith(1, { extend: true });

    rerender({
      activeTab: 'events',
      activeRowIndex: 0,
      getSelectedPaths: () => ['/tmp/a', '/tmp/b'],
      selectedIndicesRef: { current: [0] },
      focusSearchInput,
      focusAndSelectSearchInput,
      clearSelection,
      navigateSelection,
      triggerQuickLook,
    });

    navigateSelection.mockClear();
    act(() => {
      quickLookListener?.({
        keyCode: 126,
        modifiers: {
          shift: false,
          control: false,
          option: false,
          command: false,
        },
      });
    });
    expect(navigateSelection).not.toHaveBeenCalled();

    unmount();
    expect(quickLookUnlisten).toHaveBeenCalled();
  });
});
