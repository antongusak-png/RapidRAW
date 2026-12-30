import { useEffect } from 'react';
import { closeTopModal, useUIStore } from '../store/useUIStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useEditorStore } from '../store/useEditorStore';
import { NON_TEXT_INPUT_TYPES } from './useKeyboardShortcuts';

export function useAndroidBackHandler() {
  const isAndroid = useSettingsStore((s) => s.osPlatform === 'android');

  useEffect(() => {
    if (!isAndroid) return;

    window.__handleAndroidBack = () => {
      if (closeTopModal()) return;

      const ui = useUIStore.getState();
      if (ui.isSettingsOpen) {
        ui.setUI({ isSettingsOpen: false });
        return;
      }

      if (ui.activeView === 'community') {
        ui.setUI({ activeView: 'library' });
        return;
      }

      const activeEl = document.activeElement;
      const isTextInput =
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(activeEl.type));
      if (isTextInput) {
        activeEl.blur();
        return;
      }

      const hasOpenMenu = Boolean(document.querySelector('[role="menu"], [role="listbox"]'));
      const editor = useEditorStore.getState();
      const hasRoots = (useLibraryStore.getState().rootPaths?.length ?? 0) > 0;
      const hasActiveEditorState =
        ui.activeView === 'editor' ||
        ui.isFullScreen ||
        Boolean(ui.customEscapeHandler) ||
        Boolean(
          editor.activeAiSubMaskId ||
          editor.activeAiPatchContainerId ||
          editor.activeMaskId ||
          editor.activeMaskContainerId,
        );

      if (!hasOpenMenu && !hasActiveEditorState && !hasRoots) {
        window.AndroidSystemUI?.moveTaskToBack?.();
        return;
      }

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
      );
    };

    return () => {
      delete window.__handleAndroidBack;
    };
  }, [isAndroid]);
}
