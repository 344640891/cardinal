import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { StatusTabKey } from '../components/StatusBar';
import {
  subscribeQuickLookKeydown,
  type QuickLookKeydownPayload,
} from '../runtime/tauriEventRuntime';
import { hasModifierKey, isComposingKeyboardEvent } from '../utils/keyboard';
import { openResultPath } from '../utils/openResultPath';
import { revealResultPath } from '../utils/revealResultPath';
import { useStableEvent } from './useStableEvent';

type MoveSelectionOptions = {
  extend?: boolean;
};

type UseAppHotkeysOptions = {
  activeTab: StatusTabKey;
  activeRowIndex: number | null;
  getSelectedPaths: () => string[];
  selectedIndicesRef: MutableRefObject<number[]>;
  focusSearchInput: () => void;
  focusAndSelectSearchInput: () => void;
  clearSelection: () => void;
  navigateSelection: (delta: 1 | -1, options?: MoveSelectionOptions) => void;
  triggerQuickLook: () => void;
};

const QUICK_LOOK_KEYCODE_DOWN = 125;
const QUICK_LOOK_KEYCODE_UP = 126;

const isEditableTarget = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tagName = element.tagName;
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || element.isContentEditable;
};

export function useAppHotkeys({
  activeTab,
  activeRowIndex,
  getSelectedPaths,
  selectedIndicesRef,
  focusSearchInput,
  focusAndSelectSearchInput,
  clearSelection,
  navigateSelection,
  triggerQuickLook,
}: UseAppHotkeysOptions): void {
  const keyboardStateRef = useRef<{ activeTab: StatusTabKey; activeRowIndex: number | null }>({
    activeTab,
    activeRowIndex,
  });

  useEffect(() => {
    keyboardStateRef.current.activeTab = activeTab;
    keyboardStateRef.current.activeRowIndex = activeRowIndex;
  }, [activeTab, activeRowIndex]);

  const handleMetaShortcut = useStableEvent((event: KeyboardEvent, currentTab: StatusTabKey) => {
    const key = event.key.toLowerCase();
    const target = event.target;
    // Select explicitly because the native Edit/Select All menu item was removed.
    if (
      key === 'a' &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !isComposingKeyboardEvent(event) &&
      (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
      target.selectionStart !== null
    ) {
      event.preventDefault();
      target.select();
      return true;
    }

    if (key === 'f') {
      event.preventDefault();
      focusAndSelectSearchInput();
      return true;
    }

    // Command+R is the app's reveal-in-Finder shortcut when a result is selected.
    // It must run even while the search field still owns focus after a row click.
    if (key === 'r' && currentTab === 'files') {
      const currentSelectedPaths = getSelectedPaths();
      if (currentSelectedPaths.length > 0) {
        event.preventDefault();
        currentSelectedPaths.forEach((path) => revealResultPath(path));
        return true;
      }
    }

    // Preserve native copy/edit behavior when focus is inside an editable control.
    // Meta+F is intentionally handled above to focus the app search input.
    if (isEditableTarget(event.target)) {
      return false;
    }

    if (currentTab !== 'files') {
      return false;
    }

    const currentSelectedPaths = getSelectedPaths();

    if (key === 'o' && currentSelectedPaths.length > 0) {
      event.preventDefault();
      currentSelectedPaths.forEach((path) => openResultPath(path));
      return true;
    }

    if (key === 'c' && currentSelectedPaths.length > 0) {
      event.preventDefault();
      void invoke('copy_files_to_clipboard', { paths: currentSelectedPaths }).catch((error) => {
        console.error('Failed to copy files to clipboard', error);
      });
      return true;
    }

    return false;
  });

  const handleFilesNavigation = useStableEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (isEditableTarget(target)) {
      return false;
    }

    if (event.key === 'Enter') {
      const currentSelectedPaths = getSelectedPaths();
      if (currentSelectedPaths.length === 0) {
        return false;
      }

      event.preventDefault();
      currentSelectedPaths.forEach((path) => openResultPath(path));
      return true;
    }

    const isSpaceKey = event.code === 'Space' || event.key === ' ';
    if (isSpaceKey) {
      if (event.repeat || !selectedIndicesRef.current.length) {
        return true;
      }
      event.preventDefault();
      triggerQuickLook();
      return true;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (hasModifierKey(event, { includeShift: false })) {
        return true;
      }

      if (
        event.key === 'ArrowUp' &&
        !event.shiftKey &&
        keyboardStateRef.current.activeRowIndex === 0
      ) {
        event.preventDefault();
        clearSelection();
        focusSearchInput();
        return true;
      }

      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      navigateSelection(delta, { extend: event.shiftKey });
      return true;
    }

    return false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const { activeTab: currentTab } = keyboardStateRef.current;

      if (event.metaKey && handleMetaShortcut(event, currentTab)) {
        return;
      }

      if (currentTab !== 'files') {
        return;
      }

      if (handleFilesNavigation(event)) {
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleMetaShortcut, handleFilesNavigation]);

  const handleQuickLookKeydown = useStableEvent((payload: QuickLookKeydownPayload) => {
    if (keyboardStateRef.current.activeTab !== 'files') {
      return;
    }

    if (!payload || !selectedIndicesRef.current.length) {
      return;
    }

    const { keyCode, modifiers } = payload;
    if (modifiers.command || modifiers.option || modifiers.control) {
      return;
    }

    if (keyCode === QUICK_LOOK_KEYCODE_DOWN) {
      navigateSelection(1, { extend: modifiers.shift });
    } else if (keyCode === QUICK_LOOK_KEYCODE_UP) {
      navigateSelection(-1, { extend: modifiers.shift });
    }
  });

  useEffect(() => {
    const unlistenQuickLook = subscribeQuickLookKeydown(handleQuickLookKeydown);
    return unlistenQuickLook;
  }, [handleQuickLookKeydown]);
}
