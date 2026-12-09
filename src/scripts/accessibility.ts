// src/scripts/accessibility.ts
// Controlador global de Accesibilidad y Temas (Claro, Oscuro, Alto Contraste, Escalado y Switches)

export type A11yTheme = 'light' | 'dark' | 'high-contrast';
export type A11yFontScale = 'normal' | 'lg' | 'xl';

export interface A11ySettings {
  theme: A11yTheme;
  fontScale: A11yFontScale;
  readable: boolean;
  focusHighlight: boolean;
  reduceMotion: boolean;
}

export const A11Y_STORAGE_KEY = 'unitropico_a11y_settings';

export const DEFAULT_A11Y_SETTINGS: A11ySettings = {
  theme: 'light',
  fontScale: 'normal',
  readable: false,
  focusHighlight: false,
  reduceMotion: false,
};

function sanitizeSettings(raw: Partial<A11ySettings> | null | undefined): A11ySettings {
  const theme: A11yTheme =
    raw?.theme === 'dark' || raw?.theme === 'high-contrast' || raw?.theme === 'light'
      ? raw.theme
      : 'light';
  const fontScale: A11yFontScale =
    raw?.fontScale === 'lg' || raw?.fontScale === 'xl' || raw?.fontScale === 'normal'
      ? raw.fontScale
      : 'normal';

  return {
    theme,
    fontScale,
    readable: Boolean(raw?.readable),
    focusHighlight: Boolean(raw?.focusHighlight),
    reduceMotion: Boolean(raw?.reduceMotion),
  };
}

export function loadA11ySettings(): A11ySettings {
  try {
    const raw = localStorage.getItem(A11Y_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_A11Y_SETTINGS };
    const parsed = JSON.parse(raw);
    return sanitizeSettings(parsed);
  } catch {
    return { ...DEFAULT_A11Y_SETTINGS };
  }
}

export function applyA11ySettingsToDom(settings: A11ySettings): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', settings.theme);
  root.setAttribute('data-font-scale', settings.fontScale);
  root.setAttribute('data-readable', settings.readable ? 'true' : 'false');
  root.setAttribute('data-focus-highlight', settings.focusHighlight ? 'true' : 'false');
  root.setAttribute('data-reduce-motion', settings.reduceMotion ? 'true' : 'false');
}

export function saveAndApplyA11ySettings(settings: A11ySettings): A11ySettings {
  const clean = sanitizeSettings(settings);
  applyA11ySettingsToDom(clean);
  try {
    localStorage.setItem(A11Y_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignorar errores de cuota en modo privado
  }
  syncAllA11yPanelsUI(clean);
  return clean;
}

export function syncAllA11yPanelsUI(settings: A11ySettings): void {
  document.querySelectorAll<HTMLElement>('[data-a11y-root]').forEach((root) => {
    root.querySelectorAll<HTMLButtonElement>('[data-a11y-theme]').forEach((btn) => {
      const val = btn.dataset.a11yTheme as A11yTheme | undefined;
      const isSelected = val === settings.theme;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });

    root.querySelectorAll<HTMLButtonElement>('[data-a11y-scale]').forEach((btn) => {
      const val = btn.dataset.a11yScale as A11yFontScale | undefined;
      const isSelected = val === settings.fontScale;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });

    const toggleMap: Record<'readable' | 'focusHighlight' | 'reduceMotion', boolean> = {
      readable: settings.readable,
      focusHighlight: settings.focusHighlight,
      reduceMotion: settings.reduceMotion,
    };

    (Object.keys(toggleMap) as Array<'readable' | 'focusHighlight' | 'reduceMotion'>).forEach((key) => {
      const sw = root.querySelector<HTMLButtonElement>(`[data-a11y-switch="${key}"]`);
      if (sw) {
        const checked = toggleMap[key];
        sw.classList.toggle('is-checked', checked);
        sw.setAttribute('aria-checked', checked ? 'true' : 'false');
      }
    });
  });
}

let globalDocListenersBound = false;

export function initAccessibilityMenus(): void {
  const current = loadA11ySettings();
  applyA11ySettingsToDom(current);
  syncAllA11yPanelsUI(current);

  const closeAllPanels = (restoreFocus = false) => {
    document.querySelectorAll<HTMLElement>('[data-a11y-root]').forEach((root) => {
      const trigger = root.querySelector<HTMLButtonElement>('[data-a11y-trigger]');
      const popover = root.querySelector<HTMLElement>('[data-a11y-popover]');
      const wasOpen = popover?.classList.contains('is-open');
      popover?.classList.remove('is-open');
      if (popover) popover.hidden = true;
      trigger?.setAttribute('aria-expanded', 'false');
      if (restoreFocus && wasOpen) {
        trigger?.focus();
      }
    });
  };

  document.querySelectorAll<HTMLElement>('[data-a11y-root]').forEach((root) => {
    if (root.dataset.a11yBound === 'true') return;
    root.dataset.a11yBound = 'true';

    const trigger = root.querySelector<HTMLButtonElement>('[data-a11y-trigger]');
    const popover = root.querySelector<HTMLElement>('[data-a11y-popover]');
    const closeBtn = root.querySelector<HTMLButtonElement>('[data-a11y-close]');
    const resetBtn = root.querySelector<HTMLButtonElement>('[data-a11y-reset]');

    const togglePopover = (forceOpen?: boolean) => {
      if (!popover || !trigger) return;
      const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !popover.classList.contains('is-open');
      if (shouldOpen) {
        closeAllPanels(false);
        popover.hidden = false;
        popover.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
      } else {
        popover.classList.remove('is-open');
        popover.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
      }
    };

    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePopover();
    });

    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePopover(false);
      trigger?.focus();
    });

    popover?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-a11y-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const theme = (btn.dataset.a11yTheme || 'light') as A11yTheme;
        const next = { ...loadA11ySettings(), theme };
        saveAndApplyA11ySettings(next);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-a11y-scale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fontScale = (btn.dataset.a11yScale || 'normal') as A11yFontScale;
        const next = { ...loadA11ySettings(), fontScale };
        saveAndApplyA11ySettings(next);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-a11y-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.a11ySwitch as 'readable' | 'focusHighlight' | 'reduceMotion' | undefined;
        if (!key) return;
        const prev = loadA11ySettings();
        saveAndApplyA11ySettings({
          ...prev,
          [key]: !prev[key],
        });
      });
    });

    resetBtn?.addEventListener('click', () => {
      saveAndApplyA11ySettings({ ...DEFAULT_A11Y_SETTINGS });
    });
  });

  if (!globalDocListenersBound) {
    globalDocListenersBound = true;

    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-a11y-root]')) {
        closeAllPanels(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllPanels(true);
      }
    });

    window.addEventListener('storage', (e) => {
      if (e.key === A11Y_STORAGE_KEY) {
        const synced = loadA11ySettings();
        applyA11ySettingsToDom(synced);
        syncAllA11yPanelsUI(synced);
      }
    });
  }
}
